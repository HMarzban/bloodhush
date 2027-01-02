//! Cross-platform 16 kHz mono f32 microphone capture (macOS AudioQueue / non-macOS cpal),
//! pure-Rust microphone selection policy, platform-agnostic CaptureHealth BT/stall watchdog,
//! lock-free SPSC ring, 16-band spectrum, and OnceLock native WAV earcon synthesizer.

use std::cell::UnsafeCell;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};

#[cfg(not(target_os = "macos"))]
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
#[cfg(not(target_os = "macos"))]
use cpal::{SampleFormat, Stream};

use crate::{
    LEDE_AUDIO_STATE_CONNECTING, LEDE_AUDIO_STATE_LIVE, LEDE_AUDIO_STATE_STALLED,
    LEDE_AUDIO_STATE_STOPPED, LEDE_EARCON_CANCEL, LEDE_EARCON_COMMIT, LEDE_EARCON_ERROR,
    LEDE_EARCON_START, LEDE_ERR_INVALID_ARG, LEDE_MIC_POLICY_EXPLICIT,
    LEDE_MIC_POLICY_PREFER_NON_BT, LEDE_MIC_POLICY_SYSTEM_DEFAULT, push_json_str,
};
#[cfg(target_os = "windows")]
use crate::LEDE_ERR_UNSUPPORTED;

#[cfg(target_os = "linux")]
mod pulse;
#[cfg(target_os = "linux")]
mod cue;

/* ---- CoreAudio Transport FourCC Constants (usable on all platforms for pure-Rust ranking) ---- */

pub const TRANSPORT_USB: u32 = u32::from_be_bytes(*b"usb ");
pub const TRANSPORT_THUNDERBOLT: u32 = u32::from_be_bytes(*b"thun");
pub const TRANSPORT_FIREWIRE: u32 = u32::from_be_bytes(*b"1394");
pub const TRANSPORT_DISPLAYPORT: u32 = u32::from_be_bytes(*b"dprt");
pub const TRANSPORT_HDMI: u32 = u32::from_be_bytes(*b"hdmi");
pub const TRANSPORT_PCI: u32 = u32::from_be_bytes(*b"pci ");
pub const TRANSPORT_BUILTIN: u32 = u32::from_be_bytes(*b"bltn");
pub const TRANSPORT_BLUETOOTH: u32 = u32::from_be_bytes(*b"blue");
pub const TRANSPORT_BLUETOOTH_LE: u32 = u32::from_be_bytes(*b"blea");

/// Stall / Bluetooth HFP bit-zero timeout in milliseconds.
pub const CAPTURE_STALL_TIMEOUT_MS: u64 = 2_000;

/// 16 seconds @ 16,000 Hz = 262,144 samples (power of two for mask wrap).
const RING_CAP: usize = 1 << 18;
const RING_MASK: usize = RING_CAP - 1;
const TARGET_SR: f64 = 16_000.0;
const FFT_WIN: usize = 256;

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Clone, Copy)]
struct LedeMacAudioDevice {
    uid: [core::ffi::c_char; 256],
    name: [core::ffi::c_char; 256],
    transport_type: u32,
    is_bluetooth: i32,
    is_default: i32,
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn lede_macos_audio_enumerate(out: *mut LedeMacAudioDevice, max_count: usize) -> i32;
    fn lede_macos_audio_start_uid(
        uid_or_null: *const core::ffi::c_char,
        user_ctx: *mut core::ffi::c_void,
    ) -> *mut core::ffi::c_void;
    fn lede_macos_audio_stop(handle: *mut core::ffi::c_void);
    fn lede_macos_earcon_play(
        earcon_id: i32,
        wav_bytes: *const u8,
        wav_len: usize,
        volume: f32,
    ) -> i32;
}

#[cfg(target_os = "macos")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_internal_push_audio_16k(
    samples: *const f32,
    count: usize,
    user_ctx: *mut core::ffi::c_void,
) {
    if samples.is_null() || count == 0 || user_ctx.is_null() {
        return;
    }
    let proc = &mut *(user_ctx as *mut CaptureProcessor);
    let slice = core::slice::from_raw_parts(samples, count);
    if !MIC_HEARD.load(Ordering::Relaxed) && slice.iter().any(|&s| s != 0.0) {
        MIC_HEARD.store(true, Ordering::Relaxed);
    }
    proc.process_16k_slice(slice, crate::shim::monotonic_elapsed_ms());
}

/// Without permission macOS delivers only zeros, so one other sample proves it.
#[cfg(target_os = "macos")]
static MIC_HEARD: AtomicBool = AtomicBool::new(false);

/// When macOS asks for the microphone during a dictation, its answer for this process stays "not asked yet" until the
/// next start (27.3), although sound arrives. The sound decides then.
#[cfg(target_os = "macos")]
pub fn mic_permission(answer: i32) -> i32 {
    if answer == crate::LEDE_PERM_UNKNOWN && MIC_HEARD.load(Ordering::Relaxed) {
        return crate::LEDE_PERM_GRANTED;
    }
    answer
}

/* ---- Pure-Rust Microphone Descriptor & Ranking Policy ---- */

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub transport_type: u32,
    pub is_bluetooth: bool,
    pub is_default: bool,
}

fn is_bt_device(d: &AudioDeviceInfo) -> bool {
    d.is_bluetooth
        || d.transport_type == TRANSPORT_BLUETOOTH
        || d.transport_type == TRANSPORT_BLUETOOTH_LE
}

fn mic_priority_tier(d: &AudioDeviceInfo) -> u8 {
    if is_bt_device(d) {
        return 3;
    }
    match d.transport_type {
        TRANSPORT_USB
        | TRANSPORT_THUNDERBOLT
        | TRANSPORT_FIREWIRE
        | TRANSPORT_PCI
        | TRANSPORT_DISPLAYPORT
        | TRANSPORT_HDMI => 0,
        TRANSPORT_BUILTIN => 1,
        _ => 2,
    }
}

fn find_device_uid_then_name<'a>(
    devices: &'a [AudioDeviceInfo],
    requested: &str,
) -> Option<&'a AudioDeviceInfo> {
    devices
        .iter()
        .find(|d| d.id == requested)
        .or_else(|| devices.iter().find(|d| d.name == requested))
}

/// 100% pure-Rust microphone selection policy:
/// - `LEDE_MIC_POLICY_EXPLICIT`: matches requested device by CoreAudio UID first, then 0.1.0
///   display-name fallback; if unplugged/missing, falls back to OS default or first device.
/// - `LEDE_MIC_POLICY_SYSTEM_DEFAULT`: selects the OS default input device (or first device).
/// - `LEDE_MIC_POLICY_PREFER_NON_BT`: honors a requested non-BT device (UID-then-name fallback),
///   otherwise ranks `USB/Thunderbolt/wired (0) > BuiltIn (1) > Other non-BT (2) > Bluetooth (3)`,
///   tie-breaking by `is_default` then enumeration order.
pub fn select_mic_device(
    devices: &[AudioDeviceInfo],
    requested_id: Option<&str>,
    mic_policy: i32,
) -> Option<AudioDeviceInfo> {
    if devices.is_empty() {
        return None;
    }
    let req = requested_id.filter(|s| !s.is_empty() && *s != "default");

    match mic_policy {
        LEDE_MIC_POLICY_SYSTEM_DEFAULT => devices
            .iter()
            .find(|d| d.is_default)
            .or_else(|| devices.first())
            .cloned(),
        LEDE_MIC_POLICY_EXPLICIT => {
            if let Some(want) = req
                && let Some(found) = find_device_uid_then_name(devices, want)
            {
                return Some(found.clone());
            }
            devices
                .iter()
                .find(|d| d.is_default)
                .or_else(|| devices.first())
                .cloned()
        }
        LEDE_MIC_POLICY_PREFER_NON_BT | _ => {
            if let Some(want) = req
                && let Some(found) = find_device_uid_then_name(devices, want)
                && !is_bt_device(found)
            {
                return Some(found.clone());
            }
            devices
                .iter()
                .enumerate()
                .min_by_key(|(idx, d)| (mic_priority_tier(d), !d.is_default, *idx))
                .map(|(_, d)| d.clone())
        }
    }
}

