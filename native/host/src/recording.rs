//! A recording, read and written down by several threads at once. Only the mechanics are here: reading the sound ahead,
//! telling its loudness, asking which language a stretch is in, writing a part down, and giving the texts out in order.
//! Where to cut and which language to write is decided by the app (`packages/core_models/src/split.blood`), so nothing of that is here.
//!
//! The threads share the models and each part runs on one of them: cutting one pass over several cores, as a dictation
//! does, loses much of them to waiting. Only the last part is cut, when the other threads have nothing left to do: a
//! short recording is a single part. The sound is kept as 16-bit values and only as far as it is still needed.
//!
//! The app asks and never waits: every function returns at once, unless it asks `lede_recording_state` to wait for news.

use core::ffi::{CStr, c_char};
use std::ffi::CString;
use std::collections::{BTreeMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

use tinyasr::{Models, Paragraphs, Transcription, Word};

use crate::asr::{HeardEach, LID_HELD, LedeAsrModels, TinylidModel, lid_hear_each};
use crate::media::{LedeAsrMediaDecoder, lede_asr_media_close, lede_asr_media_read};
use crate::{LEDE_ERR_INVALID_ARG, LEDE_OK, cstr_to_str, write_c_string, write_c_string_with_needed, write_err};

const RATE: usize = 16_000;
/// One loudness value for every 100 ms.
pub const LEVEL: usize = RATE / 10;
/// Sound read at a time (5 s).
const READ: usize = 5 * RATE;
/// Sound given to the recognizer at a time (2 s): so often a thread looks whether it should pause or stop.
const STEP: usize = 2 * RATE;

/// What the person wrote down for the recognizer to expect (names, words).
#[derive(Clone, Default)]
struct Context {
    title: String,
    description: String,
    caption: String,
    phrases: Vec<String>,
    score: f32,
}

// SAFETY: models are read-only while in use, and `Held` keeps them from being changed or freed.
unsafe impl Send for Held {}

/// Models in use: they are neither changed nor freed before the last of these is gone.
struct Held(&'static LedeAsrModels);

impl Held {
    fn new(m: &'static LedeAsrModels) -> Held {
        m.hold();
        Held(m)
    }

    fn models(&self) -> &'static Models {
        self.0.models()
    }
}

impl Clone for Held {
    fn clone(&self) -> Held {
        Held::new(self.0)
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        self.0.release();
    }
}

/// The language model in use, held in the same way.
struct HeldLid(*const TinylidModel);
// SAFETY: the language model is read-only, and `lede_lid_free` waits while it is held.
unsafe impl Send for HeldLid {}
// SAFETY: as above.
unsafe impl Sync for HeldLid {}

impl Drop for HeldLid {
    fn drop(&mut self) {
        LID_HELD.fetch_sub(1, Ordering::AcqRel);
    }
}

struct Source(*mut LedeAsrMediaDecoder);
// SAFETY: one thread at a time reads from it (it is taken out of the shared state for that).
unsafe impl Send for Source {}

impl Drop for Source {
    fn drop(&mut self) {
        // SAFETY: owned since `lede_recording_open`.
        unsafe { lede_asr_media_close(self.0) };
    }
}

struct Hear {
    id: u64,
    from: u64,
    to: u64,
    langs: Arc<[CString]>,
}

struct Part {
    id: u64,
    from: u64,
    to: u64,
    lang: String,
    beam: usize,
    models: Held,
}

/// A part that is written down, or is being written.
struct Written {
    lang: String,
    models: Held,
    /// Its text goes on where the part before it ends, in the same language.
    follows: bool,
    from: u64,
    to: u64,
    pieces: Option<Vec<Vec<Word>>>,
}

struct Ready {
    lang: String,
    words: Vec<Word>,
    /// Everything before this sample is in the texts given out so far.
    to: u64,
}

#[derive(Default)]
struct State {
    source: Option<Source>,
    sound: VecDeque<(u64, Arc<[i16]>)>,
    read_to: u64,
    /// Everything before this sample belongs to a part.
    cut_to: u64,
    hold: u64,
    ended: bool,
    failure: String,
    levels: Vec<f32>,
    rest: Vec<f32>,
    hears: VecDeque<Hear>,
    heard: VecDeque<(u64, HeardEach)>,
    parts: VecDeque<Part>,
    written: BTreeMap<u64, Written>,
    ready: VecDeque<Ready>,
    composing: bool,
    /// No further part will come, and then: every text is given out.
    complete: bool,
    finished: bool,
    /// Samples of all parts that are written down.
    done: u64,
    /// Samples of parts that could not be written down, from the first of them to the end of the last.
    lost: u64,
    lost_from: u64,
    lost_to: u64,
    composed_to: u64,
    context: Arc<Context>,
    paused: bool,
    quit: bool,
    working: usize,
    clock: Clock,
}

/// The time the work took: without pauses, and without the sleep of the computer.
#[derive(Default)]
struct Clock {
    worked: Duration,
    seen: Option<Instant>,
}

impl Clock {
    /// The app asks many times a second, so a long time without a question was sleep.
    const SLEPT: Duration = Duration::from_secs(5);

    fn look(&mut self, running: bool) {
        let now = Instant::now();
        let past = self.seen.map_or(Duration::ZERO, |t| now - t);
        if running && past < Self::SLEPT {
            self.worked += past;
        }
        self.seen = Some(now);
    }
}

struct Shared {
    st: Mutex<State>,
    wake: Condvar,
    /// Something new for the app.
    news: Condvar,
    /// The same as `State::paused`, to look at without the lock.
    stop: AtomicBool,
    lid: Option<HeldLid>,
    workers: usize,
    composer: Mutex<Option<Composer>>,
}

pub struct LedeRecording {
    shared: Arc<Shared>,
}

/// The paragraphs of the language that is being given out. `_models` after the paragraphs, which read them.
struct Composer {
    paragraphs: Paragraphs<'static>,
    lang: String,
    _models: Held,
}

enum Job {
    Hear(Hear),
    Write(Part),
    Compose,
    Read(Source),
}

impl State {
    /// The first sample anyone may still ask for.
    fn needed_from(&self) -> u64 {
        self.written.values().filter(|w| w.pieces.is_none()).map(|w| w.from).min().unwrap_or(self.cut_to)
    }

    fn forget_sound(&mut self) {
        let from = self.needed_from();
        while self.sound.front().is_some_and(|(at, b)| at + b.len() as u64 <= from) {
            self.sound.pop_front();
        }
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// What to do next. Short things that others wait for come first; reading ahead comes before writing only while few
    /// parts wait, so that no thread runs out of work.
    fn next(&self, s: &mut State) -> Option<Job> {
        if let Some(h) = s.hears.pop_front() {
            return Some(Job::Hear(h));
        }
        let next_is_written = s.written.first_key_value().map_or(s.complete && !s.finished, |(_, w)| w.pieces.is_some());
        if !s.composing && next_is_written {
            s.composing = true;
            return Some(Job::Compose);
        }
        let room = s.read_to - s.needed_from() < s.hold;
        if room && s.parts.len() * 2 <= self.workers && let Some(source) = s.source.take() {
            return Some(Job::Read(source));
        }
        s.parts.pop_front().map(Job::Write)
    }

    fn work(&self) {
        loop {
            let job = {
                let mut s = self.lock();
                loop {
                    if s.quit {
                        return;
                    }
                    if !s.paused && let Some(j) = self.next(&mut s) {
                        s.working += 1;
                        break j;
                    }
                    s = self.wake.wait(s).unwrap_or_else(|e| e.into_inner());
                }
            };
            match job {
                Job::Hear(h) => self.hear(h),
                Job::Write(p) => self.write(p),
                Job::Compose => self.compose(),
                Job::Read(source) => self.read(source),
            }
            self.lock().working -= 1;
            self.wake.notify_all();
            self.news.notify_all();
        }
    }

    /// Reads the next stretch of sound and tells its loudness.
    fn read(&self, source: Source) {
        let mut pcm = vec![0.0f32; READ];
        let (mut n, mut ended, mut err) = (0, false, [0 as c_char; 256]);
        while n < READ && !ended {
            // SAFETY: the decoder is ours while `source` lives; the rest of `pcm` has READ - n values.
            let got = unsafe { lede_asr_media_read(source.0, pcm.as_mut_ptr().add(n), READ - n, err.as_mut_ptr(), err.len()) };
            ended = got <= 0;
            if got < 0 {
                // SAFETY: NUL-terminated by `write_err`.
                let why = unsafe { CStr::from_ptr(err.as_ptr()) }.to_string_lossy().into_owned();
                self.lock().failure = if why.is_empty() { format!("the sound could not be read ({got})") } else { why };
            }
            n += got.max(0) as usize;
        }
        pcm.truncate(n);
        let sound: Arc<[i16]> = pcm.iter().map(|x| (x * 32768.0).round().clamp(-32768.0, 32767.0) as i16).collect();
        let mut s = self.lock();
        s.rest.extend_from_slice(&pcm);
        let whole = if ended { s.rest.len().div_ceil(LEVEL) } else { s.rest.len() / LEVEL };
        let loud = |c: &[f32]| (c.iter().map(|x| x * x).sum::<f32>() / c.len() as f32).sqrt();
        let new: Vec<f32> = s.rest.chunks(LEVEL).take(whole).map(loud).collect();
        s.levels.extend(new);
        let used = (whole * LEVEL).min(s.rest.len());
        s.rest.drain(..used);
        if n > 0 {
            let at = s.read_to;
            s.sound.push_back((at, sound));
            s.read_to += n as u64;
        }
        if ended {
            s.ended = true;
        } else {
            s.source = Some(source);
        }
    }

    /// The sound from sample `from` to `to`, as far as it is kept.
    fn sound(&self, from: u64, to: u64) -> Vec<f32> {
        let blocks: Vec<(u64, Arc<[i16]>)> =
            self.lock().sound.iter().filter(|(at, b)| *at < to && at + b.len() as u64 > from).cloned().collect();
        let mut out = Vec::with_capacity(to.saturating_sub(from) as usize);
        for (at, b) in blocks {
            let (a, z) = (from.saturating_sub(at) as usize, (to - at).min(b.len() as u64) as usize);
            out.extend(b[a.min(z)..z].iter().map(|&v| f32::from(v) / 32768.0));
        }
        out
    }

    fn hear(&self, h: Hear) {
        let pcm = self.sound(h.from, h.to);
        // SAFETY: held while the recording is open.
        let heard = self.lid.as_ref().map(|lid| unsafe { lid_hear_each(lid.0, &pcm, &h.langs) });
        self.lock().heard.push_back((h.id, heard.unwrap_or_default()));
    }

    /// Waits while the recording is paused. False when it was closed.
    fn go_on(&self) -> bool {
        let mut s = self.lock();
        while s.paused && !s.quit {
            s = self.wake.wait(s).unwrap_or_else(|e| e.into_inner());
        }
        !s.quit
    }

    /// Whether nothing else is left to write, so that the one part that is being written may use all threads.
    fn is_last(&self) -> bool {
        let s = self.lock();
        self.workers > 1 && s.complete && s.written.values().filter(|w| w.pieces.is_none()).count() == 1
    }

    fn write(&self, p: Part) {
        let context = self.lock().context.clone();
        let offset = (p.from as f64 / RATE as f64) as f32;
        let mut pieces: Vec<Vec<Word>> = Vec::new();
        match Transcription::new(p.models.models(), &p.lang, p.beam) {
            Ok(t) => {
                let mut t = t.plain();
                let sources = [(context.title.as_str(), 2.0f32), (&context.caption, 1.3), (&context.description, 1.0)];
                let phrases: Vec<&str> = context.phrases.iter().map(String::as_str).collect();
                t.set_context_with_phrases(&sources, &phrases, context.score);
                let mut at = p.from;
                while at < p.to {
                    if !self.go_on() {
                        return;
                    }
                    let to = (at + STEP as u64).min(p.to);
                    t.push(&self.sound(at, to));
                    if to == p.to {
                        t.finish();
                    }
                    loop {
                        tinyasr::spread(self.is_last());
                        let Some(mut ws) = t.next() else { break };
                        for w in &mut ws {
                            w.start += offset;
                            w.end += offset;
                        }
                        pieces.push(ws);
                        if !self.go_on() {
                            return;
                        }
                    }
                    self.lock().done += to - at;
                    at = to;
                }
            }
            // The rest of the recording is still written. `failure` is only for sound that cannot be read
            Err(_) => {
                let mut s = self.lock();
                s.lost_from = if s.lost == 0 { p.from } else { s.lost_from.min(p.from) };
                s.lost_to = s.lost_to.max(p.to);
                s.lost += p.to - p.from;
                s.done += p.to - p.from;
            }
        }
        tinyasr::spread(false);
        let mut s = self.lock();
        if let Some(w) = s.written.get_mut(&p.id) {
            w.pieces = Some(pieces);
        }
        s.forget_sound();
    }

    /// Gives out the texts of the parts that are next in order, put into paragraphs.
    fn compose(&self) {
        let mut now = self.composer.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            let (part, last) = {
                let mut s = self.lock();
                let part = match s.written.first_key_value() {
                    Some((_, w)) if w.pieces.is_some() => s.written.pop_first().map(|(_, w)| w),
                    None if s.complete && !s.finished => {
                        s.finished = true;
                        None
                    }
                    _ => {
                        s.composing = false;
                        return;
                    }
                };
                // the last of its language: nothing more to wait for
                let last = s.written.first_key_value().map_or(s.complete, |(_, n)| !n.follows);
                (part, last)
            };
            let Some(part) = part else {
                self.give(&mut now, true, None);
                continue;
            };
            if !part.follows || now.is_none() {
                self.give(&mut now, true, None);
                *now = Paragraphs::new(part.models.models(), &part.lang)
                    .ok()
                    .map(|paragraphs| Composer { paragraphs, lang: part.lang, _models: part.models });
            }
            if let Some(c) = now.as_mut() {
                part.pieces.into_iter().flatten().for_each(|ws| c.paragraphs.push(ws));
            }
            self.give(&mut now, last, Some(part.to));
        }
    }

    fn give(&self, now: &mut Option<Composer>, ended: bool, to: Option<u64>) {
        if let Some(c) = now {
            let words: Vec<Word> = core::iter::from_fn(|| c.paragraphs.next(ended)).flatten().collect();
            let mut s = self.lock();
            let to = to.unwrap_or(s.composed_to);
            s.composed_to = to;
            s.ready.push_back(Ready { lang: c.lang.clone(), words, to });
        }
        if ended {
            *now = None;
        }
    }
}

/// Threads of all recordings that have not ended.
static THREADS: AtomicUsize = AtomicUsize::new(0);

/// glibc keeps what a program frees for its next use: on Linux about 20 MB after a recording of ten minutes.
fn give_memory_back() {
    #[cfg(all(target_os = "linux", target_env = "gnu"))]
    {
        unsafe extern "C" {
            fn malloc_trim(pad: usize) -> i32;
        }
        // SAFETY: gives back free pages only.
        unsafe { malloc_trim(0) };
    }
}

/// Threads for recordings: this thread runs passes alone, and behind what the person is doing now.
fn be_a_worker(shared: &Arc<Shared>) {
    let s = shared.clone();
    // Often enough within a pass that a dictation has the processor to itself at once
    tinyasr::alone(move || {
        if s.stop.load(Ordering::Relaxed) {
            s.go_on();
        }
    });
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn pthread_set_qos_class_self_np(class: u32, relative: i32) -> i32;
        }
        // The default class. One below ("utility") runs on slow cores at a low clock: 15.5 s instead of 3.6 s.
        // SAFETY: changes this thread only.
        unsafe { pthread_set_qos_class_self_np(0x15, 0) };
    }
}

