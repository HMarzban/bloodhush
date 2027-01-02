//! Microphones of a Linux desktop, through the client library of PulseAudio. PipeWire answers the same library, and both
//! know the real microphones by the names people see in their sound settings. ALSA, which cpal speaks, shows one entry
//! "default" there. `libpulse.so.0` is opened when it is there: without it, or without a sound server, cpal does the work.
//!
//! One connection lists, chooses and records. Nothing runs between two recordings.

use super::{AudioDeviceInfo, CaptureProcessor, TRANSPORT_BLUETOOTH, TRANSPORT_BUILTIN, TRANSPORT_USB};
use core::ffi::{CStr, c_char, c_int, c_void};
use std::ffi::CString;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

type Ptr = *mut c_void;

#[repr(C)]
struct SampleSpec {
    format: c_int,
    rate: u32,
    channels: u8,
}

#[repr(C)]
struct BufferAttr {
    maxlength: u32,
    tlength: u32,
    prebuf: u32,
    minreq: u32,
    fragsize: u32,
}

/// The beginning of `pa_source_info`, as far as it is read. The library never changes it, it only adds at the end.
#[repr(C)]
struct SourceInfo {
    name: *const c_char,
    index: u32,
    description: *const c_char,
    spec: SampleSpec,
    channel_map: [u32; 33],
    owner_module: u32,
    volume: [u32; 33],
    mute: c_int,
    monitor_of_sink: u32,
    monitor_of_sink_name: *const c_char,
    latency: u64,
    driver: *const c_char,
    flags: c_int,
    proplist: Ptr,
}

/// The beginning of `pa_server_info`
#[repr(C)]
struct ServerInfo {
    user_name: *const c_char,
    host_name: *const c_char,
    server_version: *const c_char,
    server_name: *const c_char,
    spec: SampleSpec,
    default_sink: *const c_char,
    default_source: *const c_char,
}

// As the headers of the library have it
#[cfg(target_pointer_width = "64")]
const _: () = assert!(
    core::mem::offset_of!(SourceInfo, description) == 16
        && core::mem::offset_of!(SourceInfo, monitor_of_sink) == 308
        && core::mem::offset_of!(SourceInfo, proplist) == 344
        && core::mem::offset_of!(ServerInfo, default_source) == 56
);

const FLOAT32: c_int = if cfg!(target_endian = "little") { 5 } else { 6 };
const INT16: c_int = if cfg!(target_endian = "little") { 3 } else { 4 };
const ADJUST_LATENCY: c_int = 0x2000;
const READY: c_int = 4; // of a context
const STREAM_READY: c_int = 2;
const INVALID: u32 = u32::MAX;
/// 20 ms of sound at a time
const FRAGMENT: u32 = 16_000 / 50 * 4;
/// A sound server that is being started may take a moment. One that hangs must not take the app with it.
const PATIENCE: Duration = Duration::from_millis(1500);

macro_rules! library {
    ($($name:ident($($arg:ty),*) $(-> $ret:ty)?;)*) => {
        #[allow(non_snake_case)]
        struct Api { $($name: unsafe extern "C" fn($($arg),*) $(-> $ret)?),* }
        impl Api {
            fn open() -> Option<Self> {
                unsafe extern "C" {
                    fn dlopen(file: *const c_char, mode: c_int) -> Ptr;
                    fn dlsym(lib: Ptr, name: *const c_char) -> Ptr;
                }
                unsafe {
                    let lib = dlopen(c"libpulse.so.0".as_ptr(), 2); // RTLD_NOW
                    if lib.is_null() {
                        return None;
                    }
                    Some(Self { $($name: {
                        let at = dlsym(lib, concat!("pa_", stringify!($name), "\0").as_ptr().cast());
                        if at.is_null() {
                            return None;
                        }
                        core::mem::transmute::<Ptr, unsafe extern "C" fn($($arg),*) $(-> $ret)?>(at)
                    }),* })
                }
            }
        }
    };
}