/* ---- Platform-Agnostic CaptureHealth (BT Bit-Zero Gate + 2000ms Stall Watchdog) ---- */

pub struct CaptureHealth {
    state: Arc<AtomicU8>,
    started_at_ms: AtomicU64,
    last_cb_ms: AtomicU64,
    bt_gate: AtomicBool,
}

const NO_CB_MS: u64 = u64::MAX;

impl CaptureHealth {
    pub fn new() -> Self {
        Self {
            state: Arc::new(AtomicU8::new(LEDE_AUDIO_STATE_STOPPED as u8)),
            started_at_ms: AtomicU64::new(0),
            last_cb_ms: AtomicU64::new(NO_CB_MS),
            bt_gate: AtomicBool::new(false),
        }
    }

    pub fn state_handle(&self) -> Arc<AtomicU8> {
        Arc::clone(&self.state)
    }

    pub fn begin(&self, now_ms: u64, is_bluetooth: bool) {
        self.started_at_ms.store(now_ms, Ordering::Release);
        self.last_cb_ms.store(NO_CB_MS, Ordering::Release);
        self.bt_gate.store(is_bluetooth, Ordering::Release);
        self.state
            .store(LEDE_AUDIO_STATE_CONNECTING as u8, Ordering::Release);
    }

    pub fn stop(&self) {
        self.state
            .store(LEDE_AUDIO_STATE_STOPPED as u8, Ordering::Release);
        self.started_at_ms.store(0, Ordering::Release);
        self.last_cb_ms.store(NO_CB_MS, Ordering::Release);
        self.bt_gate.store(false, Ordering::Release);
    }

    /// Invoked from the audio callback thread for each incoming PCM batch.
    /// Never downgrades `LIVE` back to `CONNECTING` or `STALLED`.
    pub fn on_audio_callback(&self, now_ms: u64, samples: &[f32]) {
        let cur = self.state.load(Ordering::Acquire) as i32;
        if cur == LEDE_AUDIO_STATE_STOPPED {
            return;
        }
        self.last_cb_ms.store(now_ms, Ordering::Release);
        if cur == LEDE_AUDIO_STATE_LIVE {
            return;
        }
        let bt_gate = self.bt_gate.load(Ordering::Acquire);
        let ready = if bt_gate {
            samples.iter().any(|&s| s.is_finite() && s != 0.0)
        } else {
            true
        };
        if ready {
            let _ = self.state.compare_exchange(
                cur as u8,
                LEDE_AUDIO_STATE_LIVE as u8,
                Ordering::AcqRel,
                Ordering::Acquire,
            );
        }
    }

    /// Polls current capture health at `now_ms`, applying the 2000ms stall watchdog for:
    /// - zero callbacks since `started_at_ms`
    /// - Bluetooth HFP bit-zero frames persisting >= 2000ms while still `CONNECTING`
    /// - hot-unplug / audio engine halt (>= 2000ms since `last_cb_ms` while `LIVE`)
    /// Uses CAS so a concurrent callback advancing to `LIVE` is never downgraded.
    pub fn poll_state(&self, now_ms: u64) -> i32 {
        let cur = self.state.load(Ordering::Acquire) as i32;
        if cur == LEDE_AUDIO_STATE_STOPPED || cur == LEDE_AUDIO_STATE_STALLED {
            return cur;
        }

        let started = self.started_at_ms.load(Ordering::Acquire);
        let last_cb = self.last_cb_ms.load(Ordering::Acquire);

        if cur == LEDE_AUDIO_STATE_CONNECTING {
            if now_ms.saturating_sub(started) >= CAPTURE_STALL_TIMEOUT_MS {
                match self.state.compare_exchange(
                    LEDE_AUDIO_STATE_CONNECTING as u8,
                    LEDE_AUDIO_STATE_STALLED as u8,
                    Ordering::AcqRel,
                    Ordering::Acquire,
                ) {
                    Ok(_) => return LEDE_AUDIO_STATE_STALLED,
                    Err(actual) => return actual as i32,
                }
            }
            return LEDE_AUDIO_STATE_CONNECTING;
        }

        if cur == LEDE_AUDIO_STATE_LIVE {
            let anchor = if last_cb != NO_CB_MS { last_cb } else { started };
            if now_ms.saturating_sub(anchor) >= CAPTURE_STALL_TIMEOUT_MS {
                // Re-check last_cb_ms to avoid stalling right as a fresh callback lands.
                if self.last_cb_ms.load(Ordering::Acquire) == last_cb {
                    match self.state.compare_exchange(
                        LEDE_AUDIO_STATE_LIVE as u8,
                        LEDE_AUDIO_STATE_STALLED as u8,
                        Ordering::AcqRel,
                        Ordering::Acquire,
                    ) {
                        Ok(_) => return LEDE_AUDIO_STATE_STALLED,
                        Err(actual) => return actual as i32,
                    }
                }
            }
            return LEDE_AUDIO_STATE_LIVE;
        }

        cur
    }
}

/* ---- OnceLock Native WAV Earcon Synthesizer (4 x 44.1 kHz 16-bit mono, < 25 KB total) ---- */

const EARCON_SR: u32 = 44_100;
static EARCON_WAVS: OnceLock<[Vec<u8>; 4]> = OnceLock::new();

fn encode_wav_pcm16_mono(samples: &[i16], sr: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36u32 + data_bytes;
    let mut wav = Vec::with_capacity(44 + data_bytes as usize);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&riff_size.to_le_bytes());
    wav.extend_from_slice(b"WAVE");
    wav.extend_from_slice(b"fmt ");
    wav.extend_from_slice(&16u32.to_le_bytes()); // PCM fmt chunk size
    wav.extend_from_slice(&1u16.to_le_bytes());  // PCM format
    wav.extend_from_slice(&1u16.to_le_bytes());  // mono
    wav.extend_from_slice(&sr.to_le_bytes());
    wav.extend_from_slice(&(sr * 2).to_le_bytes()); // byte rate
    wav.extend_from_slice(&2u16.to_le_bytes());  // block align
    wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        wav.extend_from_slice(&s.to_le_bytes());
    }
    wav
}