/* ---- C interface ---- */

/// What is going on, for `lede_recording_state`.
#[repr(C)]
pub struct LedeRecordingInfo {
    /// Samples read so far; all of them when `ended`.
    pub read: u64,
    /// Samples that are written down, in whatever order.
    pub done: u64,
    pub ended: i32,
    /// Every text was given out (`lede_recording_text` has the rest).
    pub finished: i32,
    /// Threads at work now.
    pub working: u32,
    pub failed: i32,
    /// Milliseconds of work, without pauses and the sleep of the computer.
    pub worked_ms: u64,
    /// Samples of parts that could not be written down, from the first of them to the end of the last.
    pub lost: u64,
    pub lost_from: u64,
    pub lost_to: u64,
}

/// Opens a recording. Takes `media` over in every case. `lid` may be null: then nobody can be asked for a language.
/// `hold`: samples kept at most ahead of the oldest part that is not written; at least twice the longest part.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_open(
    media: *mut LedeAsrMediaDecoder,
    lid: *const TinylidModel,
    workers: u32,
    hold: u64,
) -> *mut LedeRecording {
    if media.is_null() {
        return core::ptr::null_mut();
    }
    let workers = workers.clamp(1, 32) as usize;
    let lid = (!lid.is_null()).then(|| {
        LID_HELD.fetch_add(1, Ordering::AcqRel);
        HeldLid(lid)
    });
    let st = State { source: Some(Source(media)), hold: hold.max(READ as u64), clock: Clock { seen: Some(Instant::now()), ..Clock::default() }, ..State::default() };
    let shared = Arc::new(Shared { st: Mutex::new(st), wake: Condvar::new(), news: Condvar::new(), stop: AtomicBool::new(false), lid, workers, composer: Mutex::new(None) });
    for i in 0..workers {
        let s = shared.clone();
        THREADS.fetch_add(1, Ordering::AcqRel);
        let started = std::thread::Builder::new().name(format!("recording-{i}")).spawn(move || {
            be_a_worker(&s);
            s.work();
            drop(s);
            // The last thread to end: what all of them have freed goes back to the system
            if THREADS.fetch_sub(1, Ordering::AcqRel) == 1 {
                give_memory_back();
            }
        });
        if started.is_err() {
            THREADS.fetch_sub(1, Ordering::AcqRel);
            if i == 0 {
                return core::ptr::null_mut();
            }
        }
    }
    Box::into_raw(Box::new(LedeRecording { shared }))
}