library! {
    mainloop_new() -> Ptr;
    mainloop_free(Ptr);
    mainloop_get_api(Ptr) -> Ptr;
    mainloop_prepare(Ptr, c_int) -> c_int;
    mainloop_poll(Ptr) -> c_int;
    mainloop_dispatch(Ptr) -> c_int;
    mainloop_wakeup(Ptr);
    context_new(Ptr, *const c_char) -> Ptr;
    context_connect(Ptr, *const c_char, c_int, Ptr) -> c_int;
    context_disconnect(Ptr);
    context_unref(Ptr);
    context_get_state(Ptr) -> c_int;
    context_get_server_info(Ptr, unsafe extern "C" fn(Ptr, *const ServerInfo, Ptr), Ptr) -> Ptr;
    context_get_source_info_list(Ptr, unsafe extern "C" fn(Ptr, *const SourceInfo, c_int, Ptr), Ptr) -> Ptr;
    operation_unref(Ptr);
    proplist_gets(Ptr, *const c_char) -> *const c_char;
    stream_new(Ptr, *const c_char, *const SampleSpec, *const c_void) -> Ptr;
    stream_connect_record(Ptr, *const c_char, *const BufferAttr, c_int) -> c_int;
    stream_connect_playback(Ptr, *const c_char, *const BufferAttr, c_int, *const c_void, Ptr) -> c_int;
    stream_write(Ptr, *const c_void, usize, Ptr, i64, c_int) -> c_int;
    stream_drain(Ptr, unsafe extern "C" fn(Ptr, c_int, Ptr), Ptr) -> Ptr;
    stream_set_read_callback(Ptr, unsafe extern "C" fn(Ptr, usize, Ptr), Ptr);
    stream_peek(Ptr, *mut *const c_void, *mut usize) -> c_int;
    stream_drop(Ptr) -> c_int;
    stream_get_state(Ptr) -> c_int;
    stream_disconnect(Ptr) -> c_int;
    stream_unref(Ptr);
}

fn api() -> Option<&'static Api> {
    static API: OnceLock<Option<Api>> = OnceLock::new();
    API.get_or_init(Api::open).as_ref()
}

unsafe fn text(s: *const c_char) -> String {
    if s.is_null() { String::new() } else { unsafe { CStr::from_ptr(s) }.to_string_lossy().into_owned() }
}

/// A connection to the sound server. Used by one thread at a time.
pub struct Server {
    api: &'static Api,
    main: Ptr,
    context: Ptr,
}

unsafe impl Send for Server {}

impl Drop for Server {
    fn drop(&mut self) {
        unsafe {
            if !self.context.is_null() {
                (self.api.context_disconnect)(self.context);
                (self.api.context_unref)(self.context);
            }
            (self.api.mainloop_free)(self.main);
        }
    }
}

#[derive(Default)]
struct Found {
    sources: Vec<(AudioDeviceInfo, bool)>, // and whether it is what a speaker plays
    listed: bool,
    default: Option<String>,
}

unsafe extern "C" fn on_source(_c: Ptr, i: *const SourceInfo, end: c_int, found: Ptr) {
    let found = unsafe { &mut *found.cast::<Found>() };
    if end != 0 || i.is_null() {
        found.listed = true;
        return;
    }
    let (i, api) = (unsafe { &*i }, api().unwrap());
    let property = |name: &CStr| unsafe {
        if i.proplist.is_null() { String::new() } else { text((api.proplist_gets)(i.proplist, name.as_ptr())) }
    };
    let (id, name, bus) = (unsafe { text(i.name) }, unsafe { text(i.description) }, property(c"device.bus"));
    let transport = match bus.as_str() {
        "bluetooth" => TRANSPORT_BLUETOOTH,
        "usb" => TRANSPORT_USB,
        "pci" => TRANSPORT_BUILTIN,
        _ if property(c"device.api") == "bluez5" || id.starts_with("bluez_") => TRANSPORT_BLUETOOTH,
        _ => 0,
    };
    let info = AudioDeviceInfo {
        name: if name.is_empty() { id.clone() } else { name },
        id,
        transport_type: transport,
        is_bluetooth: transport == TRANSPORT_BLUETOOTH,
        is_default: false,
    };
    found.sources.push((info, i.monitor_of_sink != INVALID));
}

unsafe extern "C" fn on_server(_c: Ptr, i: *const ServerInfo, found: Ptr) {
    let name = if i.is_null() { String::new() } else { unsafe { text((*i).default_source) } };
    unsafe { &mut *found.cast::<Found>() }.default = Some(name);
}