/// Synthesizes a smooth, continuous-phase, raised-cosine-windowed chirp (zero DC, zero clicks).
fn synth_earcon_pcm(
    dur_ms: u32,
    f_start: f64,
    f_end: f64,
    amp: f64,
    harmonic2_gain: f64,
    dip_mid: bool,
) -> Vec<i16> {
    let n = ((EARCON_SR as u64 * dur_ms as u64) / 1000) as usize;
    let mut out = Vec::with_capacity(n);
    let fade_in = ((EARCON_SR as f64) * 0.005).max(1.0);
    let fade_out = ((EARCON_SR as f64) * 0.008).max(1.0);
    let mut phase = 0.0f64;
    let sr = EARCON_SR as f64;

    for i in 0..n {
        let u = if n > 1 { (i as f64) / ((n - 1) as f64) } else { 0.0 };
        let freq = f_start + (f_end - f_start) * u;
        let fi = if (i as f64) < fade_in {
            0.5 * (1.0 - (core::f64::consts::PI * (i as f64) / fade_in).cos())
        } else {
            1.0
        };
        let rem = (n - 1 - i) as f64;
        let fo = if rem < fade_out {
            0.5 * (1.0 - (core::f64::consts::PI * rem / fade_out).cos())
        } else {
            1.0
        };
        let mod_env = if dip_mid {
            let d = (core::f64::consts::PI * u).sin();
            1.0 - 0.55 * (d * d * d * d)
        } else {
            1.0
        };
        let env = fi * fo * mod_env;
        let raw = phase.sin() + harmonic2_gain * (2.0 * phase).sin();
        let norm = 1.0 / (1.0 + harmonic2_gain.abs());
        let sample = (raw * norm * amp * env * 32767.0).round().clamp(-32760.0, 32760.0) as i16;
        out.push(sample);
        phase += 2.0 * core::f64::consts::PI * freq / sr;
    }
    // Guarantee exact zero endpoints so concatenation/playback never produces DC pops.
    if let Some(first) = out.first_mut() {
        *first = 0;
    }
    if let Some(last) = out.last_mut() {
        *last = 0;
    }
    out
}

fn build_all_earcon_wavs() -> [Vec<u8>; 4] {
    // Total duration = 58 + 62 + 45 + 55 = 220 ms -> ~19.6 KB total (< 25 KB budget).
    let start = encode_wav_pcm16_mono(&synth_earcon_pcm(58, 523.25, 659.25, 0.42, 0.12, false), EARCON_SR);
    let commit = encode_wav_pcm16_mono(&synth_earcon_pcm(62, 659.25, 783.99, 0.44, 0.10, false), EARCON_SR);
    let cancel = encode_wav_pcm16_mono(&synth_earcon_pcm(45, 440.00, 329.63, 0.34, 0.06, false), EARCON_SR);
    let error = encode_wav_pcm16_mono(&synth_earcon_pcm(55, 261.63, 220.00, 0.38, 0.08, true), EARCON_SR);
    [start, commit, cancel, error]
}

pub fn earcon_wav_bytes(earcon_id: i32) -> Option<&'static [u8]> {
    let idx = match earcon_id {
        LEDE_EARCON_START => 0,
        LEDE_EARCON_COMMIT => 1,
        LEDE_EARCON_CANCEL => 2,
        LEDE_EARCON_ERROR => 3,
        _ => return None,
    };
    let wavs = EARCON_WAVS.get_or_init(build_all_earcon_wavs);
    Some(wavs[idx].as_slice())
}

/* ---- Lock-Free SPSC Audio Ring & 16-Band Spectrum ---- */

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct LedeAudioLevels {
    pub rms: f32,
    pub peak: f32,
    pub bands: [f32; 16],
}

/// Lock-free single-producer single-consumer ring buffer for 16 kHz f32 PCM.
pub struct SpscRing {
    buf: Box<[UnsafeCell<f32>]>,
    head: AtomicUsize, // producer write cursor
    tail: AtomicUsize, // consumer read cursor
}

// SAFETY: Only the audio callback thread writes (`push`), and only the Blood consumer thread reads (`pop`).
unsafe impl Send for SpscRing {}
unsafe impl Sync for SpscRing {}

impl SpscRing {
    pub fn new() -> Self {
        // Zeroed pages from the allocator cost no memory until the first dictation touches them.
        let zeroed = Box::into_raw(vec![0.0f32; RING_CAP].into_boxed_slice());
        // SAFETY: `UnsafeCell<f32>` is `repr(transparent)` over `f32`.
        let buf = unsafe { Box::from_raw(zeroed as *mut [UnsafeCell<f32>]) };
        Self {
            buf,
            head: AtomicUsize::new(0),
            tail: AtomicUsize::new(0),
        }
    }

    pub fn clear(&self) {
        let h = self.head.load(Ordering::Acquire);
        self.tail.store(h, Ordering::Release);
    }

    #[inline]
    pub fn push(&self, sample: f32) {
        let h = self.head.load(Ordering::Relaxed);
        let t = self.tail.load(Ordering::Acquire);
        if h.wrapping_sub(t) >= RING_CAP {
            return; // drop newest if consumer stalled; never block audio thread
        }
        unsafe {
            *self.buf[h & RING_MASK].get() = sample;
        }
        self.head.store(h.wrapping_add(1), Ordering::Release);
    }

    pub fn pop_slice(&self, out: &mut [f32]) -> usize {
        let t = self.tail.load(Ordering::Relaxed);
        let h = self.head.load(Ordering::Acquire);
        let avail = h.wrapping_sub(t).min(out.len());
        for (i, slot) in out.iter_mut().take(avail).enumerate() {
            *slot = unsafe { *self.buf[t.wrapping_add(i) & RING_MASK].get() };
        }
        self.tail.store(t.wrapping_add(avail), Ordering::Release);
        avail
    }
}

pub struct AtomicLevels {
    rms: AtomicU32,
    peak: AtomicU32,
    bands: [AtomicU32; 16],
}

impl AtomicLevels {
    pub fn new() -> Self {
        Self {
            rms: AtomicU32::new(0),
            peak: AtomicU32::new(0),
            bands: core::array::from_fn(|_| AtomicU32::new(0)),
        }
    }

    pub fn store(&self, l: &LedeAudioLevels) {
        self.rms.store(l.rms.to_bits(), Ordering::Relaxed);
        self.peak.store(l.peak.to_bits(), Ordering::Relaxed);
        for i in 0..16 {
            self.bands[i].store(l.bands[i].to_bits(), Ordering::Relaxed);
        }
    }

    pub fn load(&self) -> LedeAudioLevels {
        let mut bands = [0.0f32; 16];
        for i in 0..16 {
            bands[i] = f32::from_bits(self.bands[i].load(Ordering::Relaxed));
        }
        LedeAudioLevels {
            rms: f32::from_bits(self.rms.load(Ordering::Relaxed)),
            peak: f32::from_bits(self.peak.load(Ordering::Relaxed)),
            bands,
        }
    }

    pub fn zero(&self) {
        self.store(&LedeAudioLevels::default());
    }
}

/// Zero-allocation audio callback processor: 16 kHz mono f32 -> SPSC ring + 16-band spectrum
/// + CaptureHealth heartbeat (plus downmix & linear resample on non-macOS cpal backends).
struct CaptureProcessor {
    ring: Arc<SpscRing>,
    levels: Arc<AtomicLevels>,
    health: Arc<CaptureHealth>,
    #[cfg(not(target_os = "macos"))]
    channels: usize,
    #[cfg(not(target_os = "macos"))]
    step: f64, // src_sr / 16000.0
    #[cfg(not(target_os = "macos"))]
    phase: f64,
    #[cfg(not(target_os = "macos"))]
    prev_mono: f32,
    #[cfg(not(target_os = "macos"))]
    has_prev: bool,
    win: [f32; FFT_WIN],
    win_pos: usize,
    cos_tbl: [[f32; FFT_WIN]; 16],
    sin_tbl: [[f32; FFT_WIN]; 16],
    smooth_bands: [f32; 16],
}