/// What the recognizer should expect to hear; as for `lede_asr_session_set_context`. Call it before the first part.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_context(
    r: *const LedeRecording,
    title: *const c_char,
    description: *const c_char,
    caption: *const c_char,
    phrases_nl_utf8: *const c_char,
    score: f32,
) {
    let Some(r) = r.as_ref() else { return };
    let text = |p| cstr_to_str(p).unwrap_or("").to_owned();
    let phrases = text(phrases_nl_utf8).lines().map(str::trim).filter(|p| !p.is_empty()).take(64).map(String::from).collect();
    let c = Context { title: text(title), description: text(description), caption: text(caption), phrases, score };
    r.shared.lock().context = Arc::new(c);
}

/// `wait_ms`: waits at most so long for something new, for a program that has nothing else to do.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_state(r: *const LedeRecording, wait_ms: u32, out: *mut LedeRecordingInfo) -> i32 {
    let (Some(r), Some(out)) = (r.as_ref(), out.as_mut()) else { return LEDE_ERR_INVALID_ARG };
    let mut s = r.shared.lock();
    if wait_ms > 0 && s.levels.is_empty() && s.heard.is_empty() && s.ready.is_empty() && !s.finished {
        let wait = r.shared.news.wait_timeout(s, Duration::from_millis(wait_ms.into()));
        s = wait.unwrap_or_else(|e| e.into_inner()).0;
    }
    let finished = s.finished && !s.composing;
    let running = !s.paused && s.clock.seen.is_some();
    s.clock.look(running);
    *out = LedeRecordingInfo {
        read: s.read_to,
        done: s.done,
        ended: s.ended.into(),
        finished: finished.into(),
        working: s.working as u32,
        failed: (!s.failure.is_empty()).into(),
        worked_ms: s.clock.worked.as_millis() as u64,
        lost: s.lost,
        lost_from: s.lost_from,
        lost_to: s.lost_to,
    };
    LEDE_OK
}