impl Server {
    /// `None` without the library or without a sound server.
    pub fn connect() -> Option<Self> {
        let api = api()?;
        unsafe {
            let main = (api.mainloop_new)();
            if main.is_null() {
                return None;
            }
            let context = (api.context_new)((api.mainloop_get_api)(main), c"Bloodhush".as_ptr());
            let server = Self { api, main, context };
            if context.is_null() || (api.context_connect)(context, core::ptr::null(), 0, core::ptr::null_mut()) < 0 {
                return None;
            }
            server.until(|| (api.context_get_state)(context) == READY).then_some(server)
        }
    }

    fn alive(&self) -> bool {
        unsafe { (self.api.context_get_state)(self.context) <= READY }
    }

    /// One round of the library's loop, which sleeps until something happens or the time is over.
    fn turn(&self, wait: Option<Duration>) -> bool {
        let micros = wait.map_or(-1, |w| w.as_micros().min(c_int::MAX as u128) as c_int);
        unsafe {
            (self.api.mainloop_prepare)(self.main, micros) >= 0
                && (self.api.mainloop_poll)(self.main) >= 0
                && (self.api.mainloop_dispatch)(self.main) >= 0
        }
    }

    fn until(&self, done: impl Fn() -> bool) -> bool {
        let end = Instant::now() + PATIENCE;
        loop {
            if done() {
                return true;
            }
            let now = Instant::now();
            if now >= end || !self.alive() || !self.turn(Some(end - now)) {
                return false;
            }
        }
    }

    /// The microphones. What a speaker plays is not one, unless the person made it their default.
    pub fn microphones(&self) -> Option<Vec<AudioDeviceInfo>> {
        // On the heap: a question that is answered too late may still be answered, until the connection is closed
        let found = Box::into_raw(Box::<Found>::default());
        let answered = unsafe {
            for question in [
                (self.api.context_get_server_info)(self.context, on_server, found.cast()),
                (self.api.context_get_source_info_list)(self.context, on_source, found.cast()),
            ] {
                if !question.is_null() {
                    (self.api.operation_unref)(question);
                }
            }
            self.until(|| (*found).listed && (*found).default.is_some())
        };
        if !answered {
            return None; // `found` is left behind on purpose, see above
        }
        let found = *unsafe { Box::from_raw(found) };
        let default = found.default.unwrap_or_default();
        Some(microphones_of(found.sources, &default))
    }

    /// Records until the answer is dropped. `id` is `None` for the default of the system, which the server may change meanwhile.
    pub fn record(self, id: Option<&str>, sound: CaptureProcessor) -> Option<Recording> {
        let api = self.api;
        let id = id.and_then(|id| CString::new(id).ok());
        let spec = SampleSpec { format: FLOAT32, rate: 16_000, channels: 1 };
        let attr = BufferAttr { maxlength: INVALID, tlength: INVALID, prebuf: INVALID, minreq: INVALID, fragsize: FRAGMENT };
        unsafe {
            let stream = (api.stream_new)(self.context, c"Dictation".as_ptr(), &spec, core::ptr::null());
            if stream.is_null() {
                return None;
            }
            let mut recording =
                Recording { stream, sound: Box::into_raw(Box::new(sound)), stop: Arc::default(), thread: None, server: self };
            (api.stream_set_read_callback)(stream, on_sound, recording.sound.cast());
            let name = id.as_ref().map_or(core::ptr::null(), |id| id.as_ptr());
            if (api.stream_connect_record)(stream, name, &attr, ADJUST_LATENCY) < 0
                || !recording.server.until(|| (api.stream_get_state)(stream) >= STREAM_READY)
                || (api.stream_get_state)(stream) != STREAM_READY
            {
                return None;
            }
            let (stop, parts) = (Arc::clone(&recording.stop), Parts { api, main: recording.server.main, stream });
            recording.thread = std::thread::Builder::new().name("bloodhush-mic".into()).spawn(move || listen(parts, &stop)).ok();
            recording.thread.is_some().then_some(recording)
        }
    }

