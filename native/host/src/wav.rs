//! WAV recordings as 16 kHz mono, read piece by piece: a recording of hours needs no more memory than one of seconds.
//! Linux and Windows read recordings with this; macOS has AudioToolbox, and runs only the tests.

use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

const RATE: u32 = 16_000;
/// Frames decoded at a time.
const BLOCK: usize = 8_192;

#[derive(Clone, Copy)]
enum Format {
    I16,
    I24,
    I32,
    F32,
}

impl Format {
    fn bytes(self) -> usize {
        match self {
            Format::I16 => 2,
            Format::I24 => 3,
            Format::I32 | Format::F32 => 4,
        }
    }

    fn value(self, b: &[u8]) -> f32 {
        let v = match self {
            Format::I16 => f32::from(i16::from_le_bytes([b[0], b[1]])) / 32_768.0,
            Format::I24 => (i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) as f32 / 8_388_608.0,
            Format::I32 => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2_147_483_648.0,
            Format::F32 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
        };
        if v.is_finite() { v.clamp(-1.0, 1.0) } else { 0.0 }
    }
}

pub struct WavReader<R> {
    from: R,
    format: Format,
    channels: usize,
    /// Frames of the file for one sample of ours.
    ratio: f64,
    frames_left: u64,
    /// Samples given out, and in all.
    at: u64,
    total: u64,
    /// Decoded frames that are still needed; the first is frame `first`.
    frames: Vec<f32>,
    first: u64,
    raw: Vec<u8>,
}

impl WavReader<BufReader<File>> {
    pub fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("cannot read WAV file: {e}"))?;
        WavReader::new(BufReader::new(file))
    }
}

impl<R: Read + Seek> WavReader<R> {
    pub fn new(mut from: R) -> Result<Self, String> {
        let io = |e: std::io::Error| format!("cannot read WAV file: {e}");
        let end = from.seek(SeekFrom::End(0)).map_err(io)?;
        from.seek(SeekFrom::Start(0)).map_err(io)?;
        let mut head = [0u8; 12];
        if from.read_exact(&mut head).is_err() || &head[..4] != b"RIFF" || &head[8..] != b"WAVE" {
            return Err("not a RIFF WAVE file".into());
        }
        let mut pos = head.len() as u64;
        let mut fmt: Option<[u8; 26]> = None;
        let size = loop {
            let mut chunk = [0u8; 8];
            if from.read_exact(&mut chunk).is_err() {
                return Err(if fmt.is_some() { "missing WAVE data chunk".into() } else { "missing WAVE fmt chunk".into() });
            }
            pos += chunk.len() as u64;
            let size = u64::from(u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]));
            if &chunk[..4] == b"data" {
                // A program that wrote it while recording may not have known the size
                break size.min(end.saturating_sub(pos));
            }
            if &chunk[..4] == b"fmt " {
                let mut f = [0u8; 26];
                let n = size.min(f.len() as u64) as usize;
                if n < 16 || from.read_exact(&mut f[..n]).is_err() {
                    return Err("truncated WAVE fmt chunk".into());
                }
                fmt = Some(f);
            }
            pos = (pos + size + (size & 1)).min(end);
            from.seek(SeekFrom::Start(pos)).map_err(io)?;
        };
        let fmt = fmt.ok_or("missing WAVE fmt chunk")?;
        let u16_at = |i: usize| u16::from_le_bytes([fmt[i], fmt[i + 1]]);
        let (kind, channels, bits) = (u16_at(0), u16_at(2), u16_at(14));
        // "Extensible" names the real format further behind
        let kind = if kind == 0xFFFE { u16_at(24) } else { kind };
        let rate = u32::from_le_bytes([fmt[4], fmt[5], fmt[6], fmt[7]]);
        if channels == 0 || !(4_000..=768_000).contains(&rate) {
            return Err(format!("invalid or out-of-range WAVE channels={channels} sample_rate={rate} (expected 4000..=768000)"));
        }
        let format = match (kind, bits) {
            (1, 16) => Format::I16,
            (1, 24) => Format::I24,
            (1, 32) => Format::I32,
            (3, 32) => Format::F32,
            _ => return Err(format!("unsupported WAVE format={kind} bits={bits}")),
        };
        let channels = usize::from(channels);
        let frames = size / (format.bytes() * channels) as u64;
        let ratio = f64::from(rate) / f64::from(RATE);
        let total = if frames == 0 || rate == RATE { frames } else { (frames as f64 / ratio).round().max(1.0) as u64 };
        Ok(WavReader { from, format, channels, ratio, frames_left: frames, at: 0, total, frames: Vec::new(), first: 0, raw: Vec::new() })
    }

    /// Samples in all, at 16 kHz.
    pub fn len(&self) -> u64 {
        self.total
    }

    /// The next samples. Fewer than asked for only at the end.
    pub fn read(&mut self, out: &mut [f32]) -> Result<usize, String> {
        let mut n = 0;
        while n < out.len() && self.at < self.total {
            let place = self.at as f64 * self.ratio;
            let (frame, part) = (place as u64, (place - place.floor()) as f32);
            // The last frame stands for the one that would follow it
            while self.frames_left > 0 && self.first + self.frames.len() as u64 <= frame + 1 {
                self.decode(frame)?;
            }
            let i = (frame - self.first) as usize;
            let Some(last) = self.frames.len().checked_sub(1) else { break };
            let (a, b) = (self.frames[i.min(last)], self.frames[(i + 1).min(last)]);
            out[n] = a + (b - a) * part;
            n += 1;
            self.at += 1;
        }
        Ok(n)
    }

    /// Reads another block and forgets the frames before `needed`.
    fn decode(&mut self, needed: u64) -> Result<(), String> {
        let old = ((needed - self.first) as usize).min(self.frames.len());
        self.frames.drain(..old);
        self.first += old as u64;
        let size = self.format.bytes();
        let want = self.frames_left.min(BLOCK as u64) as usize;
        self.raw.resize(want * size * self.channels, 0);
        self.from.read_exact(&mut self.raw).map_err(|e| {
            self.frames_left = 0;
            format!("cannot read WAV file: {e}")
        })?;
        self.frames_left -= want as u64;
        let share = 1.0 / self.channels as f32;
        let (format, channels) = (self.format, self.channels);
        self.frames.extend(self.raw.chunks_exact(size * channels).map(|f| f.chunks_exact(size).map(|b| format.value(b)).sum::<f32>() * share));
        Ok(())
    }
}