/// Why the recording could not be read to its end.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_failure(r: *const LedeRecording, out: *mut c_char, out_len: usize) {
    if let Some(r) = r.as_ref() {
        write_err(&r.shared.lock().failure, out, out_len);
    }
}

/// The loudness of the sound read since the last call, a value for every 100 ms. Returns how many.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_levels(r: *const LedeRecording, out: *mut f32, max: usize) -> i64 {
    let Some(r) = r.as_ref().filter(|_| !out.is_null()) else { return LEDE_ERR_INVALID_ARG as i64 };
    let mut s = r.shared.lock();
    let n = s.levels.len().min(max);
    core::ptr::copy_nonoverlapping(s.levels.as_ptr(), out, n);
    s.levels.drain(..n);
    n as i64
}

/// Asks how likely each of `langs` (comma-separated) is between two samples. The answer comes with
/// `lede_recording_heard`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_hear(r: *const LedeRecording, id: u64, from: u64, to: u64, langs: *const c_char) -> i32 {
    let (Some(r), Some(langs)) = (r.as_ref(), cstr_to_str(langs)) else { return LEDE_ERR_INVALID_ARG };
    let langs = langs.split(',').filter_map(|l| CString::new(l.trim()).ok()).collect();
    r.shared.lock().hears.push_back(Hear { id, from, to, langs });
    r.shared.wake.notify_one();
    LEDE_OK
}