impl CaptureProcessor {
    fn new(
        ring: Arc<SpscRing>,
        levels: Arc<AtomicLevels>,
        health: Arc<CaptureHealth>,
        src_sr: u32,
        channels: u16,
    ) -> Self {
        #[cfg(target_os = "macos")]
        let _ = (src_sr, channels);

        let mut hann = [0.0f32; FFT_WIN];
        for (i, h) in hann.iter_mut().enumerate() {
            let theta = 2.0 * core::f32::consts::PI * (i as f32) / (FFT_WIN as f32);
            *h = 0.5 * (1.0 - theta.cos());
        }
        // 16 log-spaced center frequencies from 90 Hz to 7,400 Hz (Nyquist = 8,000 Hz)
        const CENTERS_HZ: [f32; 16] = [
            90.0, 125.0, 170.0, 230.0, 310.0, 420.0, 560.0, 750.0, 1000.0, 1340.0, 1800.0, 2400.0,
            3200.0, 4250.0, 5600.0, 7400.0,
        ];
        let mut cos_tbl = [[0.0f32; FFT_WIN]; 16];
        let mut sin_tbl = [[0.0f32; FFT_WIN]; 16];
        for b in 0..16 {
            let w = 2.0 * core::f32::consts::PI * CENTERS_HZ[b] / (TARGET_SR as f32);
            for n in 0..FFT_WIN {
                let ang = w * (n as f32);
                cos_tbl[b][n] = ang.cos() * hann[n];
                sin_tbl[b][n] = ang.sin() * hann[n];
            }
        }
        Self {
            ring,
            levels,
            health,
            #[cfg(not(target_os = "macos"))]
            channels: (channels as usize).max(1),
            #[cfg(not(target_os = "macos"))]
            step: (src_sr as f64) / TARGET_SR,
            #[cfg(not(target_os = "macos"))]
            phase: 0.0,
            #[cfg(not(target_os = "macos"))]
            prev_mono: 0.0,
            #[cfg(not(target_os = "macos"))]
            has_prev: false,
            win: [0.0; FFT_WIN],
            win_pos: 0,
            cos_tbl,
            sin_tbl,
            smooth_bands: [0.0; 16],
        }
    }

    #[cfg(any(target_os = "macos", test))]
    fn process_16k_slice(&mut self, samples: &[f32], now_ms: u64) {
        self.health.on_audio_callback(now_ms, samples);
        for &s in samples {
            self.push_16k(s);
        }
    }