    /// Plays one short sound to its end.
    pub fn play(&self, pcm: &[i16], rate: u32) -> bool {
        let api = self.api;
        let spec = SampleSpec { format: INT16, rate, channels: 1 };
        // 20 ms ahead: with the server's own choice, up to two seconds, the sound could come too late
        let attr = BufferAttr { maxlength: INVALID, tlength: rate / 50 * 2, prebuf: INVALID, minreq: INVALID, fragsize: INVALID };
        // Static, so that an answer that comes too late finds it. Only the one thread for sounds comes here
        static PLAYED: AtomicBool = AtomicBool::new(false);
        unsafe extern "C" fn on_played(_s: Ptr, _ok: c_int, _: Ptr) {
            PLAYED.store(true, Ordering::Release);
        }
        PLAYED.store(false, Ordering::Release);
        unsafe {
            let stream = (api.stream_new)(self.context, c"Sound Effects".as_ptr(), &spec, core::ptr::null());
            if stream.is_null() {
                return false;
            }
            let none = core::ptr::null_mut();
            let played = (api.stream_connect_playback)(stream, core::ptr::null(), &attr, ADJUST_LATENCY, none, none) >= 0
                && self.until(|| (api.stream_get_state)(stream) >= STREAM_READY)
                && (api.stream_get_state)(stream) == STREAM_READY
                && (api.stream_write)(stream, pcm.as_ptr().cast(), size_of_val(pcm), none, 0, 0) >= 0
                && {
                    let asked = (api.stream_drain)(stream, on_played, none);
                    if !asked.is_null() {
                        (api.operation_unref)(asked);
                    }
                    !asked.is_null() && self.until(|| PLAYED.load(Ordering::Acquire))
                };
            (api.stream_disconnect)(stream);
            (api.stream_unref)(stream);
            played
        }
    }
}

fn microphones_of(sources: Vec<(AudioDeviceInfo, bool)>, default: &str) -> Vec<AudioDeviceInfo> {
    // Without any microphone the server takes the speaker for the default by itself. Nobody chose that
    if sources.iter().all(|&(_, speaker)| speaker) {
        return Vec::new();
    }
    sources
        .into_iter()
        .filter(|(d, speaker)| !speaker || d.id == default)
        .map(|(d, _)| AudioDeviceInfo { is_default: d.id == default, ..d })
        .collect()
}

unsafe extern "C" fn on_sound(stream: Ptr, _bytes: usize, sound: Ptr) {
    let (api, sound) = (api().unwrap(), unsafe { &mut *sound.cast::<CaptureProcessor>() });
    loop {
        let (mut data, mut bytes) = (core::ptr::null(), 0);
        if unsafe { (api.stream_peek)(stream, &mut data, &mut bytes) } < 0 || bytes == 0 {
            return;
        }
        unsafe {
            hear(sound, data.cast(), bytes / 4);
            (api.stream_drop)(stream);
        }
    }
}

/// Without `data` it is a hole: sound that the server lost. It keeps its length as quiet, or the word after it would run into
/// the one before. Up to 8 s: more would leave too little room in the ring for what comes next.
unsafe fn hear(sound: &mut CaptureProcessor, data: *const f32, samples: usize) {
    if !data.is_null() {
        return sound.process_f32(unsafe { core::slice::from_raw_parts(data, samples) });
    }
    let mut left = samples.min(super::RING_CAP / 2);
    while left > 0 {
        let some = [0.0; 320];
        let n = left.min(some.len());
        sound.process_f32(&some[..n]);
        left -= n;
    }
}

struct Parts {
    api: &'static Api,
    main: Ptr,
    stream: Ptr,
}

unsafe impl Send for Parts {}

/// Ends by itself when the microphone or the server is gone: `CaptureHealth` then sees that no sound comes.
fn listen(p: Parts, stop: &AtomicBool) {
    unsafe {
        while !stop.load(Ordering::Acquire)
            && (p.api.stream_get_state)(p.stream) == STREAM_READY
            && (p.api.mainloop_prepare)(p.main, -1) >= 0
            && (p.api.mainloop_poll)(p.main) >= 0
            && (p.api.mainloop_dispatch)(p.main) >= 0
        {}
    }
}

pub struct Recording {
    stream: Ptr,
    sound: *mut CaptureProcessor,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    server: Server, // dropped last, after the stream
}