/// An answer, in any order: how many probabilities it has, in the order of the languages asked for (0 without speech),
/// or -1 when there is no answer now. `voiced_out`: samples of speech. `any_out`: the likeliest language of all.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_heard(
    r: *const LedeRecording,
    id_out: *mut u64,
    voiced_out: *mut u64,
    probs_out: *mut f32,
    probs_len: usize,
    any_out: *mut c_char,
    any_len: usize,
    any_prob_out: *mut f32,
) -> i32 {
    let Some(r) = r.as_ref() else { return -1 };
    if id_out.is_null() || voiced_out.is_null() || probs_out.is_null() || any_prob_out.is_null() {
        return -1;
    }
    let Some((id, h)) = r.shared.lock().heard.pop_front() else { return -1 };
    *id_out = id;
    *voiced_out = h.voiced as u64;
    *any_prob_out = h.any_prob;
    write_c_string(&h.any, any_out, any_len);
    let n = h.probs.len().min(probs_len);
    core::ptr::copy_nonoverlapping(h.probs.as_ptr(), probs_out, n);
    n as i32
}

/// Writes down the sound between two samples in `lang`. Parts are given in their order and leave nothing out; their
/// numbers go up. `follows`: same language as the part before, and the text goes on.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_write(
    r: *const LedeRecording,
    m: *const LedeAsrModels,
    id: u64,
    from: u64,
    to: u64,
    lang: *const c_char,
    beam: u32,
    follows: i32,
) -> i32 {
    let (Some(r), Some(m), Some(lang)) = (r.as_ref(), m.as_ref::<'static>(), cstr_to_str(lang)) else { return LEDE_ERR_INVALID_ARG };
    if to <= from {
        return LEDE_ERR_INVALID_ARG;
    }
    let (models, follows, lang) = (Held::new(m), follows != 0, lang.to_owned());
    let mut s = r.shared.lock();
    s.cut_to = s.cut_to.max(to);
    s.written.insert(id, Written { lang: lang.clone(), models: models.clone(), follows, from, to, pieces: None });
    s.parts.push_back(Part { id, from, to, lang, beam: beam.max(1) as usize, models });
    drop(s);
    r.shared.wake.notify_one();
    LEDE_OK
}

/// No further part will come.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_complete(r: *const LedeRecording) {
    if let Some(r) = r.as_ref() {
        r.shared.lock().complete = true;
        r.shared.wake.notify_all();
    }
}

