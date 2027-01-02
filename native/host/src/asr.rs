//! TinyASR v10 (25/25 features), TinyLID (13/13 native symbols), P-core auto-detect,
//! and lossless JSON buffer caching.

use core::ffi::{CStr, c_char, c_void};
use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};

use crate::{
    LEDE_ERR_BUF_TOO_SMALL, LEDE_ERR_CORRUPT, LEDE_ERR_DEVICE_UNAVAIL, LEDE_ERR_INVALID_ARG,
    LEDE_ERR_IO, LEDE_ERR_UNSUPPORTED, LEDE_OK, cstr_to_str, write_c_string,
    write_c_string_with_needed, write_err,
};

/* Bind directly to tinyasr's C ABI (compiled into the same staticlib via features = ["c-api"]). */
#[repr(C)]
pub struct tinyasr_models {
    _private: [u8; 0],
}
#[repr(C)]
pub struct tinyasr_session {
    _private: [u8; 0],
}
#[repr(C)]
pub struct TinylidModel {
    _private: [u8; 0],
}

pub type TinyParallelTask = unsafe extern "C" fn(ctx: *mut c_void, i: usize);
pub type TinyParallelFor =
    unsafe extern "C" fn(user: *mut c_void, n: usize, task: TinyParallelTask, ctx: *mut c_void);

/// Opaque model-bundle wrapper tracking live sessions/files so mutating model state
/// (`set_para`, `set_para_file`, `set_threads`, `use_gcd_pool`) is refused while in use.
pub struct LedeAsrModels {
    raw: *mut tinyasr_models,
    active: AtomicUsize,
}

impl LedeAsrModels {
    pub(crate) fn models(&self) -> &tinyasr::Models {
        // SAFETY: `raw` came from `tinyasr_load*`, which give a `Models`, and lives as long as `self`.
        unsafe { &*self.raw.cast() }
    }

    pub(crate) fn hold(&self) {
        self.active.fetch_add(1, Ordering::AcqRel);
    }

