//! Offline audio/media decoding (RIFF WAVE on all platforms, AudioToolbox/AVAssetReader on macOS),
//! single-source-of-truth supported media extensions, magic-byte sniffing, and streaming media ABI.

use core::ffi::c_char;
use std::fs;
use std::path::Path;

#[cfg(target_os = "macos")]
use core::ffi::c_void;
#[cfg(not(target_os = "macos"))]
use std::io::Read;

use crate::{
    LEDE_ERR_BUF_TOO_SMALL, LEDE_ERR_CORRUPT, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_OK,
    cstr_to_str, write_err,
};
#[cfg(not(target_os = "macos"))]
use crate::LEDE_ERR_UNSUPPORTED;

/// Single source of truth for supported media extensions on macOS (ExtAudioFile + AVAssetReader).
pub const MACOS_MEDIA_EXTENSIONS: &[&str] = &[
    "wav", "mp3", "m4a", "aac", "flac", "alac", "aiff", "caf", "mp4", "mov",
];

/// Single source of truth for supported media extensions on non-macOS platforms.
pub const OTHER_MEDIA_EXTENSIONS: &[&str] = &["wav"];

#[cfg(target_os = "macos")]
pub const SUPPORTED_MEDIA_EXTENSIONS: &[&str] = MACOS_MEDIA_EXTENSIONS;

#[cfg(not(target_os = "macos"))]
pub const SUPPORTED_MEDIA_EXTENSIONS: &[&str] = OTHER_MEDIA_EXTENSIONS;

#[cfg(target_os = "macos")]
static SUPPORTED_MEDIA_EXTS_CSV: &[u8] = b"wav,mp3,m4a,aac,flac,alac,aiff,caf,mp4,mov\0";

#[cfg(not(target_os = "macos"))]
static SUPPORTED_MEDIA_EXTS_CSV: &[u8] = b"wav\0";

/// Maximum WAV file size accepted by the non-macOS streaming cursor (512 MiB).
pub const MAX_WAV_FILE_BYTES: u64 = 512 * 1024 * 1024;

/// Upper bound on total samples loaded by one-shot `lede_asr_load_wav_16k` (~62.5 min @ 16 kHz).
const MAX_ONESHOT_SAMPLES: usize = 60_000_000;

/// Returns a NUL-terminated static CSV string of supported media extensions for the current OS.
/// Consumed by macOS Obj-C drop/open-panel adapters so extension lists never drift.
#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_supported_media_exts_csv() -> *const c_char {
    SUPPORTED_MEDIA_EXTS_CSV.as_ptr() as *const c_char
}