/// The next text, in the order of the recording: words as a dictation gives them, timed from the
/// beginning of the recording. Returns the length, 0 when there is none now, or `LEDE_ERR_BUF_TOO_SMALL` with `needed_out` set (the
/// text stays). `to_out`: everything before this sample is in the texts given out so far.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_text(
    r: *const LedeRecording,
    json_out: *mut c_char,
    json_out_len: usize,
    needed_out: *mut usize,
    lang_out: *mut c_char,
    lang_len: usize,
    to_out: *mut u64,
) -> i32 {
    let Some(r) = r.as_ref().filter(|_| !to_out.is_null()) else { return LEDE_ERR_INVALID_ARG };
    let Some(text) = r.shared.lock().ready.pop_front() else { return 0 };
    let rc = write_c_string_with_needed(&tinyasr::words_json(&text.words), json_out, json_out_len, needed_out);
    if rc < 0 {
        r.shared.lock().ready.push_front(text);
        return rc;
    }
    *to_out = text.to;
    write_c_string(&text.lang, lang_out, lang_len);
    rc
}

/// Lets go of the processor within a fraction of a second, or goes on.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_pause(r: *const LedeRecording, paused: i32) {
    if let Some(r) = r.as_ref() {
        let mut s = r.shared.lock();
        if s.paused == (paused != 0) {
            return;
        }
        let was_running = !s.paused;
        s.clock.look(was_running);
        s.paused = paused != 0;
        r.shared.stop.store(s.paused, Ordering::Relaxed);
        drop(s);
        r.shared.wake.notify_all();
    }
}