#[cfg(test)]
pub fn decode(bytes: &[u8]) -> Result<Vec<f32>, String> {
    let mut r = WavReader::new(std::io::Cursor::new(bytes))?;
    let mut out = vec![0.0; r.len() as usize + 10];
    let n = r.read(&mut out)?;
    out.truncate(n);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(kind: u16, bits: u16, channels: u16, rate: u32, said: u32, data: &[u8]) -> Vec<u8> {
        let mut w = b"RIFF\0\0\0\0WAVELIST\x03\0\0\0abc\0fmt \x10\0\0\0".to_vec();
        w.extend(kind.to_le_bytes());
        w.extend(channels.to_le_bytes());
        w.extend(rate.to_le_bytes());
        w.extend([0; 6]);
        w.extend(bits.to_le_bytes());
        w.extend(b"data");
        w.extend(said.to_le_bytes());
        w.extend(data);
        w
    }

    #[test]
    fn every_size_of_piece_gives_the_same_sound() {
        let sound: Vec<u8> = (0..30_000i32).flat_map(|i| ((i * 7919 % 60_000 - 30_000) as i16).to_le_bytes()).collect();
        for (rate, channels) in [(16_000, 1), (48_000, 2), (44_100, 1), (8_000, 2)] {
            let file = wav(1, 16, channels, rate, sound.len() as u32, &sound);
            let whole = decode(&file).unwrap();
            let frames = 30_000 / usize::from(channels);
            assert_eq!(whole.len(), (frames as f64 * 16_000.0 / f64::from(rate)).round() as usize);
            let mut r = WavReader::new(std::io::Cursor::new(&file)).unwrap();
            let (mut pieces, mut buf) = (Vec::<f32>::new(), [0.0; 137]);
            loop {
                let n = r.read(&mut buf).unwrap();
                pieces.extend(&buf[..n]);
                assert!(r.frames.len() <= 2 * BLOCK);
                if n < buf.len() {
                    break;
                }
            }
            assert_eq!(pieces, whole);
        }
    }

    #[test]
    fn all_formats_and_a_size_nobody_knew() {
        let half = |b: Vec<u8>, kind, bits| decode(&wav(kind, bits, 1, 16_000, u32::MAX, &b)).unwrap();
        assert_eq!(half(vec![0, 0x40, 0, 0xC0], 1, 16), [0.5, -0.5]);
        assert_eq!(half(vec![0, 0, 0x40, 0, 0, 0xC0], 1, 24), [0.5, -0.5]);
        assert_eq!(half(vec![0, 0, 0, 0x40, 0, 0, 0, 0xC0], 1, 32), [0.5, -0.5]);
        let floats = [0.5f32, f32::NAN, 7.0].iter().flat_map(|v| v.to_le_bytes()).collect();
        assert_eq!(half(floats, 3, 32), [0.5, 0.0, 1.0]);
        assert!(decode(&wav(6, 8, 1, 16_000, 2, &[0, 0])).is_err());
        assert_eq!(decode(&wav(1, 16, 1, 16_000, 0, &[])).unwrap(), []);
    }
}