/// Platform-agnostic container magic-byte sniffer recognizing audio/media formats:
/// RIFF..WAVE, fLaC, ID3 / raw MP3 Layer-III sync, ISO BMFF ftyp (m4a/mp4/mov),
/// FORM..AIFF/AIFC, Apple CAF (`caff\x00\x01`), and ADTS AAC.
/// Strictly rejects HTML, ELF, Mach-O, UTF-16 BOM text, plain text, images, and non-WAVE RIFF.
fn detect_container_magic(header: &[u8]) -> Option<&'static str> {
    if header.len() < 4 {
        return None;
    }

    // 1. RIFF WAVE
    if header.len() >= 12 && &header[0..4] == b"RIFF" && &header[8..12] == b"WAVE" {
        return Some("wav");
    }

    // 2. FLAC
    if &header[0..4] == b"fLaC" {
        return Some("flac");
    }

    // 3. AIFF / AIFC
    if header.len() >= 12
        && &header[0..4] == b"FORM"
        && (&header[8..12] == b"AIFF" || &header[8..12] == b"AIFC")
    {
        return Some("aiff");
    }

    // 4. Apple Core Audio Format (caff + version 0x0001)
    if header.len() >= 6 && &header[0..4] == b"caff" && header[4] == 0x00 && header[5] == 0x01 {
        return Some("caf");
    }

    // 5. ISO Base Media File Format (ftyp at byte offset 4; allowlist audio/video brands only)
    if header.len() >= 12 && &header[4..8] == b"ftyp" {
        let brand = &header[8..12];
        return match brand {
            b"M4A " | b"M4B " | b"M4P " => Some("m4a"),
            b"qt  " => Some("mov"),
            b"isom" | b"iso2" | b"iso3" | b"iso4" | b"iso5" | b"iso6" | b"mp41" | b"mp42"
            | b"avc1" | b"dash" | b"M4V " | b"f4v " | b"MSNV" => Some("mp4"),
            b if b.starts_with(b"3gp") || b.starts_with(b"3g2") => Some("mp4"),
            _ => None, // Rejects HEIC/AVIF/JP2 image containers (`heic`, `avif`, `mif1`, etc.)
        };
    }

    // 6. ID3v2-tagged MP3 (`ID3` + major version 2..=4 + revision != 0xFF)
    if header.len() >= 6
        && &header[0..3] == b"ID3"
        && (2..=4).contains(&header[3])
        && header[4] != 0xFF
    {
        return Some("mp3");
    }

    // 7. Raw ADTS AAC or raw MPEG Layer III (MP3) frame sync (`0xFF 0xE0..0xFF`)
    if header[0] == 0xFF && (header[1] & 0xE0) == 0xE0 {
        let layer = (header[1] >> 1) & 0x03;
        // ADTS AAC: 12-bit syncword 0xFFF, layer == 0, valid profile (0..=2) and sr_idx (0..=12)
        if (header[1] & 0xF6) == 0xF0 {
            let profile = (header[2] >> 6) & 0x03;
            let sr_idx = (header[2] >> 2) & 0x0F;
            if profile <= 2 && sr_idx <= 12 {
                return Some("aac");
            }
        }
        // Raw MP3: specifically Layer III (layer == 1) so UTF-16 LE BOM (0xFF 0xFE, layer=3)
        // is strictly rejected; version != 1 (reserved), bitrate_idx in 1..=14, sr_idx != 3.
        let version = (header[1] >> 3) & 0x03;
        let bitrate_idx = (header[2] >> 4) & 0x0F;
        let sr_idx = (header[2] >> 2) & 0x03;
        if version != 1 && layer == 1 && (1..=14).contains(&bitrate_idx) && sr_idx != 3 {
            return Some("mp3");
        }
    }

    None
}

/// Inspects container magic bytes and returns the matching supported media extension for the
/// current OS, or `None` if unrecognized or unsupported on this platform.
pub fn detect_supported_media_ext(header: &[u8]) -> Option<&'static str> {
    detect_container_magic(header).filter(|ext| SUPPORTED_MEDIA_EXTENSIONS.contains(ext))
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn lede_macos_media_open(
        path_utf8: *const c_char,
        duration_ms_out: *mut u64,
        err: *mut c_char,
        err_len: usize,
    ) -> *mut c_void;
    fn lede_macos_media_read(
        decoder: *mut c_void,
        pcm_out: *mut f32,
        max_samples: usize,
        err: *mut c_char,
        err_len: usize,
    ) -> i64;
    fn lede_macos_media_close(decoder: *mut c_void);
}

/* ---- Streaming 16 kHz Mono f32 Media Decoder ---- */

pub struct LedeAsrMediaDecoder {
    #[cfg(target_os = "macos")]
    mac_ptr: *mut c_void,
    #[cfg(not(target_os = "macos"))]
    pcm: Vec<f32>,
    #[cfg(not(target_os = "macos"))]
    cursor: usize,
}