/// Ends it, finished or not. Returns at once; threads that are in the middle of a sentence end a moment later, and hold
/// the models until then.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_recording_close(r: *mut LedeRecording) {
    if !r.is_null() {
        let r = Box::from_raw(r);
        r.shared.lock().quit = true;
        r.shared.stop.store(false, Ordering::Relaxed);
        r.shared.wake.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::asr::*;
    use crate::media::lede_asr_media_open;

    /// A mono WAV of 16-bit values, in a place of its own.
    fn wav_file(name: &str, pcm: &[i16]) -> CString {
        let mut w = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\x3e\0\0\0\x7d\0\0\x02\0\x10\0data".to_vec();
        w.extend((2 * pcm.len() as u32).to_le_bytes());
        w.extend(pcm.iter().flat_map(|v| v.to_le_bytes()));
        w[4..8].copy_from_slice(&(36 + 2 * pcm.len() as u32).to_le_bytes());
        let path = std::env::temp_dir().join(format!("lede_recording_{}_{name}.wav", std::process::id()));
        std::fs::write(&path, w).unwrap();
        CString::new(path.to_str().unwrap()).unwrap()
    }

    fn open(path: &CStr, lid: *const TinylidModel, workers: u32, hold_s: u64) -> *mut LedeRecording {
        let (mut ms, mut err) = (0, [0 as c_char; 256]);
        let media = unsafe { lede_asr_media_open(path.as_ptr(), &mut ms, err.as_mut_ptr(), err.len()) };
        assert!(!media.is_null());
        unsafe { lede_recording_open(media, lid, workers, hold_s * RATE as u64) }
    }

    fn state(r: *const LedeRecording, wait_ms: u32) -> LedeRecordingInfo {
        // SAFETY: a struct of numbers.
        let mut s: LedeRecordingInfo = unsafe { core::mem::zeroed() };
        assert_eq!(unsafe { lede_recording_state(r, wait_ms, &mut s) }, LEDE_OK);
        s
    }

    fn until(r: *const LedeRecording, mut what: impl FnMut(&LedeRecordingInfo) -> bool) -> LedeRecordingInfo {
        let t = Instant::now();
        loop {
            let s = state(r, 0);
            if what(&s) {
                return s;
            }
            assert!(t.elapsed() < Duration::from_secs(60), "it takes too long");
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    fn levels(r: *const LedeRecording) -> Vec<f32> {
        let mut buf = vec![0.0; 10_000];
        let n = unsafe { lede_recording_levels(r, buf.as_mut_ptr(), buf.len()) };
        buf.truncate(n as usize);
        buf
    }

    #[test]
    fn reads_ahead_as_far_as_allowed_and_tells_the_loudness() {
        // A second of sound, a second of silence, and so on for a minute and a bit
        let pcm: Vec<i16> = (0..60 * RATE + 700).map(|i| if i / RATE % 2 == 0 { if i % 2 == 0 { 8192 } else { -8192 } } else { 0 }).collect();
        let path = wav_file("levels", &pcm);
        let r = open(&path, core::ptr::null(), 3, 20);
        until(r, |s| s.read >= 20 * RATE as u64 && s.working == 0);
        let s = state(r, 0);
        assert!(s.read <= 25 * RATE as u64 && s.ended == 0 && s.finished == 0);
        unsafe { lede_recording_close(r) };

        let r = open(&path, core::ptr::null(), 3, 3_600);
        let mut all = Vec::new();
        let s = until(r, |s| {
            all.extend(levels(r));
            s.ended == 1
        });
        all.extend(levels(r));
        assert_eq!(s.read, pcm.len() as u64);
        assert_eq!(all.len(), 601);
        for (i, l) in all[..600].iter().enumerate() {
            assert!((l - if i / 10 % 2 == 0 { 0.25 } else { 0.0 }).abs() < 1e-4, "{i}: {l}");
        }
        assert_eq!(state(r, 0).finished, 0);
        unsafe { lede_recording_complete(r) };
        until(r, |s| s.finished == 1);
        unsafe { lede_recording_close(r) };
        std::fs::remove_file(path.to_str().unwrap()).unwrap();
    }

    #[test]
    fn a_question_without_a_language_model_has_an_empty_answer() {
        let path = wav_file("ask", &vec![1000; 2 * RATE]);
        let r = open(&path, core::ptr::null(), 1, 60);
        until(r, |s| s.ended == 1);
        unsafe { assert_eq!(lede_recording_hear(r, 7, 0, RATE as u64, c"en,es".as_ptr()), LEDE_OK) };
        let (mut id, mut voiced, mut probs, mut any, mut p) = (0, 9, [0.0; 4], [0 as c_char; 32], 0.0);
        let mut n = -1;
        until(r, |_| {
            n = unsafe { lede_recording_heard(r, &mut id, &mut voiced, probs.as_mut_ptr(), 4, any.as_mut_ptr(), 32, &mut p) };
            n >= 0
        });
        assert_eq!((n, id, voiced), (0, 7, 0));
        unsafe { lede_recording_close(r) };
        std::fs::remove_file(path.to_str().unwrap()).unwrap();
    }

    /// Processor time of this process.
    #[cfg(unix)]
    fn cpu_time() -> Duration {
        unsafe extern "C" {
            fn clock() -> core::ffi::c_long;
        }
        // SAFETY: takes nothing and returns a number; POSIX says a million to the second.
        Duration::from_micros(unsafe { clock() } as u64)
    }

    #[cfg(unix)]
    fn texts(r: *const LedeRecording) -> String {
        let mut out = String::new();
        let mut json = vec![0 as c_char; 1 << 20];
        let (mut need, mut lang, mut to) = (0, [0 as c_char; 32], 0);
        while unsafe { lede_recording_text(r, json.as_mut_ptr(), json.len(), &mut need, lang.as_mut_ptr(), 32, &mut to) } > 0 {
            // SAFETY: NUL-terminated by the call.
            out.push_str(unsafe { CStr::from_ptr(json.as_ptr()) }.to_str().unwrap());
        }
        out
    }

    /// With the real models: `TINYASR_TEST_MODELS=<folder> TINYASR_TEST_CLIP=<16 kHz mono 16-bit wav in English>`.
    /// Alone in its process, as it measures the processor time: `cargo test --release with_real_models`.
    #[cfg(unix)]
    #[test]
    fn with_real_models_it_writes_what_one_pass_writes_holds_still_and_lets_go() {
        let (Ok(dir), Ok(clip)) = (std::env::var("TINYASR_TEST_MODELS"), std::env::var("TINYASR_TEST_CLIP")) else { return };
        let bytes = std::fs::read(clip).unwrap();
        let clip: Vec<i16> = bytes[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
        let c = |name: &str| CString::new(format!("{dir}/{name}")).unwrap();
        let mut err = [0 as c_char; 256];
        let m = unsafe { lede_asr_load_file(c("en-ru-uk.tzf").as_ptr(), c("silero_vad.onnx").as_ptr(), err.as_mut_ptr(), 256) };
        assert!(!m.is_null());
        unsafe { assert_eq!(lede_asr_set_para_file(m, c("tinypar.tpar").as_ptr(), err.as_mut_ptr(), 256), LEDE_OK) };

        // One part, in a thread of its own, is the same as one pass: also its paragraphs
        let path = wav_file("one", &clip);
        let pcm: Vec<f32> = clip.iter().map(|v| f32::from(*v) / 32768.0).collect();
        let mut pass = Transcription::new(unsafe { (*m).models() }, "en", 4).unwrap();
        for s in pcm.chunks(STEP) {
            pass.push(s);
        }
        pass.finish();
        let want = tinyasr::words_json(&pass.flatten().collect::<Vec<_>>());
        let r = open(&path, core::ptr::null(), 2, 600);
        let n = until(r, |s| s.ended == 1).read;
        unsafe { assert_eq!(lede_recording_write(r, m, 0, 0, n, c"en".as_ptr(), 4, 0), LEDE_OK) };
        unsafe { lede_recording_complete(r) };
        let s = until(r, |s| s.finished == 1);
        assert_eq!((s.done, s.failed), (n, 0));
        assert!(s.worked_ms > 0);
        assert_eq!(texts(r).replace("][", ",").replace("[,", "["), want);
        unsafe { lede_recording_close(r) };
        std::fs::remove_file(path.to_str().unwrap()).unwrap();

        // The only part of a recording has all threads to itself, and holds still like the others. In the same words
        let minute: Vec<i16> = clip.iter().copied().cycle().take(60 * RATE).collect();
        let path = wav_file("minute", &minute);
        let mut got = Vec::new();
        unsafe { lede_asr_set_threads(m, 4) };
        for (workers, pause) in [(1, false), (4, false), (4, true)] {
            let r = open(&path, core::ptr::null(), workers, 600);
            let n = until(r, |s| s.ended == 1).read;
            let (cpu, t) = (cpu_time(), Instant::now());
            unsafe { assert_eq!(lede_recording_write(r, m, 0, 0, n, c"en".as_ptr(), 4, 0), LEDE_OK) };
            unsafe { lede_recording_complete(r) };
            if pause {
                std::thread::sleep(Duration::from_millis(150));
                unsafe { lede_recording_pause(r, 1) };
                std::thread::sleep(Duration::from_millis(200));
                assert_eq!(state(r, 0).finished, 0, "the clip is too short to be paused");
                let before = cpu_time();
                std::thread::sleep(Duration::from_millis(500));
                let used = cpu_time() - before;
                assert!(used < Duration::from_millis(25), "still at work: {used:?}");
                unsafe { lede_recording_pause(r, 0) };
            }
            until(r, |s| s.finished == 1);
            let at_once = (cpu_time() - cpu).as_secs_f32() / t.elapsed().as_secs_f32();
            eprintln!("one part of 60 s, {workers} threads, pause {pause}: {:?}, {at_once:.1} at work", t.elapsed());
            if !pause {
                assert!(if workers == 1 { at_once < 1.2 } else { at_once > 1.5 }, "{workers} threads, {at_once} at work");
            }
            got.push(texts(r));
            unsafe { lede_recording_close(r) };
        }
        assert!(got[0].len() > 100 && got.iter().all(|t| *t == got[0]));
        std::fs::remove_file(path.to_str().unwrap()).unwrap();

        // A part in a language that the model does not have is lost; the one after it is written, and the file was read well
        let path = wav_file("lost", &clip);
        let r = open(&path, core::ptr::null(), 2, 600);
        let n = until(r, |s| s.ended == 1).read;
        unsafe { assert_eq!(lede_recording_write(r, m, 0, 0, n / 2, c"fr".as_ptr(), 4, 0), LEDE_OK) };
        unsafe { assert_eq!(lede_recording_write(r, m, 1, n / 2, n, c"en".as_ptr(), 4, 0), LEDE_OK) };
        unsafe { lede_recording_complete(r) };
        let s = until(r, |s| s.finished == 1);
        assert_eq!((s.done, s.failed, s.lost, s.lost_from, s.lost_to), (n, 0, n / 2, 0, n / 2));
        assert!(texts(r).len() > 100);
        unsafe { lede_recording_close(r) };
        std::fs::remove_file(path.to_str().unwrap()).unwrap();

        // Ten minutes in parts of 30 s, with more threads than one
        let long: Vec<i16> = clip.iter().copied().cycle().take(600 * RATE).collect();
        let path = wav_file("long", &long);
        let r = open(&path, core::ptr::null(), 4, 3_600);
        until(r, |s| s.ended == 1);
        for i in 0..20u64 {
            let at = i * 30 * RATE as u64;
            unsafe { assert_eq!(lede_recording_write(r, m, i, at, at + 30 * RATE as u64, c"en".as_ptr(), 4, (i > 0).into()), LEDE_OK) };
        }
        until(r, |s| s.done > 0);
        unsafe { lede_recording_pause(r, 1) };
        std::thread::sleep(Duration::from_millis(200));
        let (before, s) = (cpu_time(), state(r, 0));
        std::thread::sleep(Duration::from_millis(500));
        let used = cpu_time() - before;
        eprintln!("processor time 200 ms after the pause, in 500 ms: {used:?}");
        assert!(used < Duration::from_millis(25), "still at work: {used:?}");
        let later = state(r, 0);
        assert_eq!((later.done, later.worked_ms), (s.done, s.worked_ms));
        unsafe { lede_recording_pause(r, 0) };
        until(r, |now| now.done > s.done);

        // Closed in the middle: the models are free a moment later
        unsafe { lede_recording_close(r) };
        let t = Instant::now();
        unsafe { lede_asr_free(m) };
        eprintln!("models free after {:?}", t.elapsed());
        assert!(t.elapsed() < Duration::from_secs(1));
        std::fs::remove_file(path.to_str().unwrap()).unwrap();
    }
}