    #[inline]
    fn push_16k(&mut self, sample: f32) {
        let s = if sample.is_finite() {
            sample.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        self.ring.push(s);
        self.win[self.win_pos] = s;
        self.win_pos += 1;
        if self.win_pos == FFT_WIN {
            self.win_pos = 0;
            self.compute_levels();
        }
    }

    fn compute_levels(&mut self) {
        let mut sum_sq = 0.0f32;
        let mut peak = 0.0f32;
        for &s in &self.win {
            sum_sq += s * s;
            let a = s.abs();
            if a > peak {
                peak = a;
            }
        }
        let rms = (sum_sq / (FFT_WIN as f32)).sqrt().clamp(0.0, 1.0);

        let inv_n = 2.0 / (FFT_WIN as f32);
        let mut bands = [0.0f32; 16];
        for b in 0..16 {
            let mut re = 0.0f32;
            let mut im = 0.0f32;
            for n in 0..FFT_WIN {
                let x = self.win[n];
                re += x * self.cos_tbl[b][n];
                im += x * self.sin_tbl[b][n];
            }
            let mag = (re * re + im * im).sqrt() * inv_n;
            // Perceptual log compression into [0, 1]
            let norm = ((1.0 + mag * 38.0).ln() / 3.66).clamp(0.0, 1.0);
            let prev = self.smooth_bands[b];
            let sm = if norm > prev {
                prev * 0.35 + norm * 0.65
            } else {
                prev * 0.72 + norm * 0.28
            };
            self.smooth_bands[b] = sm;
            bands[b] = sm;
        }
        self.levels.store(&LedeAudioLevels { rms, peak, bands });
    }

    #[cfg(not(target_os = "macos"))]
    fn ingest_mono(&mut self, mono: f32) {
        if !self.has_prev {
            self.prev_mono = mono;
            self.has_prev = true;
            return;
        }
        if (self.step - 1.0).abs() < 1e-6 {
            self.push_16k(mono);
            self.prev_mono = mono;
            return;
        }
        while self.phase < 1.0 {
            let frac = self.phase as f32;
            let out = self.prev_mono + (mono - self.prev_mono) * frac;
            self.push_16k(out);
            self.phase += self.step;
        }
        self.phase -= 1.0;
        self.prev_mono = mono;
    }

    #[cfg(not(target_os = "macos"))]
    fn process_f32(&mut self, data: &[f32]) {
        self.health
            .on_audio_callback(crate::shim::monotonic_elapsed_ms(), data);
        let ch = self.channels;
        let inv = 1.0 / (ch as f32);
        for frame in data.chunks_exact(ch) {
            let mut s = 0.0f32;
            for &v in frame {
                s += v;
            }
            self.ingest_mono(s * inv);
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn process_i16(&mut self, data: &[i16]) {
        let nonzero = data.iter().any(|&v| v != 0);
        let probe = if nonzero { [1.0f32] } else { [0.0f32] };
        self.health
            .on_audio_callback(crate::shim::monotonic_elapsed_ms(), &probe);
        let ch = self.channels;
        let inv = 1.0 / (ch as f32 * 32768.0);
        for frame in data.chunks_exact(ch) {
            let mut s = 0.0f32;
            for &v in frame {
                s += v as f32;
            }
            self.ingest_mono(s * inv);
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn process_u16(&mut self, data: &[u16]) {
        let nonzero = data.iter().any(|&v| v != 32768);
        let probe = if nonzero { [1.0f32] } else { [0.0f32] };
        self.health
            .on_audio_callback(crate::shim::monotonic_elapsed_ms(), &probe);
        let ch = self.channels;
        let inv = 1.0 / (ch as f32 * 32768.0);
        for frame in data.chunks_exact(ch) {
            let mut s = 0.0f32;
            for &v in frame {
                s += (v as f32) - 32768.0;
            }
            self.ingest_mono(s * inv);
        }
    }
}

#[cfg(target_os = "macos")]
struct MacAudioHandle {
    queue: *mut core::ffi::c_void,
    proc: *mut CaptureProcessor,
}

pub struct AudioCapture {
    pub ring: Arc<SpscRing>,
    pub levels: Arc<AtomicLevels>,
    pub health: Arc<CaptureHealth>,
    #[cfg(target_os = "macos")]
    mac_handle: Option<MacAudioHandle>,
    #[cfg(not(target_os = "macos"))]
    stream: Option<Stream>,
    #[cfg(target_os = "linux")]
    pulse: Option<pulse::Recording>,
}

// Note: AudioCapture is managed exclusively from the main/owner thread inside ShimContext.
/// cpal asks Windows for sound devices through one COM object for the whole process, made on the thread that asks first.
/// When that thread ends and no sound device holds it, COM unloads MMDevAPI.dll, and the next question jumps into memory
/// that is gone (0xc0000005). This keeps COM open for as long as the process lives.
#[cfg(target_os = "windows")]
fn keep_com_open() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let _ = unsafe { windows::Win32::System::Com::CoIncrementMTAUsage() };
    });
}

const SYSTEM_DEFAULT: &str = "default";

/// ALSA has a dozen names for the same card. What is left: its default, and each card once, with the name of the card.
/// `cards` is /proc/asound/cards: " 1 [Headset        ]: USB-Audio - Jabra Evolve 20".
#[cfg(target_os = "linux")]
fn alsa_microphones(found: &[AudioDeviceInfo], cards: &str) -> Vec<AudioDeviceInfo> {
    let mut out = vec![AudioDeviceInfo {
        id: SYSTEM_DEFAULT.to_owned(),
        name: SYSTEM_DEFAULT.to_owned(),
        transport_type: 0,
        is_bluetooth: false,
        is_default: true,
    }];
    for d in found {
        let Some(card) = d.id.strip_prefix("sysdefault:CARD=") else { continue };
        let title = cards.lines().find_map(|line| {
            let (short, long) = line.split_once('[')?.1.split_once("]: ")?;
            (short.trim() == card).then(|| long.split_once(" - ").map_or(long, |(_, name)| name).trim())
        });
        out.push(AudioDeviceInfo { name: title.unwrap_or(card).to_owned(), is_default: false, ..d.clone() });
    }
    if found.is_empty() { Vec::new() } else { out }
}

/// The list for the person begins with the choice that follows their sound settings.
fn with_system_default(mut devices: Vec<AudioDeviceInfo>) -> Vec<AudioDeviceInfo> {
    if devices.is_empty() {
        return devices;
    }
    devices.retain(|d| d.id != SYSTEM_DEFAULT);
    for i in 0..devices.len() {
        devices[i].is_default = false;
        let twins = devices[..i].iter().filter(|d| d.name == devices[i].name || d.name.starts_with(&format!("{} (", devices[i].name))).count();
        if twins > 0 {
            devices[i].name = format!("{} ({})", devices[i].name, twins + 1); // two of the same kind
        }
    }
    let first = AudioDeviceInfo {
        id: SYSTEM_DEFAULT.to_owned(),
        name: "System default".to_owned(),
        transport_type: 0,
        is_bluetooth: false,
        is_default: true,
    };
    devices.insert(0, first);
    devices
}

impl AudioCapture {
    pub fn new() -> Self {
        Self {
            ring: Arc::new(SpscRing::new()),
            levels: Arc::new(AtomicLevels::new()),
            health: Arc::new(CaptureHealth::new()),
            #[cfg(target_os = "macos")]
            mac_handle: None,
            #[cfg(not(target_os = "macos"))]
            stream: None,
            #[cfg(target_os = "linux")]
            pulse: None,
        }
    }

    #[cfg(target_os = "macos")]
    pub fn enumerate_devices() -> Vec<AudioDeviceInfo> {
        let mut raw = [LedeMacAudioDevice {
            uid: [0; 256],
            name: [0; 256],
            transport_type: 0,
            is_bluetooth: 0,
            is_default: 0,
        }; 64];
        let count = unsafe { lede_macos_audio_enumerate(raw.as_mut_ptr(), raw.len()) };
        let n = (count.max(0) as usize).min(raw.len());
        let mut out = Vec::with_capacity(n);
        for item in &raw[..n] {
            let uid = unsafe { core::ffi::CStr::from_ptr(item.uid.as_ptr()) }
                .to_string_lossy()
                .into_owned();
            let name = unsafe { core::ffi::CStr::from_ptr(item.name.as_ptr()) }
                .to_string_lossy()
                .into_owned();
            if uid.is_empty() && name.is_empty() {
                continue;
            }
            out.push(AudioDeviceInfo {
                id: if uid.is_empty() { name.clone() } else { uid },
                name: if name.is_empty() {
                    "Audio Input".to_owned()
                } else {
                    name
                },
                transport_type: item.transport_type,
                is_bluetooth: item.is_bluetooth != 0,
                is_default: item.is_default != 0,
            });
        }
        out
    }

    #[cfg(not(target_os = "macos"))]
    pub fn enumerate_devices() -> Vec<AudioDeviceInfo> {
        #[cfg(target_os = "windows")]
        keep_com_open();
        #[cfg(target_os = "linux")]
        if let Some(found) = pulse::Server::connect().and_then(|s| s.microphones()) {
            return found;
        }
        let host = cpal::default_host();
        let default_name = host
            .default_input_device()
            .and_then(|d| d.name().ok())
            .unwrap_or_default();
        let mut out = Vec::new();
        if let Ok(devs) = host.input_devices() {
            for (idx, d) in devs.enumerate() {
                let name = d.name().unwrap_or_else(|_| format!("Input {idx}"));
                let lower = name.to_ascii_lowercase();
                let is_bt = lower.contains("bluetooth")
                    || lower.contains("airpods")
                    || lower.contains("hands-free");
                let is_def = !default_name.is_empty() && name == default_name;
                out.push(AudioDeviceInfo {
                    id: name.clone(),
                    name,
                    transport_type: if is_bt { TRANSPORT_BLUETOOTH } else { 0 },
                    is_bluetooth: is_bt,
                    is_default: is_def,
                });
            }
        }
        #[cfg(target_os = "linux")]
        let out = alsa_microphones(&out, &std::fs::read_to_string("/proc/asound/cards").unwrap_or_default());
        out
    }

    pub fn list_devices_json() -> String {
        let devices = Self::enumerate_devices();
        let devices = with_system_default(devices);
        let mut out = String::from("[");
        for (idx, d) in devices.iter().enumerate() {
            if idx > 0 {
                out.push(',');
            }
            out.push_str("{\"id\":");
            push_json_str(&mut out, &d.id);
            out.push_str(",\"name\":");
            push_json_str(&mut out, &d.name);
            out.push_str(",\"is_default\":");
            out.push_str(if d.is_default { "true" } else { "false" });
            out.push_str(",\"is_bluetooth\":");
            out.push_str(if d.is_bluetooth { "true}" } else { "false}" });
        }
        out.push(']');
        out
    }

    pub fn start(&mut self, device_id: Option<&str>) -> Result<(), String> {
        self.start_with_policy(device_id, LEDE_MIC_POLICY_EXPLICIT)
            .map(|_| ())
    }

    pub fn start_with_policy(
        &mut self,
        device_id: Option<&str>,
        mic_policy: i32,
    ) -> Result<String, String> {
        self.stop();
        self.ring.clear();
        self.levels.zero();

        // Linux: one connection to the sound server lists, chooses and records
        #[cfg(target_os = "linux")]
        if let Some(server) = pulse::Server::connect()
            && let Some(devices) = server.microphones()
        {
            return self.start_pulse(server, &devices, device_id, mic_policy);
        }

        let devices = Self::enumerate_devices();
        let selected = select_mic_device(&devices, device_id, mic_policy);
        let is_bt = selected.as_ref().is_some_and(is_bt_device);
        let resolved_id = selected
            .as_ref()
            .map(|d| d.id.clone())
            .unwrap_or_else(|| {
                device_id
                    .filter(|s| !s.is_empty())
                    .unwrap_or("default")
                    .to_owned()
            });
        // Their own default is no other microphone than the one they asked for
        #[cfg(not(target_os = "linux"))]
        let resolved_id = match &selected {
            Some(mic) if mic.is_default && device_id.is_none_or(|id| id.is_empty() || id == SYSTEM_DEFAULT) => SYSTEM_DEFAULT.to_owned(),
            _ => resolved_id,
        };

        self.health
            .begin(crate::shim::monotonic_elapsed_ms(), is_bt);

        #[cfg(target_os = "macos")]
        {
            let uid_opt = selected
                .as_ref()
                .map(|d| d.id.as_str())
                .or_else(|| device_id.filter(|s| !s.is_empty() && *s != "default"));
            let dev_cstr = uid_opt.and_then(|s| std::ffi::CString::new(s).ok());
            let dev_ptr = dev_cstr
                .as_ref()
                .map_or(core::ptr::null(), |c| c.as_ptr());
            let proc_ptr = Box::into_raw(Box::new(CaptureProcessor::new(
                self.ring.clone(),
                self.levels.clone(),
                self.health.clone(),
                16_000,
                1,
            )));
            let handle =
                unsafe { lede_macos_audio_start_uid(dev_ptr, proc_ptr as *mut core::ffi::c_void) };
            if handle.is_null() {
                self.health.stop();
                unsafe {
                    drop(Box::from_raw(proc_ptr));
                }
                return Err("start macOS AudioQueue mic capture failed".to_string());
            }
            self.mac_handle = Some(MacAudioHandle {
                queue: handle,
                proc: proc_ptr,
            });
            Ok(resolved_id)
        }

        #[cfg(not(target_os = "macos"))]
        {
            let host = cpal::default_host();
            let want_name = selected
                .as_ref()
                .map(|d| d.id.as_str()) // what cpal calls its name
                .or_else(|| device_id.filter(|s| !s.is_empty() && *s != "default"));
            let device = match want_name {
                Some(want) => host
                    .input_devices()
                    .map_err(|e| {
                        self.health.stop();
                        format!("enumerate audio inputs failed: {e}")
                    })?
                    .find(|d| d.name().ok().as_deref() == Some(want))
                    .or_else(|| host.default_input_device()),
                None => host.default_input_device(),
            }
            .ok_or_else(|| {
                self.health.stop();
                "no audio input device available".to_string()
            })?;

            let cfg = device.default_input_config().map_err(|e| {
                self.health.stop();
                format!("default input config failed: {e}")
            })?;
            let sr = cfg.sample_rate().0;
            let ch = cfg.channels();
            let fmt = cfg.sample_format();
            let stream_cfg: cpal::StreamConfig = cfg.into();

            let mut proc = CaptureProcessor::new(
                self.ring.clone(),
                self.levels.clone(),
                self.health.clone(),
                sr,
                ch,
            );
            let err_fn = |_err| {};

            let stream = match fmt {
                SampleFormat::F32 => device
                    .build_input_stream(
                        &stream_cfg,
                        move |data: &[f32], _| proc.process_f32(data),
                        err_fn,
                        None,
                    )
                    .map_err(|e| {
                        self.health.stop();
                        format!("build f32 stream failed: {e}")
                    })?,
                SampleFormat::I16 => device
                    .build_input_stream(
                        &stream_cfg,
                        move |data: &[i16], _| proc.process_i16(data),
                        err_fn,
                        None,
                    )
                    .map_err(|e| {
                        self.health.stop();
                        format!("build i16 stream failed: {e}")
                    })?,
                SampleFormat::U16 => device
                    .build_input_stream(
                        &stream_cfg,
                        move |data: &[u16], _| proc.process_u16(data),
                        err_fn,
                        None,
                    )
                    .map_err(|e| {
                        self.health.stop();
                        format!("build u16 stream failed: {e}")
                    })?,
                other => {
                    self.health.stop();
                    return Err(format!("unsupported cpal sample format: {other:?}"));
                }
            };

            stream.play().map_err(|e| {
                self.health.stop();
                format!("start mic capture failed: {e}")
            })?;
            self.stream = Some(stream);
            Ok(resolved_id)
        }
    }

    #[cfg(target_os = "linux")]
    fn start_pulse(
        &mut self,
        server: pulse::Server,
        devices: &[AudioDeviceInfo],
        device_id: Option<&str>,
        mic_policy: i32,
    ) -> Result<String, String> {
        let mic = select_mic_device(devices, device_id, mic_policy).ok_or("no microphone")?;
        self.health.begin(crate::shim::monotonic_elapsed_ms(), is_bt_device(&mic));
        let sound = CaptureProcessor::new(self.ring.clone(), self.levels.clone(), self.health.clone(), 16_000, 1);
        // The default has no name here: then the sound goes on when the person changes it in the middle of a dictation
        self.pulse = server.record((!mic.is_default).then_some(mic.id.as_str()), sound);
        if self.pulse.is_none() {
            self.health.stop();
            return Err(format!("could not record from {}", mic.name));
        }
        let asked_for_default = device_id.is_none_or(|id| id.is_empty() || id == SYSTEM_DEFAULT);
        Ok(if mic.is_default && asked_for_default { SYSTEM_DEFAULT.to_owned() } else { mic.id })
    }

    pub fn capture_state(&self) -> i32 {
        self.health.poll_state(crate::shim::monotonic_elapsed_ms())
    }

    pub fn play_earcon(earcon_id: i32, volume: f32) -> i32 {
        if !volume.is_finite() {
            return LEDE_ERR_INVALID_ARG;
        }
        let Some(wav) = earcon_wav_bytes(earcon_id) else {
            return LEDE_ERR_INVALID_ARG;
        };
        #[cfg(target_os = "macos")]
        {
            unsafe {
                lede_macos_earcon_play(earcon_id, wav.as_ptr(), wav.len(), volume.clamp(0.0, 1.0))
            }
        }
        #[cfg(target_os = "linux")]
        {
            cue::play(wav, volume.clamp(0.0, 1.0))
        }
        #[cfg(target_os = "windows")]
        {
            let _ = wav; // the page plays them
            LEDE_ERR_UNSUPPORTED
        }
    }

    pub fn stop(&mut self) {
        #[cfg(target_os = "macos")]
        if let Some(h) = self.mac_handle.take() {
            unsafe {
                lede_macos_audio_stop(h.queue);
                drop(Box::from_raw(h.proc));
            }
        }
        #[cfg(not(target_os = "macos"))]
        if let Some(s) = self.stream.take() {
            let _ = s.pause();
        }
        #[cfg(target_os = "linux")]
        drop(self.pulse.take());
        self.health.stop();
        self.levels.zero();
    }
}

impl Drop for AudioCapture {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dev(id: &str, name: &str, transport: u32, is_bt: bool, is_default: bool) -> AudioDeviceInfo {
        AudioDeviceInfo {
            id: id.to_owned(),
            name: name.to_owned(),
            transport_type: transport,
            is_bluetooth: is_bt,
            is_default,
        }
    }

    #[test]
    fn select_mic_device_priority_and_010_name_fallback() {
        let bt = dev("BT-AIRPODS-UID", "AirPods Pro", TRANSPORT_BLUETOOTH, true, true);
        let builtin = dev(
            "BuiltInMicrophoneDevice",
            "MacBook Pro Microphone",
            TRANSPORT_BUILTIN,
            false,
            false,
        );
        let usb = dev("USB-SHURE-UID", "Shure MV7", TRANSPORT_USB, false, false);
        let tb = dev("TB-APOLLO-UID", "Apollo Twin", TRANSPORT_THUNDERBOLT, false, true);

        // 1. PreferNonBluetooth: USB/TB > BuiltIn > BT (even when BT is OS default)
        let list_all = vec![bt.clone(), builtin.clone(), usb.clone()];
        assert_eq!(
            select_mic_device(&list_all, Some("default"), LEDE_MIC_POLICY_PREFER_NON_BT),
            Some(usb.clone())
        );

        // Tie-breaker within USB/TB tier favors is_default
        let list_usb_tb = vec![usb.clone(), tb.clone(), builtin.clone(), bt.clone()];
        assert_eq!(
            select_mic_device(&list_usb_tb, None, LEDE_MIC_POLICY_PREFER_NON_BT),
            Some(tb.clone())
        );

        // BuiltIn beats BT when no USB/TB present
        let list_no_usb = vec![bt.clone(), builtin.clone()];
        assert_eq!(
            select_mic_device(&list_no_usb, None, LEDE_MIC_POLICY_PREFER_NON_BT),
            Some(builtin.clone())
        );

        // BT-only still falls back gracefully instead of returning None
        assert_eq!(
            select_mic_device(&[bt.clone()], None, LEDE_MIC_POLICY_PREFER_NON_BT),
            Some(bt.clone())
        );

        // 2. SystemDefault strictly picks OS default (even BT)
        assert_eq!(
            select_mic_device(&list_all, Some("USB-SHURE-UID"), LEDE_MIC_POLICY_SYSTEM_DEFAULT),
            Some(bt.clone())
        );

        // 3. Explicit UID match + 0.1.0 display-name fallback
        assert_eq!(
            select_mic_device(&list_all, Some("BuiltInMicrophoneDevice"), LEDE_MIC_POLICY_EXPLICIT),
            Some(builtin.clone())
        );
        assert_eq!(
            select_mic_device(&list_all, Some("MacBook Pro Microphone"), LEDE_MIC_POLICY_EXPLICIT),
            Some(builtin.clone())
        );
        // 0.1.0 saved name also works under PreferNonBluetooth when target is non-BT
        assert_eq!(
            select_mic_device(
                &list_all,
                Some("MacBook Pro Microphone"),
                LEDE_MIC_POLICY_PREFER_NON_BT
            ),
            Some(builtin.clone())
        );
        // 0.1.0 saved BT name under PreferNonBluetooth upgrades to non-BT USB mic
        assert_eq!(
            select_mic_device(&list_all, Some("AirPods Pro"), LEDE_MIC_POLICY_PREFER_NON_BT),
            Some(usb.clone())
        );
        // Empty list returns None
        assert_eq!(select_mic_device(&[], None, LEDE_MIC_POLICY_PREFER_NON_BT), None);
    }

    #[test]
    fn capture_health_stall_watchdogs_and_early_live_non_downgrade() {
        // 1. 0-callback stall at 2000ms
        let h1 = CaptureHealth::new();
        assert_eq!(h1.poll_state(100), LEDE_AUDIO_STATE_STOPPED);
        h1.begin(1_000, false);
        assert_eq!(h1.poll_state(1_000), LEDE_AUDIO_STATE_CONNECTING);
        assert_eq!(h1.poll_state(2_999), LEDE_AUDIO_STATE_CONNECTING);
        assert_eq!(h1.poll_state(3_000), LEDE_AUDIO_STATE_STALLED);
        assert_eq!(
            h1.state_handle().load(Ordering::Acquire) as i32,
            LEDE_AUDIO_STATE_STALLED
        );

        // 2. BT bit-zero stall at 2000ms even while zero callbacks keep arriving
        let h2 = CaptureHealth::new();
        h2.begin(10_000, true);
        let zeros = [0.0f32; 512];
        h2.on_audio_callback(10_500, &zeros);
        h2.on_audio_callback(11_500, &zeros);
        assert_eq!(h2.poll_state(11_999), LEDE_AUDIO_STATE_CONNECTING);
        h2.on_audio_callback(12_000, &zeros);
        assert_eq!(h2.poll_state(12_000), LEDE_AUDIO_STATE_STALLED);

        // 3. Early-LIVE non-downgrade: BT receives non-zero audio at t+200ms -> LIVE;
        //    subsequent all-zero callbacks past 2000ms MUST NOT downgrade LIVE!
        let h3 = CaptureHealth::new();
        h3.begin(20_000, true);
        h3.on_audio_callback(20_100, &zeros);
        assert_eq!(h3.poll_state(20_100), LEDE_AUDIO_STATE_CONNECTING);
        h3.on_audio_callback(20_200, &[0.0, 0.015, -0.01]);
        assert_eq!(h3.poll_state(20_200), LEDE_AUDIO_STATE_LIVE);
        // Sustained silence with ongoing callbacks past started_at + 2000ms stays LIVE
        h3.on_audio_callback(21_000, &zeros);
        h3.on_audio_callback(22_500, &zeros);
        assert_eq!(h3.poll_state(23_000), LEDE_AUDIO_STATE_LIVE);

        // 4. Hot-unplug watchdog: LIVE with zero callbacks for >= 2000ms -> STALLED
        assert_eq!(h3.poll_state(24_499), LEDE_AUDIO_STATE_LIVE);
        assert_eq!(h3.poll_state(24_500), LEDE_AUDIO_STATE_STALLED);

        // Stop resets cleanly to STOPPED
        h3.stop();
        assert_eq!(h3.poll_state(25_000), LEDE_AUDIO_STATE_STOPPED);
    }

    #[test]
    fn oncelock_earcon_waveforms_are_bounded_small_and_click_free() {
        let mut total_bytes = 0usize;
        for id in [
            LEDE_EARCON_START,
            LEDE_EARCON_COMMIT,
            LEDE_EARCON_CANCEL,
            LEDE_EARCON_ERROR,
        ] {
            let wav = earcon_wav_bytes(id).expect("valid earcon id");
            // Same pointer on repeated lookup (OnceLock)
            assert_eq!(
                wav.as_ptr(),
                earcon_wav_bytes(id).unwrap().as_ptr(),
                "earcon must be cached in OnceLock"
            );
            assert!(wav.len() > 44);
            assert_eq!(&wav[0..4], b"RIFF");
            assert_eq!(&wav[8..12], b"WAVE");
            let sr = u32::from_le_bytes(wav[24..28].try_into().unwrap());
            let ch = u16::from_le_bytes(wav[22..24].try_into().unwrap());
            let bits = u16::from_le_bytes(wav[34..36].try_into().unwrap());
            assert_eq!((sr, ch, bits), (44_100, 1, 16));
            let data_len = u32::from_le_bytes(wav[40..44].try_into().unwrap()) as usize;
            assert_eq!(data_len, wav.len() - 44);
            total_bytes += wav.len();

            let pcm = &wav[44..];
            let mut samples = Vec::with_capacity(pcm.len() / 2);
            for pair in pcm.chunks_exact(2) {
                samples.push(i16::from_le_bytes([pair[0], pair[1]]));
            }
            // Click-free exact zero endpoints
            assert_eq!(*samples.first().unwrap(), 0, "earcon {id} start must be 0");
            assert_eq!(*samples.last().unwrap(), 0, "earcon {id} end must be 0");

            // Bounded amplitude (no clipping) & smooth sample-to-sample derivative (no clicks)
            let mut max_abs: i32 = 0;
            let mut max_delta: i32 = 0;
            for i in 0..samples.len() {
                let s = (samples[i] as i32).abs();
                if s > max_abs {
                    max_abs = s;
                }
                if i > 0 {
                    let d = (samples[i] as i32 - samples[i - 1] as i32).abs();
                    if d > max_delta {
                        max_delta = d;
                    }
                }
            }
            assert!(
                max_abs > 2_000 && max_abs < 24_000,
                "earcon {id} amplitude out of bounded range: {max_abs}"
            );
            assert!(
                max_delta < 3_500,
                "earcon {id} has discontinuity / click: max_delta={max_delta}"
            );
        }

        assert!(
            total_bytes < 25 * 1024,
            "total earcon WAV size {total_bytes} exceeded 25 KB budget"
        );
        assert!(earcon_wav_bytes(0).is_none());
        assert!(earcon_wav_bytes(99).is_none());
        assert_eq!(AudioCapture::play_earcon(99, 0.5), LEDE_ERR_INVALID_ARG);
        assert_eq!(
            AudioCapture::play_earcon(LEDE_EARCON_START, f32::NAN),
            LEDE_ERR_INVALID_ARG
        );
        #[cfg(target_os = "macos")]
        {
            // Volume 0.0 exercises FFI cleanly without producing audible test noise.
            assert_eq!(AudioCapture::play_earcon(LEDE_EARCON_START, 0.0), crate::LEDE_OK);
        }
    }

    #[test]
    fn capture_processor_pushes_16k_samples_and_computes_levels() {
        let ring = Arc::new(SpscRing::new());
        let levels = Arc::new(AtomicLevels::new());
        let health = Arc::new(CaptureHealth::new());
        health.begin(1_000, false);
        let mut proc = CaptureProcessor::new(ring.clone(), levels.clone(), health.clone(), 16_000, 1);

        // 1 kHz sine wave @ 16 kHz (512 samples = 2 full FFT windows)
        let mut tone = [0.0f32; 512];
        for (i, slot) in tone.iter_mut().enumerate() {
            let t = 2.0 * core::f32::consts::PI * 1000.0 * (i as f32) / 16_000.0;
            *slot = 0.5 * t.sin();
        }

        #[cfg(target_os = "macos")]
        unsafe {
            // Null / empty guards must be harmless no-ops.
            lede_internal_push_audio_16k(core::ptr::null(), 16, core::ptr::null_mut());
            lede_internal_push_audio_16k(
                tone.as_ptr(),
                0,
                (&mut proc as *mut CaptureProcessor).cast(),
            );
            // Zeros are what an app without permission gets
            let mut other = CaptureProcessor::new(
                Arc::new(SpscRing::new()),
                Arc::new(AtomicLevels::new()),
                Arc::new(CaptureHealth::new()),
                16_000,
                1,
            );
            lede_internal_push_audio_16k(
                [0.0f32; 512].as_ptr(),
                512,
                (&mut other as *mut CaptureProcessor).cast(),
            );
            assert_eq!(mic_permission(crate::LEDE_PERM_UNKNOWN), crate::LEDE_PERM_UNKNOWN);
            lede_internal_push_audio_16k(
                tone.as_ptr(),
                tone.len(),
                (&mut proc as *mut CaptureProcessor).cast(),
            );
            assert_eq!(mic_permission(crate::LEDE_PERM_UNKNOWN), crate::LEDE_PERM_GRANTED);
            assert_eq!(mic_permission(crate::LEDE_PERM_DENIED), crate::LEDE_PERM_DENIED);
        }
        #[cfg(not(target_os = "macos"))]
        proc.process_16k_slice(&tone, 1_032);

        let mut drained = [0.0f32; 512];
        assert_eq!(ring.pop_slice(&mut drained), 512);
        assert!((drained[4] - tone[4]).abs() < 1e-6);
        assert_eq!(
            health.state_handle().load(Ordering::Acquire) as i32,
            LEDE_AUDIO_STATE_LIVE
        );

        let lv = levels.load();
        assert!(lv.rms > 0.25 && lv.rms < 0.5, "unexpected rms: {}", lv.rms);
        assert!(lv.peak > 0.45 && lv.peak <= 0.51, "unexpected peak: {}", lv.peak);
        // Band 8 is centered at 1,000 Hz and should dominate low/high bands.
        assert!(lv.bands[8] > lv.bands[0], "1kHz band should exceed 90Hz band");
        assert!(lv.bands[8] > lv.bands[15], "1kHz band should exceed 7.4kHz band");
    }

    /// Crashed on a Windows computer without a sound device: see `keep_com_open`.
    #[test]
    fn devices_can_be_asked_for_when_the_thread_that_asked_first_is_gone() {
        for _ in 0..2 {
            std::thread::spawn(AudioCapture::enumerate_devices).join().unwrap();
        }
    }

    #[test]
    fn audio_capture_stop_and_drop_are_idempotent() {
        let mut cap = AudioCapture::new();
        assert_eq!(cap.capture_state(), LEDE_AUDIO_STATE_STOPPED);
        cap.stop();
        cap.stop();
        let json = AudioCapture::list_devices_json();
        assert!(json.starts_with('[') && json.ends_with(']'));
        drop(cap);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_system_with_only_alsa_shows_each_card_once() {
        let found: Vec<_> = [
            "pipewire", "default", "hw:CARD=Headset,DEV=0", "plughw:CARD=Headset,DEV=0", "sysdefault:CARD=Headset",
            "surround41:CARD=Headset,DEV=0", "dsnoop:CARD=PCH,DEV=0", "sysdefault:CARD=PCH", "sysdefault:CARD=New",
        ]
        .iter()
        .map(|id| dev(id, id, 0, false, false))
        .collect();
        let cards = " 0 [PCH            ]: HDA-Intel - HDA Intel PCH\n                      HDA Intel PCH at 0xb1610000 irq 141\n \
            1 [Headset        ]: USB-Audio - Jabra Evolve 20\n                      GN Netcom Jabra at usb-0000:00:14.0-3, full speed\n";
        let out = alsa_microphones(&found, cards);
        let names: Vec<_> = out.iter().map(|d| (d.id.as_str(), d.name.as_str(), d.is_default)).collect();
        assert_eq!(names, [
            ("default", "default", true),
            ("sysdefault:CARD=Headset", "Jabra Evolve 20", false),
            ("sysdefault:CARD=PCH", "HDA Intel PCH", false),
            ("sysdefault:CARD=New", "New", false),
        ]);
        assert!(alsa_microphones(&[], cards).is_empty());
    }

    #[test]
    fn the_list_begins_with_the_default_and_tells_twins_apart() {
        let mic = |id| dev(id, "Webcam", TRANSPORT_USB, false, id == "b");
        let names: Vec<_> = with_system_default(vec![mic("a"), mic("b"), mic("c")]).into_iter().map(|d| (d.id, d.name, d.is_default)).collect();
        let want = [("default", "System default", true), ("a", "Webcam", false), ("b", "Webcam (2)", false), ("c", "Webcam (3)", false)];
        assert_eq!(names, want.map(|(id, name, d)| (id.to_owned(), name.to_owned(), d)));
        assert!(with_system_default(Vec::new()).is_empty());
    }
}