#[cfg(target_os = "macos")]
impl Drop for LedeAsrMediaDecoder {
    fn drop(&mut self) {
        if !self.mac_ptr.is_null() {
            unsafe { lede_macos_media_close(self.mac_ptr) };
            self.mac_ptr = core::ptr::null_mut();
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_media_open(
    path: *const c_char,
    duration_ms_out: *mut u64,
    err: *mut c_char,
    err_len: usize,
) -> *mut LedeAsrMediaDecoder {
    if !duration_ms_out.is_null() {
        *duration_ms_out = 0;
    }
    let Some(path_str) = cstr_to_str(path) else {
        write_err("null or invalid media path", err, err_len);
        return core::ptr::null_mut();
    };
    if path_str.is_empty() {
        write_err("empty media path", err, err_len);
        return core::ptr::null_mut();
    }

    #[cfg(target_os = "macos")]
    {
        let mut dur_ms: u64 = 0;
        let ptr = lede_macos_media_open(path, &mut dur_ms, err, err_len);
        if ptr.is_null() {
            return core::ptr::null_mut();
        }
        if !duration_ms_out.is_null() {
            *duration_ms_out = dur_ms;
        }
        Box::into_raw(Box::new(LedeAsrMediaDecoder { mac_ptr: ptr }))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let p = Path::new(path_str);
        let meta = match fs::metadata(p) {
            Ok(m) => m,
            Err(e) => {
                write_err(&format!("cannot stat media file: {e}"), err, err_len);
                return core::ptr::null_mut();
            }
        };
        if !meta.is_file() {
            write_err("media path is not a regular file", err, err_len);
            return core::ptr::null_mut();
        }
        if meta.len() == 0 {
            write_err("media file is empty (0 bytes)", err, err_len);
            return core::ptr::null_mut();
        }
        if meta.len() > MAX_WAV_FILE_BYTES {
            write_err("WAV file exceeds 512 MiB limit", err, err_len);
            return core::ptr::null_mut();
        }
        let mut header = [0u8; 12];
        let n = match fs::File::open(p).and_then(|mut f| f.read(&mut header)) {
            Ok(n) => n,
            Err(e) => {
                write_err(&format!("cannot read media file: {e}"), err, err_len);
                return core::ptr::null_mut();
            }
        };
        if n < 12 || &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" {
            write_err(
                "non-WAV audio formats require macOS AudioToolbox; provide a RIFF WAVE (.wav) file",
                err,
                err_len,
            );
            return core::ptr::null_mut();
        }
        let raw = match fs::read(p) {
            Ok(b) => b,
            Err(e) => {
                write_err(&format!("cannot read WAV file: {e}"), err, err_len);
                return core::ptr::null_mut();
            }
        };
        let pcm = match decode_wav_bytes_16k(&raw) {
            Ok(s) => s,
            Err(msg) => {
                write_err(&msg, err, err_len);
                return core::ptr::null_mut();
            }
        };
        if !duration_ms_out.is_null() {
            *duration_ms_out = ((pcm.len() as u64).saturating_mul(1000) + 8_000) / 16_000;
        }
        Box::into_raw(Box::new(LedeAsrMediaDecoder { pcm, cursor: 0 }))
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_media_read(
    d: *mut LedeAsrMediaDecoder,
    pcm_out: *mut f32,
    max_samples: usize,
    err: *mut c_char,
    err_len: usize,
) -> i64 {
    if d.is_null() || pcm_out.is_null() || max_samples == 0 {
        write_err("invalid media decoder argument", err, err_len);
        return LEDE_ERR_INVALID_ARG as i64;
    }
    let dec = &mut *d;

    #[cfg(target_os = "macos")]
    {
        lede_macos_media_read(dec.mac_ptr, pcm_out, max_samples, err, err_len)
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (err, err_len);
        if dec.cursor >= dec.pcm.len() {
            return 0;
        }
        let take = (dec.pcm.len() - dec.cursor).min(max_samples);
        core::ptr::copy_nonoverlapping(dec.pcm.as_ptr().add(dec.cursor), pcm_out, take);
        dec.cursor += take;
        take as i64
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_media_close(d: *mut LedeAsrMediaDecoder) {
    if !d.is_null() {
        drop(Box::from_raw(d));
    }
}

/* ---- Pure-Rust RIFF WAVE 16 kHz Mono f32 Decoder ---- */

pub fn decode_wav_bytes_16k(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a RIFF WAVE file".into());
    }
    let mut pos = 12usize;
    let mut audio_format: u16 = 0;
    let mut channels: u16 = 0;
    let mut sample_rate: u32 = 0;
    let mut bits_per_sample: u16 = 0;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        pos += 8;
        let end = pos.saturating_add(size).min(bytes.len());
        let chunk = &bytes[pos..end];
        if id == b"fmt " {
            if chunk.len() < 16 {
                return Err("truncated WAVE fmt chunk".into());
            }
            audio_format = u16::from_le_bytes([chunk[0], chunk[1]]);
            channels = u16::from_le_bytes([chunk[2], chunk[3]]);
            sample_rate = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
            bits_per_sample = u16::from_le_bytes([chunk[14], chunk[15]]);
            if audio_format == 0xFFFE && chunk.len() >= 26 {
                audio_format = u16::from_le_bytes([chunk[24], chunk[25]]);
            }
        } else if id == b"data" {
            data_slice = Some(chunk);
        }
        pos = end + (size & 1);
    }

    if channels == 0 || !(4_000..=768_000).contains(&sample_rate) {
        return Err(format!(
            "invalid or out-of-range WAVE channels={channels} sample_rate={sample_rate} (expected 4000..=768000)"
        ));
    }
    let data = data_slice.ok_or_else(|| "missing WAVE data chunk".to_string())?;
    let bytes_per_sample = (bits_per_sample as usize) / 8;
    let frame_bytes = bytes_per_sample.checked_mul(channels as usize).unwrap_or(0);
    if frame_bytes == 0 {
        return Err("unsupported WAVE bit depth".into());
    }

    let n_frames = data.len() / frame_bytes;
    let mut mono = Vec::with_capacity(n_frames);
    let inv_ch = 1.0f32 / (channels as f32);

    for f in 0..n_frames {
        let base = f * frame_bytes;
        let mut sum = 0.0f32;
        for c in 0..(channels as usize) {
            let off = base + c * bytes_per_sample;
            let s = match (audio_format, bits_per_sample) {
                (1, 16) => {
                    let v = i16::from_le_bytes([data[off], data[off + 1]]);
                    (v as f32) / 32768.0
                }
                (1, 24) => {
                    let b0 = data[off] as i32;
                    let b1 = (data[off + 1] as i32) << 8;
                    let b2 = (data[off + 2] as i8 as i32) << 16;
                    ((b0 | b1 | b2) as f32) / 8_388_608.0
                }
                (1, 32) => {
                    let v = i32::from_le_bytes([
                        data[off],
                        data[off + 1],
                        data[off + 2],
                        data[off + 3],
                    ]);
                    (v as f32) / 2_147_483_648.0
                }
                (3, 32) => {
                    let v = f32::from_le_bytes([
                        data[off],
                        data[off + 1],
                        data[off + 2],
                        data[off + 3],
                    ]);
                    if !v.is_finite() {
                        return Err("non-finite float sample (NaN/Inf) in WAVE data".into());
                    }
                    v
                }
                _ => {
                    return Err(format!(
                        "unsupported WAVE format={audio_format} bits={bits_per_sample}"
                    ));
                }
            };
            sum += s.clamp(-1.0, 1.0);
        }
        mono.push(sum * inv_ch);
    }

    if sample_rate == 16_000 || mono.is_empty() {
        return Ok(mono);
    }

    let ratio = (sample_rate as f64) / 16_000.0;
    let out_len = ((mono.len() as f64) / ratio).round().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src_pos = (i as f64) * ratio;
        let idx = src_pos as usize;
        let frac = (src_pos - (idx as f64)) as f32;
        let s0 = mono[idx.min(mono.len() - 1)];
        let s1 = mono[(idx + 1).min(mono.len() - 1)];
        out.push(s0 + (s1 - s0) * frac);
    }
    Ok(out)
}

/* ---- One-Shot Convenience Loader Routed Directly Through `lede_asr_media_*` ---- */

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_load_wav_16k(
    wav_path: *const c_char,
    pcm_out: *mut f32,
    max_samples: usize,
    total_samples_out: *mut usize,
    err: *mut c_char,
    err_len: usize,
) -> i32 {
    let Some(path_str) = cstr_to_str(wav_path) else {
        write_err("null or invalid wav_path", err, err_len);
        return LEDE_ERR_INVALID_ARG;
    };

    let mut dur_ms: u64 = 0;
    let dec = lede_asr_media_open(wav_path, &mut dur_ms, err, err_len);
    if dec.is_null() {
        let path = Path::new(path_str);
        match fs::metadata(path) {
            Err(_) => return LEDE_ERR_IO,
            Ok(m) if !m.is_file() => return LEDE_ERR_IO,
            Ok(_) => {
                #[cfg(not(target_os = "macos"))]
                {
                    let mut hdr = [0u8; 12];
                    if let Ok(n) = fs::File::open(path).and_then(|mut f| f.read(&mut hdr))
                        && (n < 12 || &hdr[0..4] != b"RIFF" || &hdr[8..12] != b"WAVE")
                    {
                        return LEDE_ERR_UNSUPPORTED;
                    }
                }
                return LEDE_ERR_CORRUPT;
            }
        }
    }

    let mut pcm = Vec::new();
    let mut chunk = [0.0f32; 16_384];
    loop {
        let remaining = MAX_ONESHOT_SAMPLES.saturating_sub(pcm.len());
        if remaining == 0 {
            break;
        }
        let want = chunk.len().min(remaining);
        let n = lede_asr_media_read(dec, chunk.as_mut_ptr(), want, err, err_len);
        if n < 0 {
            lede_asr_media_close(dec);
            return n as i32;
        }
        if n == 0 {
            break;
        }
        pcm.extend_from_slice(&chunk[..n as usize]);
    }
    lede_asr_media_close(dec);

    if !total_samples_out.is_null() {
        *total_samples_out = pcm.len();
    }
    if pcm_out.is_null() || max_samples == 0 {
        return LEDE_OK;
    }
    if pcm.len() > max_samples {
        write_err("pcm_out buffer too small", err, err_len);
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    core::ptr::copy_nonoverlapping(pcm.as_ptr(), pcm_out, pcm.len());
    LEDE_OK
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    fn temp_path(name: &str) -> PathBuf {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("lede_media_test_{}_{seq}_{name}", std::process::id()))
    }

    fn make_pcm16_wav(sr: u32, samples: &[i16]) -> Vec<u8> {
        let data_bytes = (samples.len() * 2) as u32;
        let mut wav = Vec::with_capacity(44 + data_bytes as usize);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36u32 + data_bytes).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"fmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&sr.to_le_bytes());
        wav.extend_from_slice(&(sr * 2).to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_bytes.to_le_bytes());
        for &s in samples {
            wav.extend_from_slice(&s.to_le_bytes());
        }
        wav
    }

    #[test]
    fn streaming_media_read_with_137_sample_chunks() {
        let total_frames = 1_600usize; // 100 ms @ 16 kHz
        let mut src = Vec::with_capacity(total_frames);
        for i in 0..total_frames {
            let t = 2.0 * core::f32::consts::PI * 440.0 * (i as f32) / 16_000.0;
            src.push((t.sin() * 16_384.0) as i16);
        }
        let path = temp_path("stream_137.wav");
        fs::write(&path, make_pcm16_wav(16_000, &src)).expect("write test wav");

        let c_path = CString::new(path.to_string_lossy().as_ref()).unwrap();
        let mut dur_ms: u64 = 0;
        let mut err = [0 as c_char; 256];
        let dec = unsafe { lede_asr_media_open(c_path.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
        assert!(!dec.is_null(), "open failed");
        assert!((90..=110).contains(&dur_ms), "unexpected dur_ms={dur_ms}");

        let mut streamed = Vec::new();
        let mut chunk = [0.0f32; 137];
        loop {
            let n = unsafe {
                lede_asr_media_read(dec, chunk.as_mut_ptr(), chunk.len(), err.as_mut_ptr(), err.len())
            };
            assert!(n >= 0, "streaming read error: {n}");
            if n == 0 {
                break;
            }
            assert!(n <= 137);
            streamed.extend_from_slice(&chunk[..n as usize]);
        }
        unsafe { lede_asr_media_close(dec) };

        assert_eq!(streamed.len(), total_frames);
        for (i, (&got, &want_i16)) in streamed.iter().zip(src.iter()).enumerate() {
            let want = (want_i16 as f32) / 32768.0;
            assert!(
                got.is_finite() && (got - want).abs() < 0.002,
                "sample mismatch at {i}: got={got}, want={want}"
            );
        }

        // Also verify lede_asr_load_wav_16k routes cleanly through lede_asr_media_*
        let mut one_shot_len: usize = 0;
        let mut one_shot = vec![0.0f32; total_frames];
        let rc = unsafe {
            lede_asr_load_wav_16k(
                c_path.as_ptr(),
                one_shot.as_mut_ptr(),
                one_shot.len(),
                &mut one_shot_len,
                err.as_mut_ptr(),
                err.len(),
            )
        };
        assert_eq!(rc, LEDE_OK);
        assert_eq!(one_shot_len, total_frames);

        // macOS: also verify 137-sample streaming on a real AAC .m4a container + float NaN/Inf sanitization
        #[cfg(target_os = "macos")]
        {
            let m4a_path = temp_path("stream_137.m4a");
            let status = std::process::Command::new("afconvert")
                .args([
                    "-f",
                    "m4af",
                    "-d",
                    "aac",
                    path.to_str().unwrap(),
                    m4a_path.to_str().unwrap(),
                ])
                .status()
                .expect("run afconvert");
            assert!(status.success(), "afconvert failed");

            let c_m4a = CString::new(m4a_path.to_string_lossy().as_ref()).unwrap();
            let mut m4a_dur: u64 = 0;
            let dec2 = unsafe {
                lede_asr_media_open(c_m4a.as_ptr(), &mut m4a_dur, err.as_mut_ptr(), err.len())
            };
            assert!(!dec2.is_null(), "m4a streaming open failed");
            let mut m4a_pcm = Vec::new();
            let mut cbuf = [0.0f32; 137];
            loop {
                let n = unsafe {
                    lede_asr_media_read(dec2, cbuf.as_mut_ptr(), cbuf.len(), err.as_mut_ptr(), err.len())
                };
                assert!(n >= 0, "m4a streaming read error: {n}");
                if n == 0 {
                    break;
                }
                m4a_pcm.extend_from_slice(&cbuf[..n as usize]);
            }
            unsafe { lede_asr_media_close(dec2) };
            assert!(
                (1_200..=3_200).contains(&m4a_pcm.len()),
                "unexpected m4a sample count: {}",
                m4a_pcm.len()
            );
            assert!(m4a_pcm.iter().all(|s| s.is_finite() && (-1.0..=1.0).contains(s)));
            let _ = fs::remove_file(&m4a_path);

            // Float32 WAV containing NaN, +Inf, and out-of-range values must be sanitized to finite [-1, 1]
            let f32_path = temp_path("nan_inf.wav");
            let raw_floats: [f32; 8] = [0.25, f32::NAN, f32::INFINITY, f32::NEG_INFINITY, 2.5, -2.5, -0.5, 0.0];
            let mut payload = Vec::with_capacity(raw_floats.len() * 4);
            for v in raw_floats {
                payload.extend_from_slice(&v.to_le_bytes());
            }
            let mut fwav = Vec::new();
            fwav.extend_from_slice(b"RIFF");
            fwav.extend_from_slice(&((36 + payload.len()) as u32).to_le_bytes());
            fwav.extend_from_slice(b"WAVEfmt ");
            fwav.extend_from_slice(&16u32.to_le_bytes());
            fwav.extend_from_slice(&3u16.to_le_bytes()); // IEEE float
            fwav.extend_from_slice(&1u16.to_le_bytes());
            fwav.extend_from_slice(&16_000u32.to_le_bytes());
            fwav.extend_from_slice(&(16_000u32 * 4).to_le_bytes());
            fwav.extend_from_slice(&4u16.to_le_bytes());
            fwav.extend_from_slice(&32u16.to_le_bytes());
            fwav.extend_from_slice(b"data");
            fwav.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            fwav.extend_from_slice(&payload);
            fs::write(&f32_path, &fwav).unwrap();

            let c_f32 = CString::new(f32_path.to_string_lossy().as_ref()).unwrap();
            let dec3 = unsafe {
                lede_asr_media_open(c_f32.as_ptr(), &mut m4a_dur, err.as_mut_ptr(), err.len())
            };
            assert!(!dec3.is_null());
            let mut out3 = [0.0f32; 16];
            let n3 = unsafe {
                lede_asr_media_read(dec3, out3.as_mut_ptr(), out3.len(), err.as_mut_ptr(), err.len())
            };
            unsafe { lede_asr_media_close(dec3) };
            assert_eq!(n3, 8);
            for &s in &out3[..8] {
                assert!(s.is_finite() && (-1.0..=1.0).contains(&s), "unsanitized sample: {s}");
            }
            let _ = fs::remove_file(&f32_path);
        }

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn fault_injection_zero_byte_corrupt_truncated_no_audio_track_and_fifo() {
        let mut dur_ms: u64 = 0;
        let mut err = [0 as c_char; 256];

        // 1. 0-byte file
        let p_zero = temp_path("zero.wav");
        fs::write(&p_zero, &[]).unwrap();
        let c_zero = CString::new(p_zero.to_string_lossy().as_ref()).unwrap();
        let d = unsafe { lede_asr_media_open(c_zero.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
        assert!(d.is_null(), "0-byte file must fail to open");
        let _ = fs::remove_file(&p_zero);

        // 2. Corrupt garbage bytes
        let p_corrupt = temp_path("corrupt.wav");
        fs::write(&p_corrupt, b"NOT_AN_AUDIO_FILE_0123456789\x00\xFF\xFE\xAD").unwrap();
        let c_corrupt = CString::new(p_corrupt.to_string_lossy().as_ref()).unwrap();
        let d = unsafe { lede_asr_media_open(c_corrupt.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
        assert!(d.is_null(), "corrupt file must fail to open");
        let _ = fs::remove_file(&p_corrupt);

        // 3. Truncated WAV header (claims fmt chunk of 16 bytes, stops after 4)
        let p_trunc = temp_path("trunc.wav");
        fs::write(&p_trunc, b"RIFF\x24\x08\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00").unwrap();
        let c_trunc = CString::new(p_trunc.to_string_lossy().as_ref()).unwrap();
        let d = unsafe { lede_asr_media_open(c_trunc.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
        assert!(d.is_null(), "truncated WAV header must fail to open");
        let _ = fs::remove_file(&p_trunc);

        // 4. Minimal valid ISO BMFF MP4 with moov/mvhd and ZERO audio tracks
        let p_no_audio = temp_path("no_audio.mp4");
        let mut mp4 = Vec::new();
        // ftyp box (20 bytes)
        mp4.extend_from_slice(&20u32.to_be_bytes());
        mp4.extend_from_slice(b"ftypisom\x00\x00\x02\x00isom");
        // moov box wrapping a minimal 108-byte mvhd box (no audio trak)
        let mvhd_size: u32 = 108;
        mp4.extend_from_slice(&(8 + mvhd_size).to_be_bytes());
        mp4.extend_from_slice(b"moov");
        mp4.extend_from_slice(&mvhd_size.to_be_bytes());
        mp4.extend_from_slice(b"mvhd");
        mp4.extend_from_slice(&[0u8; 100]);
        fs::write(&p_no_audio, &mp4).unwrap();
        let c_no_audio = CString::new(p_no_audio.to_string_lossy().as_ref()).unwrap();
        let d = unsafe { lede_asr_media_open(c_no_audio.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
        assert!(d.is_null(), "no-audio-track MP4 must fail to open");
        let _ = fs::remove_file(&p_no_audio);

        // 5. FIFO (named pipe) on Unix must be rejected immediately by S_ISREG without blocking
        #[cfg(unix)]
        {
            let p_fifo = temp_path("pipe.wav");
            let _ = fs::remove_file(&p_fifo);
            let st = std::process::Command::new("mkfifo")
                .arg(&p_fifo)
                .status()
                .expect("run mkfifo");
            assert!(st.success(), "mkfifo failed");
            let c_fifo = CString::new(p_fifo.to_string_lossy().as_ref()).unwrap();
            let d = unsafe { lede_asr_media_open(c_fifo.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
            assert!(d.is_null(), "FIFO must be rejected non-blockingly");
            let _ = fs::remove_file(&p_fifo);
        }
    }

    #[test]
    fn mid_read_close_cancels_cleanly() {
        let total_frames = 32_000usize; // 2 seconds @ 16 kHz
        let mut src = Vec::with_capacity(total_frames);
        for i in 0..total_frames {
            let t = 2.0 * core::f32::consts::PI * 330.0 * (i as f32) / 16_000.0;
            src.push((t.sin() * 10_000.0) as i16);
        }
        let path = temp_path("mid_cancel.wav");
        fs::write(&path, make_pcm16_wav(16_000, &src)).unwrap();

        let c_path = CString::new(path.to_string_lossy().as_ref()).unwrap();
        let mut dur_ms: u64 = 0;
        let mut err = [0 as c_char; 256];
        let dec = unsafe { lede_asr_media_open(c_path.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len()) };
        assert!(!dec.is_null());

        let mut buf = [0.0f32; 137];
        let n = unsafe { lede_asr_media_read(dec, buf.as_mut_ptr(), buf.len(), err.as_mut_ptr(), err.len()) };
        assert_eq!(n, 137);
        // Close immediately mid-stream before reaching EOF
        unsafe {
            lede_asr_media_close(dec);
            lede_asr_media_close(core::ptr::null_mut());
        }
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn detect_supported_media_ext_magic_accept_and_reject() {
        // Accepted magic headers
        assert_eq!(detect_supported_media_ext(b"RIFF\x24\x00\x00\x00WAVEfmt "), Some("wav"));

        #[cfg(target_os = "macos")]
        {
            assert_eq!(detect_supported_media_ext(b"fLaC\x00\x00\x00\x22"), Some("flac"));
            assert_eq!(detect_supported_media_ext(b"ID3\x03\x00\x00\x00\x00\x00\x00"), Some("mp3"));
            assert_eq!(detect_supported_media_ext(&[0xFF, 0xFB, 0x90, 0x64]), Some("mp3"));
            assert_eq!(detect_supported_media_ext(b"\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00"), Some("m4a"));
            assert_eq!(detect_supported_media_ext(b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00"), Some("mp4"));
            assert_eq!(detect_supported_media_ext(b"\x00\x00\x00\x14ftypqt  \x00\x00\x00\x00"), Some("mov"));
            assert_eq!(detect_supported_media_ext(b"FORM\x00\x00\x10\x00AIFFCOMM"), Some("aiff"));
            assert_eq!(detect_supported_media_ext(b"caff\x00\x01\x00\x00desc"), Some("caf"));
            assert_eq!(
                detect_supported_media_ext(&[0xFF, 0xF1, 0x50, 0x80, 0x02, 0x1F, 0xFC]),
                Some("aac")
            );
        }

        // Rejected non-audio headers (HTML, ELF, Mach-O, text, UTF-16 BOM, images, non-WAVE RIFF)
        let rejects: &[&[u8]] = &[
            b"",
            b"RIF",
            b"<!DOCTYPE html><html>",
            b"<html><body>nope</body></html>",
            b"\x7FELF\x02\x01\x01\x00\x00\x00\x00\x00",
            b"\xCF\xFA\xED\xFE\x0C\x00\x00\x01\x00\x00\x00\x00",
            b"\xFE\xED\xFA\xCF\x00\x00\x00\x0C\x00\x00\x00\x00",
            b"\xCA\xFE\xBA\xBE\x00\x00\x00\x02\x00\x00\x00\x07",
            b"Hello, plain text document!\n",
            b"caffeine is not a CAF file",
            b"ID3 is plain prose",
            b"\xFF\xFEH\x00e\x00l\x00l\x00o\x00",
            b"RIFF\x20\x00\x00\x00AVI LIST",
            b"RIFF\x20\x00\x00\x00WEBPVP8 ",
            b"FORM\x00\x00\x10\x00ILBMBMHD",
            b"\x00\x00\x00\x18ftypheic\x00\x00\x00\x00",
            b"\x00\x00\x00\x18ftypavif\x00\x00\x00\x00",
        ];
        for bad in rejects {
            assert_eq!(
                detect_supported_media_ext(bad),
                None,
                "must reject non-audio header: {bad:?}"
            );
        }
    }
}