impl Drop for Recording {
    fn drop(&mut self) {
        let api = self.server.api;
        self.stop.store(true, Ordering::Release);
        unsafe {
            if let Some(thread) = self.thread.take() {
                (api.mainloop_wakeup)(self.server.main);
                let _ = thread.join();
            }
            (api.stream_disconnect)(self.stream);
            (api.stream_unref)(self.stream);
            drop(Box::from_raw(self.sound));
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::audio::{AudioCapture, TARGET_SR};
    use crate::{LEDE_AUDIO_STATE_LIVE, LEDE_AUDIO_STATE_STALLED, LEDE_MIC_POLICY_EXPLICIT, LEDE_MIC_POLICY_PREFER_NON_BT, LEDE_MIC_POLICY_SYSTEM_DEFAULT};
    use std::process::{Child, Command, Stdio};
    use std::thread::sleep;
    use std::time::{Duration, Instant};

    const SERVER: &str = "BLOODHUSH_TEST_SOUND_SERVER";

    fn pactl(words: &str) -> String {
        let out = Command::new("pactl").args(words.split(' ')).output().unwrap();
        assert!(out.status.success(), "pactl {words}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }

    /// A speaker that plays a tone for ever, and a microphone that hears it. Returns the microphone's module and the player.
    fn microphone(name: &str, title: &str, hz: f64) -> (String, Child) {
        pactl(&format!("load-module module-null-sink sink_name=room_{name}"));
        let module = pactl(&format!("load-module module-remap-source master=room_{name}.monitor source_name={name} source_properties=device.description={title}"));
        let tone: Vec<i16> = (0..480_000).map(|i| ((f64::from(i) * hz * core::f64::consts::TAU / TARGET_SR).sin() * 9000.0) as i16).collect();
        let file = std::env::temp_dir().join(format!("bloodhush-tone-{name}-{}.wav", std::process::id()));
        std::fs::write(&file, crate::audio::encode_wav_pcm16_mono(&tone, 16_000)).unwrap();
        let player = Command::new("paplay").arg(format!("--device=room_{name}")).arg(&file).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        (module, player)
    }

    /// The tone of the next 0.3 s of sound, by counting how often the wave crosses zero. 0 when nothing came. Only to the
    /// next 500: it says which microphone it is, and a busy computer leaves gaps that count as a few more crossings.
    fn heard(a: &AudioCapture) -> i32 {
        a.ring.clear();
        let (began, mut sound, mut n) = (Instant::now(), vec![0.0f32; 16_000], 0);
        while n < 4800 && began.elapsed() < Duration::from_secs(3) {
            sleep(Duration::from_millis(20));
            n += a.ring.pop_slice(&mut sound[n..]);
        }
        let crossings = sound[..n].windows(2).filter(|w| (w[0] < 0.0) != (w[1] < 0.0)).count();
        if n < 1600 || sound[..n].iter().all(|s| s.abs() < 0.01) { 0 } else { (crossings as f64 * TARGET_SR / 2.0 / n as f64 / 500.0).round() as i32 * 500 }
    }

    fn start(a: &mut AudioCapture, id: Option<&str>, policy: i32) -> String {
        let began = Instant::now();
        let got = a.start_with_policy(id, policy).unwrap();
        let open = began.elapsed();
        while a.capture_state() != LEDE_AUDIO_STATE_LIVE && began.elapsed() < Duration::from_secs(2) {
            sleep(Duration::from_millis(1));
        }
        println!("start {id:?}: open after {open:?}, first sound after {:?}", began.elapsed());
        got
    }

    /// Runs only as the child of the test below, beside a sound server of its own.
    #[test]
    fn two_microphones_as_child() {
        if std::env::var_os(SERVER).is_none() {
            return;
        }
        let (headset, mut tone_a) = microphone("headset", "Headset", 500.0);
        let (_, mut tone_b) = microphone("desk", "Desk", 1500.0);
        // The manager of the session comes up after the server
        let began = Instant::now();
        while !Command::new("pactl").args(["set-default-source", "desk"]).status().unwrap().success() {
            assert!(began.elapsed() < Duration::from_secs(10), "nobody knows the microphone \"desk\"");
            sleep(Duration::from_millis(50));
        }
        sleep(Duration::from_millis(500));

        let list = AudioCapture::list_devices_json();
        // This computer may have microphones of its own
        assert!(list.starts_with(r#"[{"id":"default","name":"System default","is_default":true,"is_bluetooth":false},"#), "{list}");
        for (id, name) in [("headset", "Headset"), ("desk", "Desk")] {
            assert!(list.contains(&format!(r#"{{"id":"{id}","name":"{name}","is_default":false,"is_bluetooth":false}}"#)), "{list}");
        }
        assert!(!list.contains("room_"), "a speaker: {list}");

        let mut a = AudioCapture::new();
        assert_eq!(start(&mut a, Some("headset"), LEDE_MIC_POLICY_EXPLICIT), "headset");
        assert_eq!(heard(&a), 500, "the chosen one, not the default");
        assert_eq!(start(&mut a, Some("headset"), LEDE_MIC_POLICY_PREFER_NON_BT), "headset");
        assert_eq!(heard(&a), 500);
        assert_eq!(start(&mut a, Some("desk"), LEDE_MIC_POLICY_EXPLICIT), "desk");
        assert_eq!(heard(&a), 1500);
        for policy in [LEDE_MIC_POLICY_SYSTEM_DEFAULT, LEDE_MIC_POLICY_EXPLICIT] {
            assert_eq!(start(&mut a, None, policy), "default");
            assert_eq!(heard(&a), 1500);
        }
        pactl("set-default-source headset");
        assert_eq!(start(&mut a, None, LEDE_MIC_POLICY_SYSTEM_DEFAULT), "default");
        assert_eq!(heard(&a), 500, "the default as it is now");
        pactl("set-default-source desk");

        // Unplugged in the middle of a dictation: the sound goes on from another one, or the app is told. It never hangs.
        assert_eq!(start(&mut a, Some("headset"), LEDE_MIC_POLICY_EXPLICIT), "headset");
        assert_eq!(heard(&a), 500);
        pactl(&format!("unload-module {headset}"));
        sleep(Duration::from_millis(2300));
        let (state, tone) = (a.capture_state(), heard(&a));
        println!("unplugged while recording: state {state}, tone {tone}");
        assert!((state == LEDE_AUDIO_STATE_LIVE && tone == 1500) || state == LEDE_AUDIO_STATE_STALLED, "state {state}, tone {tone}");
        let began = Instant::now();
        a.stop();
        assert!(began.elapsed() < Duration::from_millis(500));

        // And it is still the chosen one at the next start
        assert_eq!(start(&mut a, Some("headset"), LEDE_MIC_POLICY_EXPLICIT), "desk");
        assert_eq!(heard(&a), 1500);

        // The sounds of the app itself: the speaker beside the microphone "desk" plays nothing else from here on
        for tone in [&mut tone_a, &mut tone_b] {
            tone.kill().unwrap();
            tone.wait().unwrap();
        }
        pactl("set-default-sink room_desk");
        assert!((0..20).any(|_| heard(&a) == 0), "the tone goes on after its player ended");
        let mut best = (Duration::MAX, Duration::MAX);
        for cue in 1..=4 {
            a.ring.clear();
            let began = Instant::now();
            assert_eq!(AudioCapture::play_earcon(cue, 1.0), crate::LEDE_OK);
            let asked = began.elapsed();
            let (mut sound, mut first, mut loudest) = (vec![0.0f32; 16_000], None, 0.0f32);
            while began.elapsed() < first.unwrap_or(Duration::from_millis(900)) + Duration::from_millis(600) {
                sleep(Duration::from_millis(2));
                let n = a.ring.pop_slice(&mut sound);
                loudest = sound[..n].iter().fold(loudest, |m, s| m.max(s.abs()));
                if loudest > 0.02 && first.is_none() {
                    first = Some(began.elapsed());
                }
            }
            println!("sound {cue}: asked in {asked:?}, heard after {first:?}, loudest {loudest}");
            assert!(first.is_some() && loudest < 0.2, "sound {cue}: {loudest}");
            best = (best.0.min(asked), best.1.min(first.unwrap()));
        }
        // A busy computer holds up one or two of the four. An app that waits or is late does it every time
        assert!(best.0 < Duration::from_millis(20), "the app waited {:?} for the speaker", best.0);
        assert!(best.1 < Duration::from_millis(600), "every sound is late, the first after {:?}", best.1);
        a.stop();
    }

    #[test]
    fn two_microphones_on_a_real_sound_server() {
        let tools = "for t in dbus-run-session pipewire wireplumber pipewire-pulse pactl paplay; do command -v $t || exit 1; done";
        if !Command::new("sh").args(["-c", tools]).stdout(Stdio::null()).status().unwrap().success() {
            assert!(std::env::var_os("CI").is_none(), "needs dbus pipewire wireplumber pipewire-pulse pulseaudio-utils");
            eprintln!("not run: needs dbus pipewire wireplumber pipewire-pulse pulseaudio-utils");
            return;
        }
        let dir = std::env::temp_dir().join(format!("bloodhush-sound-{}", std::process::id()));
        // Both of these end a helper for good: wireplumber comes before the server, or pactl makes "pulse" while pipewire-pulse does
        std::fs::create_dir_all(dir.join("pulse")).unwrap();
        std::fs::set_permissions(&dir, std::os::unix::fs::PermissionsExt::from_mode(0o700)).unwrap();
        // What plays into the default speaker moves along when the default changes, also when the computer's own card turns up:
        // so the default is a speaker that no tone plays into
        let script = "pipewire & for i in $(seq 500); do [ -S \"$XDG_RUNTIME_DIR/pipewire-0\" ] && break; sleep 0.02; done; \
            wireplumber & pipewire-pulse & for i in $(seq 100); do pactl info >/dev/null && break; sleep 0.1; done; \
            pactl load-module module-null-sink sink_name=room_empty; for i in $(seq 100); do pactl set-default-sink room_empty && break; sleep 0.1; done; \
            \"$0\" --exact audio::pulse::tests::two_microphones_as_child --nocapture >&3 2>&3; rc=$?; pkill -P $$; exit $rc";
        let out = Command::new("dbus-run-session")
            .args(["--", "bash", "-c", &format!("exec 3>&1 >/dev/null 2>/dev/null; {script}")])
            .arg(std::env::current_exe().unwrap())
            .env(SERVER, "1")
            .envs([("HOME", &dir), ("XDG_RUNTIME_DIR", &dir)])
            .env_remove("PULSE_SERVER")
            .env_remove("DBUS_SESSION_BUS_ADDRESS")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        let said = String::from_utf8_lossy(&out.stdout);
        println!("{said}");
        assert!(out.status.success(), "{said}");
    }

    #[test]
    fn a_hole_in_the_recording_keeps_its_length() {
        let a = AudioCapture::new();
        let mut sound = crate::audio::CaptureProcessor::new(a.ring.clone(), a.levels.clone(), a.health.clone(), 16_000, 1);
        let (word, mut out) = ([0.5f32; 320], vec![1.0f32; crate::audio::RING_CAP]);
        unsafe {
            super::hear(&mut sound, word.as_ptr(), 320);
            super::hear(&mut sound, core::ptr::null(), 1000);
            super::hear(&mut sound, word.as_ptr(), 320);
        }
        let n = a.ring.pop_slice(&mut out); // the first sample of all only starts the resampler
        assert_eq!(n, 319 + 1000 + 320);
        assert!(out[..319].iter().chain(&out[1319..n]).all(|&s| s == 0.5) && out[319..1319].iter().all(|&s| s == 0.0));
        // One that is far too long leaves room for the next words
        unsafe {
            super::hear(&mut sound, core::ptr::null(), 10_000_000);
            super::hear(&mut sound, word.as_ptr(), 320);
        }
        let n = a.ring.pop_slice(&mut out);
        assert_eq!(out[n - 320..n], word);
    }

    #[test]
    fn what_a_speaker_plays_is_no_microphone() {
        let source = |id: &str| crate::audio::AudioDeviceInfo {
            id: id.into(), name: id.into(), transport_type: 0, is_bluetooth: false, is_default: false,
        };
        let all = vec![(source("speaker.monitor"), true), (source("mic"), false)];
        let ids = |default| super::microphones_of(all.clone(), default).iter().map(|d| (d.id.clone(), d.is_default)).collect::<Vec<_>>();
        assert_eq!(ids("mic"), [("mic".to_owned(), true)]);
        assert_eq!(ids("speaker.monitor"), [("speaker.monitor".to_owned(), true), ("mic".to_owned(), false)], "unless it was chosen as the default");
        let alone = vec![(source("speaker.monitor"), true)];
        assert_eq!(super::microphones_of(alone, "speaker.monitor"), [], "without a microphone nobody chose it: the server did");
    }
}