    pub(crate) fn release(&self) {
        self.active.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Recordings that may ask the language model (`crate::recording`).
pub(crate) static LID_HELD: AtomicUsize = AtomicUsize::new(0);

/// Waits while threads of a closed recording end their sentence. False: they still use it after 5 s.
fn let_go(users: &AtomicUsize) -> bool {
    (0..1_000).any(|_| {
        let free = users.load(Ordering::Acquire) == 0;
        if !free {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        free
    })
}

/// Opaque session wrapper caching `last_json` only on `LEDE_ERR_BUF_TOO_SMALL` retries.
pub struct LedeAsrSession {
    inner: *mut tinyasr_session,
    models: *const LedeAsrModels,
    last_json: String,
}

unsafe extern "C" {
    fn tinyasr_version() -> u32;
    fn tinyasr_load(
        asr: *const u8,
        asr_len: usize,
        vad: *const u8,
        vad_len: usize,
        err: *mut c_char,
        err_len: usize,
    ) -> *mut tinyasr_models;
    fn tinyasr_load_file(
        asr_path: *const c_char,
        vad_path: *const c_char,
        err: *mut c_char,
        err_len: usize,
    ) -> *mut tinyasr_models;
    fn tinyasr_set_para(
        m: *mut tinyasr_models,
        para: *const u8,
        para_len: usize,
        err: *mut c_char,
        err_len: usize,
    ) -> i32;
    fn tinyasr_set_para_file(
        m: *mut tinyasr_models,
        para_path: *const c_char,
        err: *mut c_char,
        err_len: usize,
    ) -> i32;
    fn tinyasr_free(m: *mut tinyasr_models);
    fn tinyasr_chunk_ms(m: *const tinyasr_models) -> u32;
    fn tinyasr_lang_count(m: *const tinyasr_models) -> u32;
    fn tinyasr_lang(m: *const tinyasr_models, i: u32) -> *const c_char;
    fn tinyasr_set_threads(m: *mut tinyasr_models, threads: u32);
    fn tinyasr_set_parallel_for(
        m: *mut tinyasr_models,
        parallel_for: Option<TinyParallelFor>,
        user: *mut c_void,
        threads: u32,
    );

    fn tinyasr_session_new(
        m: *const tinyasr_models,
        lang: *const c_char,
        clock: Option<extern "C" fn() -> f64>,
        beam: u32,
        low_cpu: i32,
        err: *mut c_char,
        err_len: usize,
    ) -> *mut tinyasr_session;
    fn tinyasr_session_push(s: *mut tinyasr_session, pcm: *const f32, n: usize) -> *const c_char;
    fn tinyasr_session_finish(s: *mut tinyasr_session) -> *const c_char;
    fn tinyasr_session_lang(s: *const tinyasr_session) -> *const c_char;
    fn tinyasr_session_set_context_ex(
        s: *mut tinyasr_session,
        title: *const c_char,
        description: *const c_char,
        caption: *const c_char,
        phrases_nl_utf8: *const c_char,
        score: f32,
    );
    fn tinyasr_session_free(s: *mut tinyasr_session);


    fn tinylid_load(model: *const u8, len: usize) -> *mut TinylidModel;
    fn tinylid_free(m: *mut TinylidModel);
    fn tinylid_num_languages(m: *const TinylidModel) -> u32;
    fn tinylid_n_mels(m: *const TinylidModel) -> u32;
    fn tinylid_language(m: *const TinylidModel, i: u32) -> *const c_char;
    fn tinylid_set_threads(m: *mut TinylidModel, threads: u32);
    fn tinylid_set_parallel_for(
        m: *mut TinylidModel,
        parallel_for: Option<TinyParallelFor>,
        user: *mut c_void,
        threads: u32,
    );
    fn tinylid_set_vad(m: *mut TinylidModel, vad: *const u8, len: usize) -> i32;
    fn tinylid_predict(
        m: *const TinylidModel,
        audio: *const f32,
        n: usize,
        sample_rate: u32,
        exact: i32,
        probs_out: *mut f32,
    ) -> i32;
    fn tinylid_predict_parallel(
        m: *const TinylidModel,
        audio: *const f32,
        n: usize,
        sample_rate: u32,
        exact: i32,
        probs_out: *mut f32,
    ) -> i32;
    fn tinylid_detect(
        m: *const TinylidModel,
        audio: *const f32,
        n: usize,
        candidates: *const c_char,
        lang_out: *mut c_char,
        lang_len: usize,
        p_out: *mut f32,
    ) -> i32;
    fn tinylid_pick(
        m: *const TinylidModel,
        probs: *const f32,
        candidates: *const c_char,
        lang_out: *mut c_char,
        lang_len: usize,
        p_out: *mut f32,
    ) -> i32;
    fn tinylid_chances(m: *const TinylidModel, probs: *const f32, candidates: *const c_char, out: *mut f32, out_len: usize) -> i32;
    fn tinylid_restrict(
        m: *const TinylidModel,
        probs: *const f32,
        langs: *const c_char,
        out: *mut f32,
    ) -> i32;
    fn tinylid_speech(m: *const TinylidModel, audio: *const f32, n: usize, out: *mut f32) -> i64;
    fn tinylid_log_mel(
        m: *const TinylidModel,
        audio: *const f32,
        n: usize,
        sample_rate: u32,
        out: *mut f32,
    ) -> i32;

    #[cfg(target_os = "macos")]
    fn lede_macos_perf_cores() -> u32;
    #[cfg(target_os = "macos")]
    fn lede_macos_gcd_parallel_for(
        user: *mut c_void,
        n: usize,
        task: TinyParallelTask,
        ctx: *mut c_void,
    );
}

/* ---- Performance-Core Auto-Detection ---- */

pub fn detect_perf_cores() -> u32 {
    #[cfg(target_os = "macos")]
    {
        let p = unsafe { lede_macos_perf_cores() };
        if p > 0 {
            return p;
        }
    }
    #[cfg(target_os = "linux")]
    {
        let mut caps = Vec::new();
        for cpu in 0..256 {
            let p = format!("/sys/devices/system/cpu/cpu{cpu}/cpu_capacity");
            match fs::read_to_string(&p) {
                Ok(txt) => caps.push(txt.trim().parse::<u32>().unwrap_or(0)),
                Err(_) => break,
            }
        }
        if let Some(&max_cap) = caps.iter().max()
            && max_cap > 0
        {
            let big = caps.iter().filter(|&&c| c * 10 >= max_cap * 9).count() as u32;
            if big > 0 {
                return big;
            }
        }
    }
    std::thread::available_parallelism()
        .map(|n| (n.get() as u32).clamp(1, 8))
        .unwrap_or(1)
}

/// What `threads = 0` stands for. More than 4 gain nothing (a file takes as long with 6 or 8, the last step after
/// the key goes up too), and while someone speaks they cost about 30 % more processor time.
fn auto_threads() -> u32 {
    detect_perf_cores().min(4)
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_asr_perf_cores() -> u32 {
    detect_perf_cores()
}

/// The cores of this computer, fast and slow. The second threads of a core are left out on Linux; on Windows they count.
#[unsafe(no_mangle)]
pub extern "C" fn lede_asr_all_cores() -> u32 {
    let n = std::thread::available_parallelism().map_or(1, |n| n.get() as u32);
    let twice = cfg!(target_os = "linux") && fs::read_to_string("/sys/devices/system/cpu/smt/active").is_ok_and(|s| s.trim() == "1");
    if twice { n.div_ceil(2) } else { n }
}

/// 1 while a session or a recording uses these models: they cannot be changed or freed then.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_busy(m: *const LedeAsrModels) -> i32 {
    m.as_ref().is_some_and(|m| m.active.load(Ordering::Acquire) > 0).into()
}

/* ---- ASR Wrappers ---- */

#[unsafe(no_mangle)]
pub extern "C" fn lede_asr_version() -> u32 {
    let c_ver = unsafe { tinyasr_version() };
    debug_assert_eq!(c_ver, tinyasr::version());
    c_ver
}

unsafe fn write_or_cache_json(
    json: &str,
    cache: &mut String,
    json_out: *mut c_char,
    json_out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let rc = write_c_string_with_needed(json, json_out, json_out_len, needed_out);
    if rc == LEDE_ERR_BUF_TOO_SMALL {
        cache.clear();
        cache.push_str(json);
    } else if !cache.is_empty() {
        cache.clear();
    }
    rc
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_load(
    asr: *const u8,
    asr_len: usize,
    vad: *const u8,
    vad_len: usize,
    err: *mut c_char,
    err_len: usize,
) -> *mut LedeAsrModels {
    let raw = tinyasr_load(asr, asr_len, vad, vad_len, err, err_len);
    if raw.is_null() {
        return core::ptr::null_mut();
    }
    Box::into_raw(Box::new(LedeAsrModels {
        raw,
        active: AtomicUsize::new(0),
    }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_load_file(
    asr_path: *const c_char,
    vad_path: *const c_char,
    err: *mut c_char,
    err_len: usize,
) -> *mut LedeAsrModels {
    let raw = tinyasr_load_file(asr_path, vad_path, err, err_len);
    if raw.is_null() {
        return core::ptr::null_mut();
    }
    Box::into_raw(Box::new(LedeAsrModels {
        raw,
        active: AtomicUsize::new(0),
    }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_set_para(
    m: *mut LedeAsrModels,
    para: *const u8,
    para_len: usize,
    err: *mut c_char,
    err_len: usize,
) -> i32 {
    let Some(models) = m.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if models.active.load(Ordering::Acquire) > 0 {
        write_err("model busy: active session or file", err, err_len);
        return LEDE_ERR_DEVICE_UNAVAIL;
    }
    if tinyasr_set_para(models.raw, para, para_len, err, err_len) == 1 {
        LEDE_OK
    } else {
        LEDE_ERR_CORRUPT
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_set_para_file(
    m: *mut LedeAsrModels,
    para_path: *const c_char,
    err: *mut c_char,
    err_len: usize,
) -> i32 {
    let Some(models) = m.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if models.active.load(Ordering::Acquire) > 0 {
        write_err("model busy: active session or file", err, err_len);
        return LEDE_ERR_DEVICE_UNAVAIL;
    }
    if tinyasr_set_para_file(models.raw, para_path, err, err_len) == 1 {
        LEDE_OK
    } else {
        LEDE_ERR_CORRUPT
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_set_threads(m: *mut LedeAsrModels, threads: u32) {
    let Some(models) = m.as_mut() else {
        return;
    };
    if models.active.load(Ordering::Acquire) > 0 {
        return;
    }
    let resolved = if threads == 0 {
        auto_threads()
    } else {
        threads
    };
    tinyasr_set_threads(models.raw, resolved);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_use_gcd_pool(m: *mut LedeAsrModels, threads: u32) -> i32 {
    let Some(models) = m.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if models.active.load(Ordering::Acquire) > 0 {
        return LEDE_ERR_DEVICE_UNAVAIL;
    }
    if models.raw.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let resolved = if threads == 0 {
        auto_threads()
    } else {
        threads
    };
    #[cfg(target_os = "macos")]
    {
        tinyasr_set_parallel_for(
            models.raw,
            Some(lede_macos_gcd_parallel_for),
            core::ptr::null_mut(),
            resolved,
        );
        LEDE_OK
    }
    #[cfg(not(target_os = "macos"))]
    {
        tinyasr_set_threads(models.raw, resolved);
        LEDE_OK
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_chunk_ms(m: *const LedeAsrModels) -> u32 {
    match m.as_ref() {
        Some(models) => tinyasr_chunk_ms(models.raw),
        None => 0,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_lang_count(m: *const LedeAsrModels) -> u32 {
    match m.as_ref() {
        Some(models) => tinyasr_lang_count(models.raw),
        None => 0,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_lang(
    m: *const LedeAsrModels,
    index: u32,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let Some(models) = m.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let p = tinyasr_lang(models.raw, index);
    if p.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let s = CStr::from_ptr(p).to_str().unwrap_or("");
    write_c_string(s, out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_free(m: *mut LedeAsrModels) {
    if !m.is_null() {
        // Still in use: better never freed than freed under someone's hands
        if !let_go(&(*m).active) {
            return;
        }
        let models = Box::from_raw(m);
        tinyasr_free(models.raw);
    }
}

/// How well a few seconds of sound read as `lang`: the log-probability of the likeliest text, at most 0. Of several languages
/// the one that is spoken mostly has the highest, also between models. `-INFINITY` when there is no text, or for bad arguments.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_likelihood(m: *const LedeAsrModels, lang: *const c_char, pcm: *const f32, n: usize) -> f32 {
    let (Some(models), Some(lang)) = (m.as_ref(), crate::cstr_to_str(lang)) else { return f32::NEG_INFINITY };
    if pcm.is_null() {
        return f32::NEG_INFINITY;
    }
    models.hold();
    let found = models.models().likelihood(std::slice::from_raw_parts(pcm, n), lang);
    models.release();
    found.unwrap_or(f32::NEG_INFINITY)
}

extern "C" fn host_monotonic_clock() -> f64 {
    crate::shim::lede_shim_monotonic_sec()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_new(
    m: *const LedeAsrModels,
    lang: *const c_char,
    beam: u32,
    low_cpu: i32,
    err: *mut c_char,
    err_len: usize,
) -> *mut LedeAsrSession {
    let Some(models) = m.as_ref() else {
        write_err("null models handle", err, err_len);
        return core::ptr::null_mut();
    };
    models.active.fetch_add(1, Ordering::AcqRel);
    let inner = tinyasr_session_new(
        models.raw,
        lang,
        Some(host_monotonic_clock),
        beam,
        low_cpu,
        err,
        err_len,
    );
    if inner.is_null() {
        models.active.fetch_sub(1, Ordering::AcqRel);
        return core::ptr::null_mut();
    }
    Box::into_raw(Box::new(LedeAsrSession {
        inner,
        models: m,
        last_json: String::new(),
    }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_set_context(
    s: *mut LedeAsrSession,
    title: *const c_char,
    description: *const c_char,
    caption: *const c_char,
    phrases_nl_utf8: *const c_char,
    score: f32,
) {
    if let Some(sess) = s.as_mut() {
        tinyasr_session_set_context_ex(
            sess.inner,
            title,
            description,
            caption,
            phrases_nl_utf8,
            score,
        );
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_push(
    s: *mut LedeAsrSession,
    pcm: *const f32,
    n: usize,
    json_out: *mut c_char,
    json_out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let Some(sess) = s.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let p = tinyasr_session_push(sess.inner, pcm, n);
    if p.is_null() {
        sess.last_json.clear();
        return LEDE_ERR_INVALID_ARG;
    }
    let json = CStr::from_ptr(p).to_str().unwrap_or("[]");
    write_or_cache_json(json, &mut sess.last_json, json_out, json_out_len, needed_out)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_finish(
    s: *mut LedeAsrSession,
    json_out: *mut c_char,
    json_out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let Some(sess) = s.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let p = tinyasr_session_finish(sess.inner);
    if p.is_null() {
        sess.last_json.clear();
        return LEDE_ERR_INVALID_ARG;
    }
    let json = CStr::from_ptr(p).to_str().unwrap_or("[]");
    write_or_cache_json(json, &mut sess.last_json, json_out, json_out_len, needed_out)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_read_last_json(
    s: *const LedeAsrSession,
    json_out: *mut c_char,
    json_out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let Some(sess) = s.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    write_c_string_with_needed(&sess.last_json, json_out, json_out_len, needed_out)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_lang(
    s: *const LedeAsrSession,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let Some(sess) = s.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let p = tinyasr_session_lang(sess.inner);
    if p.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let lang = CStr::from_ptr(p).to_str().unwrap_or("");
    write_c_string(lang, out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_asr_session_free(s: *mut LedeAsrSession) {
    if !s.is_null() {
        let sess = Box::from_raw(s);
        tinyasr_session_free(sess.inner);
        if let Some(models) = sess.models.as_ref() {
            models.active.fetch_sub(1, Ordering::AcqRel);
        }
    }
}

/* ---- TinyLID Wrappers (13/13 native tinylid.h coverage) ---- */

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_load(model: *const u8, len: usize) -> *mut TinylidModel {
    tinylid_load(model, len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_load_file(
    model_path: *const c_char,
    err: *mut c_char,
    err_len: usize,
) -> *mut TinylidModel {
    let Some(path) = cstr_to_str(model_path) else {
        write_err("invalid model_path", err, err_len);
        return core::ptr::null_mut();
    };
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            write_err(&format!("failed to read tinylid file: {e}"), err, err_len);
            return core::ptr::null_mut();
        }
    };
    let m = tinylid_load(bytes.as_ptr(), bytes.len());
    if m.is_null() {
        write_err("invalid or corrupt tinylid model file", err, err_len);
    }
    m
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_set_vad(
    m: *mut TinylidModel,
    vad: *const u8,
    len: usize,
) -> i32 {
    if tinylid_set_vad(m, vad, len) == 0 {
        LEDE_OK
    } else {
        LEDE_ERR_CORRUPT
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_set_vad_file(
    m: *mut TinylidModel,
    vad_path: *const c_char,
    err: *mut c_char,
    err_len: usize,
) -> i32 {
    let Some(path) = cstr_to_str(vad_path) else {
        write_err("invalid vad_path", err, err_len);
        return LEDE_ERR_INVALID_ARG;
    };
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            write_err(&format!("failed to read vad file: {e}"), err, err_len);
            return LEDE_ERR_IO;
        }
    };
    if tinylid_set_vad(m, bytes.as_ptr(), bytes.len()) == 0 {
        LEDE_OK
    } else {
        write_err("invalid Silero VAD model", err, err_len);
        LEDE_ERR_CORRUPT
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_set_threads(m: *mut TinylidModel, threads: u32) {
    let resolved = if threads == 0 {
        auto_threads()
    } else {
        threads
    };
    tinylid_set_threads(m, resolved);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_use_gcd_pool(m: *mut TinylidModel, threads: u32) -> i32 {
    if m.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let resolved = if threads == 0 {
        auto_threads()
    } else {
        threads
    };
    #[cfg(target_os = "macos")]
    {
        tinylid_set_parallel_for(
            m,
            Some(lede_macos_gcd_parallel_for),
            core::ptr::null_mut(),
            resolved,
        );
        LEDE_OK
    }
    #[cfg(not(target_os = "macos"))]
    {
        tinylid_set_threads(m, resolved);
        LEDE_OK
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_num_languages(m: *const TinylidModel) -> u32 {
    tinylid_num_languages(m)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_language(
    m: *const TinylidModel,
    index: u32,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let p = tinylid_language(m, index);
    if p.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let s = CStr::from_ptr(p).to_str().unwrap_or("");
    write_c_string(s, out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_predict(
    m: *const TinylidModel,
    audio: *const f32,
    n: usize,
    sample_rate: u32,
    exact: i32,
    probs_out: *mut f32,
    probs_len: usize,
) -> i32 {
    if m.is_null() || audio.is_null() || probs_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let need = tinylid_num_languages(m) as usize;
    if probs_len < need {
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    if tinylid_predict(m, audio, n, sample_rate, exact, probs_out) == 0 {
        LEDE_OK
    } else {
        LEDE_ERR_INVALID_ARG
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_predict_parallel(
    m: *const TinylidModel,
    audio: *const f32,
    n: usize,
    sample_rate: u32,
    exact: i32,
    probs_out: *mut f32,
    probs_len: usize,
) -> i32 {
    if m.is_null() || audio.is_null() || probs_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let need = tinylid_num_languages(m) as usize;
    if probs_len < need {
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    if tinylid_predict_parallel(m, audio, n, sample_rate, exact, probs_out) == 0 {
        LEDE_OK
    } else {
        LEDE_ERR_INVALID_ARG
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_detect(
    m: *const TinylidModel,
    pcm: *const f32,
    n: usize,
    candidates: *const c_char,
    lang_out: *mut c_char,
    lang_len: usize,
    p_out: *mut f32,
) -> i32 {
    tinylid_detect(m, pcm, n, candidates, lang_out, lang_len, p_out)
}

/// The samples of speech in `pcm`, and from `min_voiced` on how likely each language of the model is.
unsafe fn lid_probabilities(m: *const TinylidModel, pcm: &[f32], min_voiced: u64) -> (usize, Option<Vec<f32>>) {
    let mut speech = vec![0.0f32; pcm.len()];
    let voiced = tinylid_speech(m, pcm.as_ptr(), pcm.len(), speech.as_mut_ptr());
    // No speech detector: everything counts as speech
    let (audio, len) = if voiced < 0 { (pcm.as_ptr(), pcm.len()) } else { (speech.as_ptr(), voiced as usize) };
    if len == 0 || (len as u64) < min_voiced {
        return (len, None);
    }
    let mut probs = vec![0.0f32; tinylid_num_languages(m) as usize];
    // On one thread: 2 s of speech take 7 ms instead of 4, and a third less processor time
    let rc = tinylid_predict(m, audio, len, 16_000, 0, probs.as_mut_ptr());
    (len, (rc == 0).then_some(probs))
}

/// What a stretch of sound says about each of some languages.
#[derive(Clone, Default)]
pub(crate) struct HeardEach {
    pub voiced: usize,
    /// In the order of the languages asked for
    pub probs: Vec<f32>,
    /// The likeliest language of all
    pub any: String,
    pub any_prob: f32,
    /// How likely `current` is with nothing else to choose from: what sounds like a close language counts for it too
    pub current_prob: f32,
}

pub(crate) unsafe fn lid_hear_each(m: *const TinylidModel, pcm: &[f32], min_voiced: u64, langs: &CStr, current: &CStr) -> HeardEach {
    let (voiced, all) = lid_probabilities(m, pcm, min_voiced);
    let Some(all) = all else { return HeardEach { voiced, ..HeardEach::default() } };
    let mut probs = vec![0.0f32; langs.to_bytes().split(|&b| b == b',').count()];
    let n = tinylid_chances(m, all.as_ptr(), langs.as_ptr(), probs.as_mut_ptr(), probs.len());
    probs.truncate(n.max(0) as usize);
    let (mut any, mut any_prob) = ([0 as c_char; 32], 0.0f32);
    tinylid_pick(m, all.as_ptr(), std::ptr::null(), any.as_mut_ptr(), any.len(), &mut any_prob);
    let mut current_prob = 0.0f32;
    tinylid_chances(m, all.as_ptr(), current.as_ptr(), &mut current_prob, 1);
    HeardEach { voiced, probs, any: CStr::from_ptr(any.as_ptr()).to_string_lossy().into_owned(), any_prob, current_prob }
}

/// Everything the app asks about a stretch of sound, with one pass of the speech detector and one of the model.
/// Returns the number of speech samples. With fewer than `min_voiced` the model does not run and nothing else is set.
/// `probs_out`: how likely each of the comma-separated `candidates` is, in their order, then `current` asked about alone,
/// then the likeliest of all languages, which `any_out` names.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_hear(
    m: *const TinylidModel,
    pcm: *const f32,
    n: usize,
    min_voiced: u64,
    candidates: *const c_char,
    current: *const c_char,
    any_out: *mut c_char,
    any_len: usize,
    probs_out: *mut f32,
    probs_len: usize,
) -> i64 {
    if m.is_null() || pcm.is_null() || candidates.is_null() || current.is_null() || any_out.is_null() || any_len == 0 || probs_out.is_null() {
        return LEDE_ERR_INVALID_ARG as i64;
    }
    *any_out = 0;
    let out = std::slice::from_raw_parts_mut(probs_out, probs_len);
    out.fill(0.0);
    let heard = lid_hear_each(m, std::slice::from_raw_parts(pcm, n), min_voiced, CStr::from_ptr(candidates), CStr::from_ptr(current));
    let count = heard.probs.len();
    if count + 2 > probs_len {
        return LEDE_ERR_BUF_TOO_SMALL as i64;
    }
    out[..count].copy_from_slice(&heard.probs);
    out[count] = heard.current_prob;
    out[count + 1] = heard.any_prob;
    write_c_string(&heard.any, any_out, any_len);
    heard.voiced as i64
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_restrict(
    m: *const TinylidModel,
    probs: *const f32,
    probs_len: usize,
    langs: *const c_char,
    out: *mut f32,
    out_len: usize,
) -> i32 {
    if m.is_null() || probs.is_null() || out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let need = tinylid_num_languages(m) as usize;
    if probs_len < need || out_len < need {
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    if tinylid_restrict(m, probs, langs, out) == 0 {
        LEDE_OK
    } else {
        LEDE_ERR_INVALID_ARG
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_speech(
    m: *const TinylidModel,
    audio: *const f32,
    n: usize,
    out: *mut f32,
    out_len: usize,
) -> i64 {
    if m.is_null() || audio.is_null() || out.is_null() {
        return LEDE_ERR_INVALID_ARG as i64;
    }
    if out_len < n {
        return LEDE_ERR_BUF_TOO_SMALL as i64;
    }
    tinylid_speech(m, audio, n, out)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_log_mel(
    m: *const TinylidModel,
    audio: *const f32,
    n: usize,
    sample_rate: u32,
    out: *mut f32,
    out_len: usize,
) -> i32 {
    const LOG_MEL_LEN: usize = 80 * 3000;
    if m.is_null() || audio.is_null() || out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    if tinylid_n_mels(m) != 80 {
        return LEDE_ERR_UNSUPPORTED;
    }
    if out_len < LOG_MEL_LEN {
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    if tinylid_log_mel(m, audio, n, sample_rate, out) == 0 {
        LEDE_OK
    } else {
        LEDE_ERR_INVALID_ARG
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_lid_free(m: *mut TinylidModel) {
    if let_go(&LID_HELD) {
        tinylid_free(m);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_tlid(n_mels: usize) -> Vec<u8> {
        const N_BINS: usize = 201;
        let mut b = Vec::new();
        let push_u32 = |buf: &mut Vec<u8>, v: u32| buf.extend_from_slice(&v.to_le_bytes());
        let push_f32_mat = |buf: &mut Vec<u8>, rows: usize, cols: usize| {
            buf.push(0u8);
            push_u32(buf, rows as u32);
            push_u32(buf, cols as u32);
            buf.resize(buf.len() + rows * cols * 4, 0u8);
        };
        let push_linear = |buf: &mut Vec<u8>, rows: usize, cols: usize| {
            push_f32_mat(buf, rows, cols);
            push_f32_mat(buf, rows, 1);
        };
        let d = 2usize;
        b.extend_from_slice(b"TLID");
        push_u32(&mut b, 1);
        push_u32(&mut b, n_mels as u32);
        push_u32(&mut b, d as u32);
        push_u32(&mut b, 1);
        push_u32(&mut b, 0);
        push_u32(&mut b, 1);
        b.push(2u8);
        b.extend_from_slice(b"en");
        b.resize(b.len() + n_mels * N_BINS * 4, 0u8);
        push_linear(&mut b, d, n_mels * 3);
        push_linear(&mut b, d, d * 3);
        push_f32_mat(&mut b, d, 1);
        push_f32_mat(&mut b, d, 1);
        push_f32_mat(&mut b, 1, d);
        push_f32_mat(&mut b, 1, 1);
        push_f32_mat(&mut b, d, 1);
        push_f32_mat(&mut b, d, 1);
        push_linear(&mut b, 1, d);
        b
    }

    #[test]
    fn asr_issue_118_rejects_128_mel_tlid_and_accepts_80_mel() {
        let m128_bytes = synthetic_tlid(128);
        let m128 = unsafe { lede_lid_load(m128_bytes.as_ptr(), m128_bytes.len()) };
        assert!(!m128.is_null());
        assert_eq!(unsafe { tinylid_n_mels(m128) }, 128);

        let pcm = [0.0f32; 160];
        let mut out = vec![7.0f32; 80 * 3000];
        let rc = unsafe {
            lede_lid_log_mel(m128, pcm.as_ptr(), pcm.len(), 16_000, out.as_mut_ptr(), out.len())
        };
        assert_eq!(rc, LEDE_ERR_UNSUPPORTED);
        assert!(out.iter().all(|&v| v == 7.0), "128-mel rejection must not write to out");
        unsafe { lede_lid_free(m128) };

        let m80_bytes = synthetic_tlid(80);
        let m80 = unsafe { lede_lid_load(m80_bytes.as_ptr(), m80_bytes.len()) };
        assert!(!m80.is_null());
        assert_eq!(unsafe { tinylid_n_mels(m80) }, 80);
        let rc_ok = unsafe {
            lede_lid_log_mel(m80, pcm.as_ptr(), pcm.len(), 16_000, out.as_mut_ptr(), out.len())
        };
        assert_eq!(rc_ok, LEDE_OK);
        unsafe { lede_lid_free(m80) };
    }

    #[test]
    fn asr_active_session_guard_blocks_mutations_and_releases_on_free() {
        let models = Box::into_raw(Box::new(LedeAsrModels {
            raw: core::ptr::null_mut(),
            active: AtomicUsize::new(1),
        }));
        let mut err = [0 as c_char; 128];

        // While active > 0, set_para_file(NULL), set_para, use_gcd_pool must fail with LEDE_ERR_DEVICE_UNAVAIL.
        let rc_para_file = unsafe {
            lede_asr_set_para_file(models, core::ptr::null(), err.as_mut_ptr(), err.len())
        };
        assert_eq!(rc_para_file, LEDE_ERR_DEVICE_UNAVAIL);
        let err_msg = unsafe { CStr::from_ptr(err.as_ptr()) }.to_str().unwrap_or("");
        assert!(err_msg.contains("busy"), "expected busy error, got {err_msg:?}");

        let rc_para = unsafe {
            lede_asr_set_para(models, core::ptr::null(), 0, err.as_mut_ptr(), err.len())
        };
        assert_eq!(rc_para, LEDE_ERR_DEVICE_UNAVAIL);

        let rc_gcd = unsafe { lede_asr_use_gcd_pool(models, 4) };
        assert_eq!(rc_gcd, LEDE_ERR_DEVICE_UNAVAIL);

        // Void set_threads must also be a safe no-op while active > 0.
        unsafe { lede_asr_set_threads(models, 4) };

        // Freeing a session tied to `models` must decrement `active` to 0.
        let sess = Box::into_raw(Box::new(LedeAsrSession {
            inner: core::ptr::null_mut(),
            models,
            last_json: String::new(),
        }));
        unsafe { lede_asr_session_free(sess) };
        assert_eq!(unsafe { &*models }.active.load(Ordering::Acquire), 0);

        // Once active == 0, the active guard no longer returns LEDE_ERR_DEVICE_UNAVAIL.
        let rc_after = unsafe {
            lede_asr_set_para_file(models, core::ptr::null(), err.as_mut_ptr(), err.len())
        };
        assert_ne!(rc_after, LEDE_ERR_DEVICE_UNAVAIL);

        let rc_gcd_after = unsafe { lede_asr_use_gcd_pool(models, 4) };
        assert_ne!(rc_gcd_after, LEDE_ERR_DEVICE_UNAVAIL);

        unsafe { lede_asr_free(models) };
    }

    #[test]
    fn asr_vad_prob_json_skips_last_json_copy_when_fit_and_caches_on_overflow() {
        let payload = r#"[{"type":"partial","open":[{"text":"hi","start":0.00,"end":0.20}],"tail":[]},{"type":"vad","vad_prob":0.912}]"#;
        let mut cache = String::new();
        let mut out = [0 as c_char; 256];
        let mut needed: usize = 0;

        // Direct fit: output goes straight into `out` and `cache` is never allocated/copied.
        let rc = unsafe {
            write_or_cache_json(payload, &mut cache, out.as_mut_ptr(), out.len(), &mut needed)
        };
        assert_eq!(rc, payload.len() as i32);
        assert_eq!(needed, payload.len() + 1);
        assert!(cache.is_empty() && cache.capacity() == 0, "must skip copying into last_json when output fits");
        let got = unsafe { CStr::from_ptr(out.as_ptr()) }.to_str().unwrap();
        assert_eq!(got, payload);
        assert!(got.contains("\"vad_prob\":0.912"));

        // Overflow: caches losslessly into `cache` and reports `needed`.
        let mut tiny = [0 as c_char; 12];
        let rc_small = unsafe {
            write_or_cache_json(payload, &mut cache, tiny.as_mut_ptr(), tiny.len(), &mut needed)
        };
        assert_eq!(rc_small, LEDE_ERR_BUF_TOO_SMALL);
        assert_eq!(needed, payload.len() + 1);
        assert_eq!(cache, payload);

        // Next direct fit clears stale cache.
        let rc_next = unsafe {
            write_or_cache_json("[]", &mut cache, out.as_mut_ptr(), out.len(), &mut needed)
        };
        assert_eq!(rc_next, 2);
        assert!(cache.is_empty());
    }

    #[test]
    fn automatic_threads_are_at_least_one_and_at_most_four() {
        assert!((1..=4).contains(&auto_threads()));
        assert!(auto_threads() <= detect_perf_cores());
    }

    /// With the real models, like the test below.
    #[test]
    fn a_second_of_speech_reads_best_in_its_language() {
        let (Ok(dir), Ok(clip)) = (std::env::var("TINYASR_TEST_MODELS"), std::env::var("TINYASR_TEST_CLIP")) else { return };
        let c = |name: &str| std::ffi::CString::new(format!("{dir}/{name}")).unwrap();
        let wav = std::fs::read(clip).unwrap();
        let pcm: Vec<f32> = wav[44..44 + 2 * 24_000].chunks_exact(2).map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0).collect();
        let mut err = [0 as c_char; 256];
        unsafe {
            let m = lede_asr_load_file(c("en-ru-uk.tzf").as_ptr(), c("silero_vad.onnx").as_ptr(), err.as_mut_ptr(), 256);
            let read = |lang: &std::ffi::CStr, n: usize| lede_asr_likelihood(m, lang.as_ptr(), pcm.as_ptr(), n);
            let en = read(c"en", pcm.len());
            assert!(en <= 0.0 && en > read(c"ru", pcm.len()) && en > read(c"uk", pcm.len()), "{en}");
            assert_eq!(read(c"de", pcm.len()), f32::NEG_INFINITY);
            assert_eq!(read(c"en", 100), f32::NEG_INFINITY);
            assert_eq!((*m).active.load(Ordering::Acquire), 0);
            lede_asr_free(m);
        }
    }

    /// With the real models: `TINYASR_TEST_MODELS=<folder> TINYASR_TEST_CLIP=<16 kHz mono 16-bit wav in English>`.
    /// One answer must be what the separate questions gave.
    #[test]
    fn one_question_answers_like_the_separate_ones() {
        let (Ok(dir), Ok(clip)) = (std::env::var("TINYASR_TEST_MODELS"), std::env::var("TINYASR_TEST_CLIP")) else { return };
        let model = std::fs::read(format!("{dir}/tinylid.bin")).unwrap();
        let vad = std::fs::read(format!("{dir}/silero_vad.onnx")).unwrap();
        let wav = std::fs::read(clip).unwrap();
        let pcm: Vec<f32> = wav[44..44 + 2 * 48_000].chunks_exact(2).map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0).collect();
        unsafe {
            let m = lede_lid_load(model.as_ptr(), model.len());
            assert_eq!(lede_lid_set_vad(m, vad.as_ptr(), vad.len()), LEDE_OK);
            let detect = |list: &std::ffi::CStr| {
                let (mut lang, mut p) = ([0 as c_char; 32], 0.0f32);
                let found = lede_lid_detect(m, pcm.as_ptr(), pcm.len(), list.as_ptr(), lang.as_mut_ptr(), 32, &mut p);
                assert_eq!(found, 1);
                (CStr::from_ptr(lang.as_ptr()).to_str().unwrap().to_owned(), p)
            };
            let hear = |min: u64, list: &std::ffi::CStr| {
                let (mut p, mut any) = ([9.0f32; 5], [0 as c_char; 32]);
                let voiced = lede_lid_hear(m, pcm.as_ptr(), pcm.len(), min, list.as_ptr(), c"ru".as_ptr(), any.as_mut_ptr(), 32, p.as_mut_ptr(), 5);
                (voiced, CStr::from_ptr(any.as_ptr()).to_str().unwrap().to_owned(), p)
            };
            let (voiced, any, p) = hear(16_000, c"es,en");
            assert!(voiced > 16_000 && voiced <= pcm.len() as i64);
            assert_eq!(("en".to_owned(), p[1]), detect(c"es,en"));
            assert!(p[0] < p[1] && p[4] == 0.0);
            assert_eq!(p[2], detect(c"ru").1);
            assert_eq!((any, p[3]), detect(c""));
            // Russian and Ukrainian share what little there is, they do not both get all of it
            let (.., p) = hear(16_000, c"ru,uk");
            assert!(p[0] < p[2] && p[1] < p[2] && p[0] != p[1], "{p:?}");
            let (few, any, p) = hear(1 << 40, c"es,en");
            assert_eq!((few, any.as_str(), p), (voiced, "", [0.0; 5]));
            lede_lid_free(m);
        }
    }
}
