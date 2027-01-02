//! Poll-only cross-platform OS shim (`lede_shim_*`).
//! ZERO foreign-thread callbacks into Blood: all WebView IPC, tray commands, key events,
//! audio samples, and download progress are drained by Blood on its own thread.

use core::ffi::{c_char, c_void};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicPtr, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::audio::{AudioCapture, LedeAudioLevels};
use crate::download::{DownloadManager, LedeDownloadStatus, sha256_file_hex};
use crate::http_bridge::HttpBridge;
use crate::platform::{self, PlatformHandle};
use crate::rewrite::RewriteWorker;
use crate::{
    LEDE_AUDIO_STATE_STOPPED, LEDE_ERR_BUF_TOO_SMALL, LEDE_ERR_DEVICE_UNAVAIL,
    LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_INJECT_LATER, LEDE_OK, cstr_to_str, write_c_string,
    write_c_string_with_needed,
};

static MONO_EPOCH: OnceLock<Instant> = OnceLock::new();
static ACTIVE_APP_GEN: AtomicU64 = AtomicU64::new(1);

fn monotonic_elapsed_sec() -> f64 {
    MONO_EPOCH.get_or_init(Instant::now).elapsed().as_secs_f64()
}

pub fn monotonic_elapsed_ms() -> u64 {
    MONO_EPOCH.get_or_init(Instant::now).elapsed().as_millis() as u64
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct LedeKeyEvent {
    pub kind: u8,
    pub is_repeat: u8,
    pub raw_keycode: u16,
    pub modifiers: u32,
    pub timestamp_ms: u64,
}

/// Heap-allocated shared queue bundle passed to Obj-C/OS threads via `Arc::into_raw`.
/// Callbacks touch ONLY `ShimQueues` (never `*const LedeShimCtx`), eliminating aliasing UB
/// with `&mut LedeShimCtx` on the main thread and preventing shutdown UAF.
pub struct ShimQueues {
    pub ipc_inbox: Arc<Mutex<VecDeque<String>>>,
    /// Command and the moment it came: the main thread may be busy opening the microphone meanwhile.
    pub tray_cmds: Mutex<VecDeque<(u32, u64)>>,
    pub key_events: Mutex<VecDeque<LedeKeyEvent>>,
}

const LEDE_KEY_DOWN: u8 = 1;
const LEDE_KEY_FLAGS: u8 = 3;

/// The modifiers of the last `LEDE_KEY_FLAGS` event that the app has read
static READ_MODIFIERS: AtomicU32 = AtomicU32::new(0);

impl ShimQueues {
    /// A key, or the shortcut of the desktop, went down and the app has not read it yet.
    pub fn press_waits(&self) -> bool {
        let commanded = self.tray_cmds.lock().is_ok_and(|q| {
            q.iter().any(|&(cmd, _)| matches!(cmd, crate::LEDE_TRAY_CMD_DICTATE_DOWN | crate::LEDE_TRAY_CMD_TOGGLE_DICTATION))
        });
        commanded
            || self.key_events.lock().is_ok_and(|q| {
                let mut before = READ_MODIFIERS.load(Ordering::Relaxed);
                q.iter().any(|ev| match ev.kind {
                    LEDE_KEY_DOWN => ev.is_repeat == 0,
                    LEDE_KEY_FLAGS => ev.modifiers & !std::mem::replace(&mut before, ev.modifiers) != 0,
                    _ => false,
                })
            })
    }
}

pub struct LedeShimCtx {
    pub app_id: String,
    pub ui_dir: PathBuf,
    pub queues: Arc<ShimQueues>,
    queues_raw: *const ShimQueues,
    pub audio: AudioCapture,
    pub downloads: DownloadManager,
    pub rewrite: RewriteWorker,
    pub http_bridge: Option<HttpBridge>,
    pub platform: PlatformHandle,
    active_app_cache_gen: u64,
    active_app_cache_json: String,
    app_nap_active: bool,
}

impl LedeShimCtx {
    fn has_any_pending(&self) -> bool {
        self.queues
            .ipc_inbox
            .lock()
            .map(|q| !q.is_empty())
            .unwrap_or(false)
            || self
                .queues
                .tray_cmds
                .lock()
                .map(|q| !q.is_empty())
                .unwrap_or(false)
            || self
                .queues
                .key_events
                .lock()
                .map(|q| !q.is_empty())
                .unwrap_or(false)
    }
}

/* ---- Internal hooks invoked by objc/macos_ui.m or OS threads (NEVER call into Blood) ---- */

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_internal_push_ipc(
    queues_ptr: *mut c_void,
    utf8: *const c_char,
    len: usize,
) {
    if queues_ptr.is_null() || utf8.is_null() {
        return;
    }
    let queues = &*(queues_ptr as *const ShimQueues);
    let slice = core::slice::from_raw_parts(utf8 as *const u8, len);
    if let Ok(s) = core::str::from_utf8(slice)
        && let Ok(mut q) = queues.ipc_inbox.lock()
    {
        if q.len() < 4096 {
            q.push_back(s.to_owned());
        }
    }
    // The page's message is no event for the window system: without this it waits for the next key or mouse movement
    platform::wake_main_loop();
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_internal_push_tray_cmd(queues_ptr: *mut c_void, cmd_id: u32) {
    if queues_ptr.is_null() {
        return;
    }
    let queues = &*(queues_ptr as *const ShimQueues);
    if let Ok(mut q) = queues.tray_cmds.lock()
        && q.len() < 256
    {
        q.push_back((cmd_id, monotonic_elapsed_ms()));
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_internal_push_key_event(
    queues_ptr: *mut c_void,
    kind: u8,
    is_repeat: u8,
    raw_keycode: u16,
    modifiers: u32,
    timestamp_ms: u64,
) {
    if queues_ptr.is_null() {
        return;
    }
    let queues = &*(queues_ptr as *const ShimQueues);
    if let Ok(mut q) = queues.key_events.lock()
        && q.len() < 2048
    {
        q.push_back(LedeKeyEvent {
            kind,
            is_repeat,
            raw_keycode,
            modifiers,
            timestamp_ms,
        });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_now_ms() -> u64 {
    monotonic_elapsed_ms()
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_bump_active_app_gen() {
    ACTIVE_APP_GEN.fetch_add(1, Ordering::Release);
}

/* ---- Public C99 ABI (`lede_shim_*`) ---- */

#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_ping() -> i32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_platform_id() -> i32 {
    platform::platform_id()
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_monotonic_sec() -> f64 {
    monotonic_elapsed_sec()
}

/// A program that ends before it has read everything, for example a clipboard tool, must not end the app: the write
/// fails instead. Rust does this for its own programs, but here `main` belongs to Blood.
#[cfg(unix)]
pub(crate) fn ignore_sigpipe() {
    unsafe extern "C" {
        fn signal(signum: i32, handler: usize) -> usize;
    }
    const SIGPIPE: i32 = 13;
    const SIG_IGN: usize = 1;
    unsafe { signal(SIGPIPE, SIG_IGN) };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_init(
    app_id: *const c_char,
    ui_dir: *const c_char,
) -> *mut LedeShimCtx {
    let app_id_s = cstr_to_str(app_id)
        .filter(|s| !s.is_empty())
        .unwrap_or("app.bloodhush.desktop")
        .to_owned();
    let ui_dir_s = cstr_to_str(ui_dir).unwrap_or("").to_owned();
    #[cfg(unix)]
    ignore_sigpipe();

    let queues = Arc::new(ShimQueues {
        ipc_inbox: Arc::new(Mutex::new(VecDeque::new())),
        tray_cmds: Mutex::new(VecDeque::new()),
        key_events: Mutex::new(VecDeque::new()),
    });
    let queues_raw = Arc::into_raw(Arc::clone(&queues));
    let platform = platform::init_platform(queues_raw as *mut c_void, &ui_dir_s);

    let boxed = Box::new(LedeShimCtx {
        app_id: app_id_s,
        ui_dir: PathBuf::from(&ui_dir_s),
        queues,
        queues_raw,
        audio: AudioCapture::new(),
        downloads: DownloadManager::new(),
        rewrite: RewriteWorker::new(),
        http_bridge: None,
        platform,
        active_app_cache_gen: 0,
        active_app_cache_json: String::new(),
        app_nap_active: false,
    });
    Box::into_raw(boxed)
}

/// Starts the slow first-use queries (permissions, audio devices, window titles) on worker threads.
/// Called by `--ui-server` and the desktop app right after `lede_shim_init`; never by `--doctor`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_prewarm(ctx: *mut LedeShimCtx) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::prewarm();
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_shutdown(ctx: *mut LedeShimCtx) {
    if ctx.is_null() {
        return;
    }
    let mut b = Box::from_raw(ctx);
    // Stage 1: stop audio capture
    b.audio.stop();
    // Stage 2: cancel in-flight downloads and async rewrites
    b.downloads.cancel_all();
    b.rewrite.cancel_all();
    // Stage 3: stop HTTP/SSE bridge and clean owned temp uploads
    if let Some(bridge) = b.http_bridge.take() {
        bridge.stop();
    }
    // Stage 4: stop global hotkey capture
    let _ = platform::hotkey_stop(&mut b.platform);
    // Stage 5: release App Nap & tear down platform (earcon_shutdown, paste_shutdown, WebView/NSWorkspace)
    if b.app_nap_active {
        platform::set_app_nap_active(false);
        b.app_nap_active = false;
    }
    platform::shutdown_platform(&mut b.platform);
    // Stage 6: drop raw Arc<ShimQueues> AFTER all OS callbacks & threads have joined
    if !b.queues_raw.is_null() {
        drop(Arc::from_raw(b.queues_raw));
        b.queues_raw = core::ptr::null();
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_pump_events(ctx: *mut LedeShimCtx, timeout_ms: u32) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let pending = c.has_any_pending();
    let work_active = c.audio.capture_state() != LEDE_AUDIO_STATE_STOPPED
        || (timeout_ms > 0 && timeout_ms < 500);
    if work_active != c.app_nap_active {
        platform::set_app_nap_active(work_active);
        c.app_nap_active = work_active;
    }
    let effective_timeout = if pending { 0 } else { timeout_ms };
    platform::pump_events(&mut c.platform, effective_timeout)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_app_data_dir(
    ctx: *mut LedeShimCtx,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let app_id = ctx
        .as_ref()
        .map(|c| c.app_id.as_str())
        .unwrap_or("app.bloodhush.desktop");
    let dir = platform::app_data_dir(app_id);
    write_c_string(&dir.to_string_lossy(), out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_app_cache_dir(
    ctx: *mut LedeShimCtx,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let dir = platform::app_cache_dir(&c.app_id);
    write_c_string(&dir.to_string_lossy(), out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_perm_status(_ctx: *mut LedeShimCtx, perm_kind: i32) -> i32 {
    let answer = platform::perm_status(perm_kind);
    #[cfg(target_os = "macos")]
    if perm_kind == crate::LEDE_PERM_MIC {
        return crate::audio::mic_permission(answer);
    }
    answer
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_perm_request(ctx: *mut LedeShimCtx, perm_kind: i32) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::perm_request(perm_kind)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_perm_open_settings(
    ctx: *mut LedeShimCtx,
    perm_kind: i32,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::perm_open_settings(perm_kind)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_webview_open_studio(
    ctx: *mut LedeShimCtx,
    width: i32,
    height: i32,
    title_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let title = cstr_to_str(title_utf8).unwrap_or("Bloodhush");
    platform::webview_open_studio(&mut c.platform, width, height, title)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_webview_show_studio(
    ctx: *mut LedeShimCtx,
    visible: i32,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::webview_show_studio(&mut c.platform, visible != 0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_webview_open_hud(
    ctx: *mut LedeShimCtx,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::webview_open_hud(&mut c.platform, x, y, width, height)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_webview_set_hud(
    ctx: *mut LedeShimCtx,
    visible: i32,
    click_through: i32,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::webview_set_hud(
        &mut c.platform,
        visible != 0,
        click_through != 0,
        x,
        y,
        width,
        height,
    )
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_hud_set_anchor(
    ctx: *mut LedeShimCtx,
    anchor_mode: i32,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if !(0..=3).contains(&anchor_mode) {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::hud_set_anchor(&mut c.platform, anchor_mode)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_window_action(
    ctx: *mut LedeShimCtx,
    action: i32,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if !(0..=3).contains(&action) {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::window_action(&mut c.platform, action)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_webview_send(
    ctx: *mut LedeShimCtx,
    target: i32,
    json_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let Some(json) = cstr_to_str(json_utf8) else {
        return LEDE_ERR_INVALID_ARG;
    };
    if let Some(bridge) = &c.http_bridge {
        bridge.broadcast_json(json);
    }
    platform::webview_send(&mut c.platform, target, json)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_ipc_poll(
    ctx: *mut LedeShimCtx,
    out: *mut c_char,
    out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let Ok(mut q) = c.queues.ipc_inbox.lock() else {
        return 0;
    };
    let Some(front) = q.front() else {
        if !needed_out.is_null() {
            *needed_out = 0;
        }
        return 0;
    };
    let rc = write_c_string_with_needed(front, out, out_len, needed_out);
    if rc >= 0 {
        q.pop_front();
    }
    rc
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_http_start(
    ctx: *mut LedeShimCtx,
    port_hint: u16,
    actual_port_out: *mut u16,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if let Some(existing) = &c.http_bridge {
        if !actual_port_out.is_null() {
            *actual_port_out = existing.port();
        }
        return LEDE_OK;
    }
    let uploads_dir = platform::app_cache_dir(&c.app_id).join("uploads");
    match HttpBridge::start_with_uploads_dir(
        c.ui_dir.clone(),
        port_hint,
        c.queues.ipc_inbox.clone(),
        Duration::from_secs(30),
        uploads_dir,
    ) {
        Ok(b) => {
            if !actual_port_out.is_null() {
                *actual_port_out = b.port();
            }
            c.http_bridge = Some(b);
            LEDE_OK
        }
        Err(_) => LEDE_ERR_IO,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_http_stop(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if let Some(b) = c.http_bridge.take() {
        b.stop();
    }
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_http_respond(
    ctx: *mut LedeShimCtx,
    req_id_json_or_null: *const c_char,
    json_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let Some(json) = cstr_to_str(json_utf8) else {
        return LEDE_ERR_INVALID_ARG;
    };
    let req_id = cstr_to_str(req_id_json_or_null);
    if let Some(bridge) = &c.http_bridge {
        bridge.respond_json(req_id, json);
    }
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_http_broadcast_event(
    ctx: *mut LedeShimCtx,
    json_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let Some(json) = cstr_to_str(json_utf8) else {
        return LEDE_ERR_INVALID_ARG;
    };
    if let Some(bridge) = &c.http_bridge {
        bridge.broadcast_sse(json);
    }
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_cleanup_upload(
    ctx: *mut LedeShimCtx,
    path_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let Some(path) = cstr_to_str(path_utf8) else {
        return LEDE_ERR_INVALID_ARG;
    };
    if path.is_empty() {
        return LEDE_ERR_INVALID_ARG;
    }
    let Some(bridge) = &c.http_bridge else {
        return LEDE_ERR_INVALID_ARG;
    };
    if bridge.cleanup_upload(path) {
        LEDE_OK
    } else {
        LEDE_ERR_INVALID_ARG
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_tray_init(
    ctx: *mut LedeShimCtx,
    tooltip_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let tip = cstr_to_str(tooltip_utf8).unwrap_or("Bloodhush");
    platform::tray_init(&mut c.platform, tip)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_tray_set_state(
    ctx: *mut LedeShimCtx,
    tray_state: i32,
    tooltip_utf8: *const c_char,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let tip = cstr_to_str(tooltip_utf8).unwrap_or("Bloodhush");
    platform::tray_set_state(&mut c.platform, tray_state, tip)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_tray_poll_command(
    ctx: *mut LedeShimCtx,
    cmd_id_out: *mut u32,
    at_ms_out: *mut u64,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if cmd_id_out.is_null() || at_ms_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let Ok(mut q) = c.queues.tray_cmds.lock() else {
        return 0;
    };
    if let Some((cmd, at_ms)) = q.pop_front() {
        *cmd_id_out = cmd;
        *at_ms_out = at_ms;
        1
    } else {
        0
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_audio_list_devices_json(
    _ctx: *mut LedeShimCtx,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let json = AudioCapture::list_devices_json();
    write_c_string(&json, out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_audio_start_mic(
    ctx: *mut LedeShimCtx,
    device_id_or_null: *const c_char,
    mic_policy: i32,
    resolved_id_out: *mut c_char,
    resolved_len: usize,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let dev = cstr_to_str(device_id_or_null);
    match c.audio.start_with_policy(dev, mic_policy) {
        Ok(resolved) => {
            if !resolved_id_out.is_null() && resolved_len > 0 {
                let _ = write_c_string(&resolved, resolved_id_out, resolved_len);
            }
            LEDE_OK
        }
        Err(_) => LEDE_ERR_DEVICE_UNAVAIL,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_audio_stop_mic(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    c.audio.stop();
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_audio_capture_state(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    c.audio.capture_state()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_audio_read_mic(
    ctx: *mut LedeShimCtx,
    pcm_out: *mut f32,
    max_samples: usize,
) -> usize {
    let Some(c) = ctx.as_ref() else {
        return 0;
    };
    if pcm_out.is_null() || max_samples == 0 {
        return 0;
    }
    let slice = core::slice::from_raw_parts_mut(pcm_out, max_samples);
    c.audio.ring.pop_slice(slice)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_audio_get_levels(
    ctx: *mut LedeShimCtx,
    out: *mut LedeAudioLevels,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    *out = c.audio.levels.load();
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_play_earcon(
    ctx: *mut LedeShimCtx,
    earcon_id: i32,
    volume: f32,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    AudioCapture::play_earcon(earcon_id, volume)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_hotkey_start(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::hotkey_start(&mut c.platform)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_hotkey_stop(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::hotkey_stop(&mut c.platform)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_hotkey_hold_back(ctx: *mut LedeShimCtx, chords: *const u32, n: usize) -> i32 {
    if ctx.is_null() || (chords.is_null() && n > 0) {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::hold_back_chords(&mut (*ctx).platform, if n == 0 { &[] } else { std::slice::from_raw_parts(chords, n) }) as i32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_keys_keep(ctx: *mut LedeShimCtx, chords: *const u32, n: usize) -> i32 {
    if ctx.is_null() || (chords.is_null() && n > 0) {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::keep_while_speaking(&mut (*ctx).platform, if n == 0 { &[] } else { std::slice::from_raw_parts(chords, n) });
    LEDE_OK
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_key_poll(
    ctx: *mut LedeShimCtx,
    out: *mut LedeKeyEvent,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let Ok(mut q) = c.queues.key_events.lock() else {
        return 0;
    };
    if let Some(ev) = q.pop_front() {
        if ev.kind == LEDE_KEY_FLAGS {
            READ_MODIFIERS.store(ev.modifiers, Ordering::Relaxed);
        }
        *out = ev;
        1
    } else {
        0
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_key_mode(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::key_mode(&mut c.platform)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_key_setup(ctx: *mut LedeShimCtx) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::key_setup(&mut c.platform)
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_key_remove() -> i32 {
    platform::key_remove()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_key_label(ctx: *mut LedeShimCtx, out: *mut c_char, out_len: usize) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    write_c_string(&platform::key_label(&mut c.platform), out, out_len)
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_control_send(cmd_id: u32) -> i32 {
    platform::control_send(cmd_id)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_tell(utf8_text: *const c_char) -> i32 {
    match cstr_to_str(utf8_text) {
        Some(text) if !text.is_empty() => platform::tell(text),
        _ => LEDE_ERR_INVALID_ARG,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_inject_text(
    ctx: *mut LedeShimCtx,
    utf8_text: *const c_char,
    restore_delay_ms: u32,
    flags: u32,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let Some(text) = cstr_to_str(utf8_text) else {
        return LEDE_ERR_INVALID_ARG;
    };
    // On the Mac Cmd+V does not mind which keys are held, and it is pressed at once
    if cfg!(not(target_os = "macos")) && (*ctx).queues.press_waits() {
        return LEDE_INJECT_LATER;
    }
    PASTING.store((*ctx).queues_raw.cast_mut(), Ordering::Release);
    let rc = platform::inject_text(text, restore_delay_ms, flags);
    PASTING.store(std::ptr::null_mut(), Ordering::Release);
    rc
}

/// The app that is pasting right now. It lives longer than the call: only its own main thread ends it.
static PASTING: AtomicPtr<ShimQueues> = AtomicPtr::new(std::ptr::null_mut());

/// For the paste of each platform, while it waits for the keys to be let go and right before it presses Ctrl+V: has a key
/// gone down meanwhile? Then the person already speaks the next text. Put the clipboard back and return `LEDE_INJECT_LATER`.
#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_press_waits() -> bool {
    let queues = PASTING.load(Ordering::Acquire);
    !queues.is_null() && unsafe { (*queues).press_waits() }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_clipboard_set(
    ctx: *mut LedeShimCtx,
    utf8_text: *const c_char,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let Some(text) = cstr_to_str(utf8_text) else {
        return LEDE_ERR_INVALID_ARG;
    };
    platform::clipboard_set(text)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_active_app_json(
    ctx: *mut LedeShimCtx,
    force_refresh: i32,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    let Some(c) = ctx.as_mut() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if out.is_null() || out_len == 0 {
        return LEDE_ERR_INVALID_ARG;
    }
    let cur_gen = ACTIVE_APP_GEN.load(Ordering::Acquire);
    if force_refresh == 0
        && platform::has_active_app_observer()
        && !c.active_app_cache_json.is_empty()
        && c.active_app_cache_gen == cur_gen
    {
        return write_c_string(&c.active_app_cache_json, out, out_len);
    }
    let mut scratch = [0 as c_char; 4096];
    let rc = platform::active_app_json(scratch.as_mut_ptr(), scratch.len());
    if rc >= 0 {
        if let Some(fresh) = cstr_to_str(scratch.as_ptr()) {
            c.active_app_cache_json.clear();
            c.active_app_cache_json.push_str(fresh);
            c.active_app_cache_gen = cur_gen;
            return write_c_string(&c.active_app_cache_json, out, out_len);
        }
    } else if rc == LEDE_ERR_BUF_TOO_SMALL {
        return platform::active_app_json(out, out_len);
    }
    rc
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_dialog_open_files(
    ctx: *mut LedeShimCtx,
    filter_ext: *const c_char,
    allow_multiple: i32,
    out: *mut c_char,
    out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let ext = cstr_to_str(filter_ext).unwrap_or("");
    platform::dialog_open_files(ext, allow_multiple != 0, out, out_len, needed_out)
}

/// Sanitizes a suggested save-dialog filename before passing it to native pickers (`NSSavePanel`,
/// `zenity`, `kdialog`): strips path separators (`/`, `\`), control characters, and leading
/// dashes/dots/whitespace so it can never be parsed as a CLI option or directory traversal.
pub fn sanitize_save_default_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|&ch| !r#"/\<>:"|?*"#.contains(ch) && !ch.is_control())
        .collect();
    let trimmed = cleaned
        .trim_start_matches(|ch: char| ch == '-' || ch == '.' || ch.is_whitespace())
        .trim_end_matches(|ch: char| ch.is_whitespace());
    if trimmed.is_empty() {
        "transcript.txt".to_owned()
    } else {
        trimmed.chars().take(200).collect()
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_dialog_save_file(
    ctx: *mut LedeShimCtx,
    default_name: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let raw = cstr_to_str(default_name).unwrap_or("transcript.txt");
    let safe = sanitize_save_default_name(raw);
    platform::dialog_save_file(&safe, out, out_len)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_download_start(
    ctx: *mut LedeShimCtx,
    url: *const c_char,
    dest_path: *const c_char,
    expected_sha256_or_null: *const c_char,
    job_id_out: *mut u64,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    let (Some(u), Some(d)) = (cstr_to_str(url), cstr_to_str(dest_path)) else {
        return LEDE_ERR_INVALID_ARG;
    };
    if job_id_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let sha = cstr_to_str(expected_sha256_or_null)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    match c.downloads.start(u.to_owned(), PathBuf::from(d), sha) {
        Ok(id) => {
            *job_id_out = id;
            LEDE_OK
        }
        Err(code) => code,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_download_poll(
    ctx: *mut LedeShimCtx,
    job_id: u64,
    status_out: *mut LedeDownloadStatus,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if status_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    match c.downloads.poll(job_id) {
        Some(st) => {
            *status_out = st;
            LEDE_OK
        }
        None => LEDE_ERR_INVALID_ARG,
    }
}

/// Every server that was asked for this file, separated by commas.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_download_servers(ctx: *mut LedeShimCtx, job_id: u64, out: *mut c_char, out_len: usize) -> i32 {
    match ctx.as_ref().and_then(|c| c.downloads.servers(job_id)) {
        Some(servers) => write_c_string(&servers, out, out_len),
        None => LEDE_ERR_INVALID_ARG,
    }
}

/// The clock that the key events carry.
#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_now_ms() -> u64 {
    monotonic_elapsed_ms()
}

/// Memory of this process now, and the time all cores have worked for it. 0 where the system does not say.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_measure(memory_bytes_out: *mut u64, processor_us_out: *mut u64) -> i32 {
    if memory_bytes_out.is_null() || processor_us_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    *memory_bytes_out = crate::measure::memory_bytes();
    *processor_us_out = crate::measure::processor_time_us();
    LEDE_OK
}

/// The name of the processor; empty when the system does not say.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_processor_name(out: *mut c_char, out_len: usize) -> i32 {
    write_c_string(&crate::measure::processor_name(), out, out_len)
}

/// The size of this app on the disk.
#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_app_bytes() -> u64 {
    crate::measure::app_bytes()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_download_cancel(ctx: *mut LedeShimCtx, job_id: u64) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if c.downloads.cancel(job_id) {
        LEDE_OK
    } else {
        LEDE_ERR_INVALID_ARG
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_sha256_file(
    path: *const c_char,
    hex_out: *mut c_char,
    hex_out_len: usize,
) -> i32 {
    let Some(p) = cstr_to_str(path) else {
        return LEDE_ERR_INVALID_ARG;
    };
    match sha256_file_hex(std::path::Path::new(p)) {
        Ok(hex) => write_c_string(&hex, hex_out, hex_out_len),
        Err(code) => code,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_rewrite_text(
    endpoint: *const c_char,
    model: *const c_char,
    system_prompt: *const c_char,
    text: *const c_char,
    out: *mut c_char,
    out_len: usize,
) -> i32 {
    if out.is_null() || out_len == 0 {
        return LEDE_ERR_INVALID_ARG;
    }
    let (Some(ep), Some(mdl), Some(txt)) = (
        cstr_to_str(endpoint),
        cstr_to_str(model),
        cstr_to_str(text),
    ) else {
        return LEDE_ERR_INVALID_ARG;
    };
    let sys = cstr_to_str(system_prompt).unwrap_or("");
    match crate::rewrite::rewrite_text(ep, mdl, sys, txt) {
        Ok(rewritten) => write_c_string(&rewritten, out, out_len),
        Err(code) => code,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_rewrite_start(
    ctx: *mut LedeShimCtx,
    endpoint: *const c_char,
    model: *const c_char,
    system_prompt: *const c_char,
    text: *const c_char,
    job_id_out: *mut u64,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    if job_id_out.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    let (Some(ep), Some(mdl), Some(txt)) = (
        cstr_to_str(endpoint),
        cstr_to_str(model),
        cstr_to_str(text),
    ) else {
        return LEDE_ERR_INVALID_ARG;
    };
    let sys = cstr_to_str(system_prompt).unwrap_or("");
    match c.rewrite.start(ep, mdl, sys, txt) {
        Ok(id) => {
            *job_id_out = id;
            LEDE_OK
        }
        Err(code) => code,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_rewrite_poll(
    ctx: *mut LedeShimCtx,
    job_id: u64,
    out: *mut c_char,
    out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let Some(c) = ctx.as_ref() else {
        return LEDE_ERR_INVALID_ARG;
    };
    match c.rewrite.poll(job_id) {
        Ok(None) => {
            if !needed_out.is_null() {
                *needed_out = 0;
            }
            0
        }
        Ok(Some(text)) => write_c_string_with_needed(&text, out, out_len, needed_out),
        Err(code) => code,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_login_item_status(_ctx: *mut LedeShimCtx) -> i32 {
    platform::login_item_status()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_login_item_set(
    ctx: *mut LedeShimCtx,
    enabled: i32,
) -> i32 {
    if ctx.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::login_item_set(enabled != 0)
}

#[unsafe(no_mangle)]
pub extern "C" fn lede_shim_codesign_status() -> i32 {
    platform::codesign_status()
}

/// Strictly validates URLs accepted by `lede_shim_open_url`:
/// - Must start with `http://127.0.0.1:` or `http://localhost:`
/// - Must contain ONLY `[A-Za-z0-9:/._?=-]` (blocks shell/cmd metacharacters `&`, `%`, `;`, `|`,
///   backtick, `$`, quotes, parens, angle brackets, `\`, `@`, whitespace, and control chars)
/// - Must have a valid non-zero TCP port (`1..=65535`) followed by end-of-string, `/`, or `?`.
pub fn validate_local_open_url(url: &str) -> bool {
    if url.is_empty() || url.len() > 2048 {
        return false;
    }
    if !url.bytes().all(|b| {
        b.is_ascii_alphanumeric()
            || matches!(b, b':' | b'/' | b'.' | b'_' | b'?' | b'=' | b'-')
    }) {
        return false;
    }
    let Some(after_prefix) = url
        .strip_prefix("http://127.0.0.1:")
        .or_else(|| url.strip_prefix("http://localhost:"))
    else {
        return false;
    };
    let port_end = after_prefix
        .find(['/', '?'])
        .unwrap_or(after_prefix.len());
    let port_s = &after_prefix[..port_end];
    if port_s.is_empty() || !port_s.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(port) = port_s.parse::<u16>() else {
        return false;
    };
    if port == 0 {
        return false;
    }
    let rest = &after_prefix[port_end..];
    rest.is_empty() || rest.starts_with('/') || rest.starts_with('?')
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_shim_open_url(url_utf8: *const c_char) -> i32 {
    let Some(url) = cstr_to_str(url_utf8) else {
        return LEDE_ERR_INVALID_ARG;
    };
    if !validate_local_open_url(url) {
        return LEDE_ERR_INVALID_ARG;
    }
    platform::open_url(url)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::asr::{
        lede_asr_load, lede_asr_perf_cores,
        lede_asr_session_read_last_json, lede_asr_version, lede_lid_log_mel, lede_lid_predict,
        lede_lid_predict_parallel, lede_lid_restrict, lede_lid_speech,
    };
    use crate::audio::SpscRing;
    use crate::http_bridge::extract_json_id_token;
    use crate::wav::decode as decode_wav_bytes_16k;
    use std::ffi::CString;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn nothing_to_tell_opens_no_window() {
        let empty = CString::new("").unwrap();
        assert_eq!(unsafe { lede_shim_tell(core::ptr::null()) }, LEDE_ERR_INVALID_ARG);
        assert_eq!(unsafe { lede_shim_tell(empty.as_ptr()) }, LEDE_ERR_INVALID_ARG);
    }

    #[test]
    fn tinyasr_version_is_10_and_corrupt_load_fails_safely() {
        assert_eq!(lede_asr_version(), 10);
        assert_eq!(lede_shim_ping(), 1);
        assert!(lede_asr_perf_cores() >= 1);
        let junk = [0xDEu8, 0xAD, 0xBE, 0xEF];
        let mut err = [0 as c_char; 256];
        let m = unsafe {
            lede_asr_load(
                junk.as_ptr(),
                junk.len(),
                junk.as_ptr(),
                junk.len(),
                err.as_mut_ptr(),
                err.len(),
            )
        };
        assert!(m.is_null(), "corrupt model bytes must return NULL");
        let err_str = unsafe { core::ffi::CStr::from_ptr(err.as_ptr()) }
            .to_str()
            .unwrap_or("");
        assert!(!err_str.is_empty(), "error buffer must contain reason");
    }

    #[test]
    fn new_lid_and_last_json_wrappers_are_null_safe() {
        let mut probs = [0.0f32; 80];
        let mut speech = [0.0f32; 64];
        let mut mel = [0.0f32; 8];
        let mut buf = [0 as c_char; 32];
        let mut needed: usize = 0;
        unsafe {
            assert_eq!(
                lede_lid_predict(
                    core::ptr::null(),
                    speech.as_ptr(),
                    64,
                    16_000,
                    0,
                    probs.as_mut_ptr(),
                    probs.len()
                ),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_lid_predict_parallel(
                    core::ptr::null(),
                    speech.as_ptr(),
                    64,
                    16_000,
                    0,
                    probs.as_mut_ptr(),
                    probs.len()
                ),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_lid_restrict(
                    core::ptr::null(),
                    probs.as_ptr(),
                    probs.len(),
                    core::ptr::null(),
                    probs.as_mut_ptr(),
                    probs.len()
                ),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_lid_speech(
                    core::ptr::null(),
                    speech.as_ptr(),
                    64,
                    speech.as_mut_ptr(),
                    64
                ),
                LEDE_ERR_INVALID_ARG as i64
            );
            assert_eq!(
                lede_lid_log_mel(
                    core::ptr::null(),
                    speech.as_ptr(),
                    64,
                    16_000,
                    mel.as_mut_ptr(),
                    mel.len()
                ),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_asr_session_read_last_json(
                    core::ptr::null(),
                    buf.as_mut_ptr(),
                    buf.len(),
                    &mut needed
                ),
                LEDE_ERR_INVALID_ARG
            );
        }
    }

    #[test]
    fn json_id_token_extraction_handles_numbers_strings_and_notifications() {
        assert_eq!(
            extract_json_id_token(r#"{"jsonrpc":"2.0","id":42,"method":"state.getSnapshot"}"#),
            Some("42".to_owned())
        );
        assert_eq!(
            extract_json_id_token(r#"{"jsonrpc":"2.0","id":"req-99","params":{"id":7}}"#),
            Some("\"req-99\"".to_owned())
        );
        assert_eq!(
            extract_json_id_token(r#"{"jsonrpc":"2.0","method":"notify","params":{"id":7}}"#),
            None
        );
    }

    #[test]
    fn spsc_audio_ring_fifo_order() {
        let ring = SpscRing::new();
        for i in 0..1024 {
            ring.push((i as f32) * 0.001);
        }
        let mut out = [0.0f32; 1024];
        let got = ring.pop_slice(&mut out);
        assert_eq!(got, 1024);
        assert!((out[0] - 0.0).abs() < 1e-6);
        assert!((out[1023] - 1.023).abs() < 1e-6);
        assert_eq!(ring.pop_slice(&mut out), 0);
    }

    #[test]
    fn wav_loader_decodes_pcm16_with_fllr_chunk_and_resamples() {
        let sr = 48_000u32;
        let frames = 480usize;
        let mut pcm_bytes = Vec::with_capacity(frames * 4);
        for _ in 0..frames {
            let s: i16 = 16384;
            pcm_bytes.extend_from_slice(&s.to_le_bytes());
            pcm_bytes.extend_from_slice(&s.to_le_bytes());
        }
        let fllr = b"JUNKDATA";
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        let riff_size = 4 + (8 + 16) + (8 + fllr.len()) + (8 + pcm_bytes.len());
        wav.extend_from_slice(&(riff_size as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"fmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&sr.to_le_bytes());
        wav.extend_from_slice(&(sr * 4).to_le_bytes());
        wav.extend_from_slice(&4u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"FLLR");
        wav.extend_from_slice(&(fllr.len() as u32).to_le_bytes());
        wav.extend_from_slice(fllr);
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(pcm_bytes.len() as u32).to_le_bytes());
        wav.extend_from_slice(&pcm_bytes);

        let samples = decode_wav_bytes_16k(&wav).expect("valid wav");
        assert_eq!(samples.len(), 160);
        assert!((samples[80] - 0.5).abs() < 0.01);
    }

    #[test]
    fn a_tray_command_keeps_the_moment_it_came() {
        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        let queues = unsafe { (*ctx).queues_raw } as *mut c_void;
        unsafe { lede_internal_push_tray_cmd(queues, crate::LEDE_TRAY_CMD_DICTATE_DOWN) };
        std::thread::sleep(std::time::Duration::from_millis(30));
        unsafe { lede_internal_push_tray_cmd(queues, crate::LEDE_TRAY_CMD_DICTATE_UP) };
        // Read late, as when the microphone took its time to open
        std::thread::sleep(std::time::Duration::from_millis(60));
        let (mut cmd, mut down_at, mut up_at) = (0u32, 0u64, 0u64);
        assert_eq!(unsafe { lede_shim_tray_poll_command(ctx, &mut cmd, &mut down_at) }, 1);
        assert_eq!(cmd, crate::LEDE_TRAY_CMD_DICTATE_DOWN);
        assert_eq!(unsafe { lede_shim_tray_poll_command(ctx, &mut cmd, &mut up_at) }, 1);
        assert_eq!(cmd, crate::LEDE_TRAY_CMD_DICTATE_UP);
        assert!(up_at - down_at >= 29, "{down_at} {up_at}");
        assert!(lede_internal_now_ms() - up_at >= 59);
        assert_eq!(unsafe { lede_shim_tray_poll_command(ctx, &mut cmd, &mut up_at) }, 0);
        assert!(unsafe { lede_shim_tray_poll_command(ctx, &mut cmd, core::ptr::null_mut()) } < 0);
        unsafe { lede_shim_shutdown(ctx) };
    }

    #[test]
    fn poll_only_ipc_and_sync_http_200_rpc_roundtrip() {
        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        assert!(!ctx.is_null());

        let mut dir_buf = [0 as c_char; 512];
        let n = unsafe { lede_shim_app_data_dir(ctx, dir_buf.as_mut_ptr(), dir_buf.len()) };
        assert!(n > 0);
        let dir_s = unsafe { core::ffi::CStr::from_ptr(dir_buf.as_ptr()) }
            .to_str()
            .unwrap();
        assert!(dir_s.contains("app.bloodhush.desktop"));

        let mut port: u16 = 0;
        let rc = unsafe { lede_shim_http_start(ctx, 0, &mut port) };
        assert_eq!(rc, LEDE_OK);
        assert!(port > 0);

        // 1. Synchronous POST /rpc with numeric id -> HTTP 200 OK with exact JSON-RPC result
        let client_handle = thread::spawn(move || {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect bridge");
            let body = r#"{"jsonrpc":"2.0","id":7,"method":"state.getSnapshot","params":{}}"#;
            write!(
                stream,
                "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\n\r\n{}",
                body.len(),
                body
            )
            .unwrap();
            let mut resp = String::new();
            stream.read_to_string(&mut resp).unwrap();
            resp
        });

        // Simulate Blood's main loop polling IPC and replying via lede_shim_webview_send
        let mut out = [0 as c_char; 512];
        let mut needed: usize = 0;
        let mut got = 0;
        for _ in 0..100 {
            got = unsafe { lede_shim_ipc_poll(ctx, out.as_mut_ptr(), out.len(), &mut needed) };
            if got > 0 {
                break;
            }
            thread::sleep(Duration::from_millis(5));
        }
        assert!(got > 0, "expected queued RPC request");
        let reply = CString::new(r#"{"jsonrpc":"2.0","id":7,"result":{"schemaVersion":"1.0.0"}}"#)
            .unwrap();
        unsafe { lede_shim_webview_send(ctx, 0, reply.as_ptr()) };

        let http_resp = client_handle.join().unwrap();
        assert!(
            http_resp.starts_with("HTTP/1.1 200 OK"),
            "expected HTTP 200 OK, got: {http_resp}"
        );
        assert!(http_resp.contains(r#""result":{"schemaVersion":"1.0.0"}"#));

        // 2. Notification without id -> HTTP 202 Accepted immediately
        let mut notif_stream = TcpStream::connect(("127.0.0.1", port)).expect("connect notif");
        let notif_body = r#"{"jsonrpc":"2.0","method":"ui.ping"}"#;
        write!(
            notif_stream,
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\n\r\n{}",
            notif_body.len(),
            notif_body
        )
        .unwrap();
        let mut nresp = [0u8; 256];
        let nlen = notif_stream.read(&mut nresp).unwrap();
        assert!(
            core::str::from_utf8(&nresp[..nlen])
                .unwrap()
                .contains("202 Accepted")
        );

        unsafe {
            assert_eq!(lede_shim_hud_set_anchor(core::ptr::null_mut(), 1), LEDE_ERR_INVALID_ARG);
            assert_eq!(lede_shim_hud_set_anchor(ctx, -1), LEDE_ERR_INVALID_ARG);
            assert_eq!(lede_shim_hud_set_anchor(ctx, 4), LEDE_ERR_INVALID_ARG);
            assert_eq!(lede_shim_window_action(core::ptr::null_mut(), 0), LEDE_ERR_INVALID_ARG);
            assert_eq!(lede_shim_window_action(ctx, -1), LEDE_ERR_INVALID_ARG);
            assert_eq!(lede_shim_window_action(ctx, 4), LEDE_ERR_INVALID_ARG);
            #[cfg(target_os = "macos")]
            {
                assert_eq!(lede_shim_hud_set_anchor(ctx, 1), LEDE_OK);
                assert_eq!(lede_shim_hud_set_anchor(ctx, 2), LEDE_OK);
                assert_eq!(lede_shim_hud_set_anchor(ctx, 3), LEDE_OK);
                assert_eq!(lede_shim_hud_set_anchor(ctx, 0), LEDE_OK);
            }
            lede_shim_http_stop(ctx);
            lede_shim_shutdown(ctx);
        }
    }

    #[test]
    fn sha256_file_matches_known_digest() {
        let tmp = std::env::temp_dir().join("lede_host_sha_test.bin");
        std::fs::write(&tmp, b"abc").unwrap();
        let p = CString::new(tmp.to_string_lossy().as_ref()).unwrap();
        let mut hex = [0 as c_char; 128];
        let n = unsafe { lede_shim_sha256_file(p.as_ptr(), hex.as_mut_ptr(), hex.len()) };
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(n, 64);
        let got = unsafe { core::ffi::CStr::from_ptr(hex.as_ptr()) }
            .to_str()
            .unwrap();
        assert_eq!(
            got,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn http_bridge_rejects_cross_origin_and_allows_same_origin() {
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start(PathBuf::from("."), 0, inbox).expect("start bridge");
        let port = bridge.port();

        // Cross-origin POST /rpc -> 403 Forbidden (no wildcard CORS)
        let mut s1 = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let body = r#"{"jsonrpc":"2.0","method":"ui.ping"}"#;
        write!(
            s1,
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut r1 = String::new();
        s1.read_to_string(&mut r1).unwrap();
        assert!(r1.starts_with("HTTP/1.1 403 Forbidden"), "got: {r1}");
        assert!(!r1.contains("Access-Control-Allow-Origin: *"));

        // Cross-origin OPTIONS /rpc -> 403 Forbidden
        let mut s2 = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s2,
            "OPTIONS /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:9999\r\n\r\n"
        )
        .unwrap();
        let mut r2 = String::new();
        s2.read_to_string(&mut r2).unwrap();
        assert!(r2.starts_with("HTTP/1.1 403 Forbidden"), "got: {r2}");

        // Cross-origin GET /events -> 403 Forbidden
        let mut s3 = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s3,
            "GET /events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\n\r\n"
        )
        .unwrap();
        let mut r3 = String::new();
        s3.read_to_string(&mut r3).unwrap();
        assert!(r3.starts_with("HTTP/1.1 403 Forbidden"), "got: {r3}");

        // Same-origin POST /rpc notification -> 202 Accepted with exact Origin echoed
        let mut s4 = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s4,
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut r4 = String::new();
        s4.read_to_string(&mut r4).unwrap();
        assert!(r4.starts_with("HTTP/1.1 202 Accepted"), "got: {r4}");
        assert!(r4.contains(&format!("Access-Control-Allow-Origin: http://127.0.0.1:{port}")));
        assert!(!r4.contains("Access-Control-Allow-Origin: *"));
        bridge.stop();
    }

    #[test]
    fn http_bridge_unique_waiter_timeout_does_not_evict_newer_same_id() {
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_timeout(
            PathBuf::from("."),
            0,
            inbox.clone(),
            Duration::from_millis(300),
        )
        .expect("start bridge");
        let port = bridge.port();

        // Request A with id=99 starts first and will time out at ~300ms
        let req_a = thread::spawn(move || {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let body = r#"{"jsonrpc":"2.0","id":99,"method":"slowA"}"#;
            write!(
                s,
                "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        });

        thread::sleep(Duration::from_millis(120));

        // Request B with the SAME id=99 starts at t=120ms (expires at ~420ms -> generous margin)
        let req_b = thread::spawn(move || {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let body = r#"{"jsonrpc":"2.0","id":99,"method":"fastB"}"#;
            write!(
                s,
                "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        });

        // Wait until A times out (~140ms) — A must remove ONLY its own waiter, leaving B intact!
        let resp_a = req_a.join().unwrap();
        assert!(resp_a.starts_with("HTTP/1.1 504 Gateway Timeout"), "got A: {resp_a}");

        // Now fulfill id=99; B must receive HTTP 200 OK!
        let matched = bridge.respond_json(None, r#"{"jsonrpc":"2.0","id":99,"result":{"ok":"B"}}"#);
        assert!(matched, "request B waiter must still be registered after A timed out");
        let resp_b = req_b.join().unwrap();
        assert!(resp_b.starts_with("HTTP/1.1 200 OK"), "got B: {resp_b}");
        assert!(resp_b.contains(r#""ok":"B""#));
        bridge.stop();
    }

    #[test]
    fn download_rejects_evil_hosts_and_https_downgrade_redirects() {
        use crate::download::{is_allowed_download_url, resolve_safe_redirect};
        use std::net::TcpListener;

        assert!(is_allowed_download_url("https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/en-ru-uk.tzf.gz"));
        assert!(is_allowed_download_url("http://127.0.0.1:8080/model.gz"));
        assert!(is_allowed_download_url("http://127.0.0.1/model.gz"));
        // Evil host spoofing, RFC 3986 userinfo bypass & non-HTTPS rejection
        assert!(!is_allowed_download_url("http://127.0.0.1.evil.com/model.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:80@evil.com/model.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:80\\@evil.com/model.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:99999/model.gz"));
        assert!(!is_allowed_download_url("https://user@evil.com/model.gz"));
        assert!(!is_allowed_download_url("http://evil.com/model.gz"));
        assert!(!is_allowed_download_url("file:///etc/passwd"));
        // HTTPS -> HTTP downgrade & protocol-relative // redirects rejected
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "http://huggingface.co/b", true),
            None
        );
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "//evil.com/b", true),
            None
        );
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "http://127.0.0.1:80@evil.com/b", true),
            None
        );
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "http://127.0.0.1.evil.com/b", true),
            None
        );
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "/cdn/b", true),
            Some("https://huggingface.co/cdn/b".to_owned())
        );

        // Live test: local redirect to evil non-127.0.0.1 host must fail with LEDE_ERR_INVALID_ARG
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let mut req = [0u8; 512];
                let _ = s.read(&mut req);
                let _ = s.write_all(
                    b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1.evil.com/bad.bin\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                );
            }
        });

        let mgr = DownloadManager::new();
        let dest = std::env::temp_dir().join("lede_dl_redir_test.bin");
        let _ = std::fs::remove_file(&dest);
        // Direct evil URL rejected immediately at start()
        assert_eq!(
            mgr.start("http://127.0.0.1.evil.com/x".into(), dest.clone(), None),
            Err(LEDE_ERR_INVALID_ARG)
        );
        // Redirect to evil host fails in worker with LEDE_ERR_INVALID_ARG
        let jid = mgr
            .start(format!("http://127.0.0.1:{port}/redir"), dest.clone(), None)
            .expect("start local redir job");
        let mut final_st = LedeDownloadStatus::default();
        for _ in 0..100 {
            final_st = mgr.poll(jid).unwrap();
            if final_st.state == crate::download::LEDE_DL_FAILED
                || final_st.state == crate::download::LEDE_DL_DONE
            {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let _ = srv.join();
        assert_eq!(final_st.state, crate::download::LEDE_DL_FAILED);
        assert_eq!(final_st.error_code, LEDE_ERR_INVALID_ARG);
        assert!(!dest.exists());
    }

    #[test]
    fn wav_loader_rejects_extreme_sample_rates_and_silences_nan_float() {
        let make_wav = |fmt: u16, bits: u16, sr: u32, payload: &[u8]| -> Vec<u8> {
            let mut wav = Vec::new();
            wav.extend_from_slice(b"RIFF");
            let riff_size = 4 + (8 + 16) + (8 + payload.len());
            wav.extend_from_slice(&(riff_size as u32).to_le_bytes());
            wav.extend_from_slice(b"WAVE");
            wav.extend_from_slice(b"fmt ");
            wav.extend_from_slice(&16u32.to_le_bytes());
            wav.extend_from_slice(&fmt.to_le_bytes());
            wav.extend_from_slice(&1u16.to_le_bytes());
            wav.extend_from_slice(&sr.to_le_bytes());
            wav.extend_from_slice(&(sr * (bits as u32 / 8)).to_le_bytes());
            wav.extend_from_slice(&(bits / 8).to_le_bytes());
            wav.extend_from_slice(&bits.to_le_bytes());
            wav.extend_from_slice(b"data");
            wav.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            wav.extend_from_slice(payload);
            wav
        };

        // Too-low sample rate (< 4000 Hz)
        assert!(decode_wav_bytes_16k(&make_wav(1, 16, 100, &[0, 0, 0, 0])).is_err());
        // Too-high sample rate (> 768000 Hz)
        assert!(decode_wav_bytes_16k(&make_wav(1, 16, 1_000_000, &[0, 0, 0, 0])).is_err());
        // NaN IEEE float32 sample
        let nan_bytes = f32::NAN.to_le_bytes();
        assert_eq!(decode_wav_bytes_16k(&make_wav(3, 32, 16_000, &nan_bytes)).unwrap()[0], 0.0);
        // Infinity IEEE float32 sample
        let inf_bytes = f32::INFINITY.to_le_bytes();
        assert_eq!(decode_wav_bytes_16k(&make_wav(3, 32, 16_000, &inf_bytes)).unwrap()[0], 0.0);
        // Finite float32 sample succeeds
        let ok_bytes = 0.25f32.to_le_bytes();
        let pcm = decode_wav_bytes_16k(&make_wav(3, 32, 16_000, &ok_bytes)).unwrap();
        assert_eq!(pcm, vec![0.25f32]);
    }

    #[test]
    fn open_url_validates_strict_local_urls_and_rejects_injection() {
        assert!(validate_local_open_url("http://127.0.0.1:8080"));
        assert!(validate_local_open_url("http://127.0.0.1:8080/"));
        assert!(validate_local_open_url("http://localhost:12345/index.html?mode=hud"));
        assert!(validate_local_open_url("http://127.0.0.1:65535/path_a-1.html?k=v1"));

        unsafe {
            assert_eq!(lede_shim_open_url(core::ptr::null()), LEDE_ERR_INVALID_ARG);
            for bad in [
                "",
                "javascript:alert(1)",
                "file:///etc/passwd",
                "https://127.0.0.1:8080/",
                "https://evil.example/",
                "http://evil.example:8080/",
                "http://127.0.0.1.evil.com:8080/",
                "http://localhost.evil.com:8080/",
                "http://127.0.0.1/",
                "http://localhost/",
                "http://127.0.0.1:0/",
                "http://127.0.0.1:99999/",
                "http://127.0.0.1:8080@evil.com/",
                "http://127.0.0.1:8080/;rm -rf /",
                "http://127.0.0.1:8080/$(whoami)",
                "http://127.0.0.1:8080/|cat",
                "http://127.0.0.1:8080/`id`",
                "http://127.0.0.1:8080/a b",
                "http://127.0.0.1:8080/\"quote\"",
                "http://127.0.0.1:8080/\\evil",
                "http://127.0.0.1:8080/\nHeader: x",
            ] {
                let c = CString::new(bad).unwrap();
                assert_eq!(
                    lede_shim_open_url(c.as_ptr()),
                    LEDE_ERR_INVALID_ARG,
                    "lede_shim_open_url must reject: {bad}"
                );
            }
        }
    }

    #[test]
    fn open_url_rejects_cmd_metachars() {
        for bad in [
            "http://127.0.0.1:8080/?a=1&b=2",
            "http://localhost:8080/?k=%20",
            "http://127.0.0.1:8080/?k=%COMSPEC%",
            "http://127.0.0.1:8080/;id",
            "http://127.0.0.1:8080/|id",
            "http://127.0.0.1:8080/`id`",
            "http://127.0.0.1:8080/$HOME",
            "http://127.0.0.1:8080/'single'",
            "http://127.0.0.1:8080/\"double\"",
            "http://127.0.0.1:8080/(sub)",
            "http://127.0.0.1:8080/<tag>",
            "http://127.0.0.1:8080/\\path",
            "http://127.0.0.1:8080/a b",
            "http://127.0.0.1:8080/a\tb",
            "http://127.0.0.1:8080/a\rb",
            "http://127.0.0.1:8080/a\nb",
            "http://127.0.0.1:8080/a\x01b",
        ] {
            assert!(!validate_local_open_url(bad), "must reject: {bad:?}");
            let c = CString::new(bad).unwrap();
            assert_eq!(unsafe { lede_shim_open_url(c.as_ptr()) }, LEDE_ERR_INVALID_ARG);
        }
    }

    #[test]
    fn a_press_that_nobody_has_read_makes_the_paste_wait() {
        let waits = |cmds: &[u32], keys: &[(u8, u8, u32)]| {
            ShimQueues {
                ipc_inbox: Arc::default(),
                tray_cmds: Mutex::new(cmds.iter().map(|&c| (c, 0)).collect()),
                key_events: Mutex::new(
                    keys.iter()
                        .map(|&(kind, is_repeat, modifiers)| LedeKeyEvent { kind, is_repeat, modifiers, ..Default::default() })
                        .collect(),
                ),
            }
            .press_waits()
        };
        let (down, up, toggle, hud) =
            (crate::LEDE_TRAY_CMD_DICTATE_DOWN, crate::LEDE_TRAY_CMD_DICTATE_UP, crate::LEDE_TRAY_CMD_TOGGLE_DICTATION, crate::LEDE_TRAY_CMD_TOGGLE_HUD);
        assert!(!waits(&[], &[]));
        assert!(!waits(&[up, hud], &[(2, 0, 0), (1, 1, 0)]), "a release, a repeat and the display are no new press");
        assert!(waits(&[up, down], &[]));
        assert!(waits(&[toggle], &[]));
        assert!(waits(&[], &[(2, 0, 0), (1, 0, 0)]));
        assert!(waits(&[], &[(3, 0, 1)]), "a modifier can be the key of the dictation");
        assert!(!waits(&[], &[(3, 0, 0)]), "letting a modifier go is no press");
        assert!(!lede_internal_press_waits(), "nobody is pasting");
    }

    #[test]
    fn inject_text_keep_clipboard_and_null_safe() {
        assert_eq!(crate::LEDE_INJECT_FLAG_TERMINAL_SHIFT, 1);
        assert_eq!(crate::LEDE_INJECT_FLAG_KEEP_CLIPBOARD, 2);
        let text = CString::new("hello").unwrap();
        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        assert!(!ctx.is_null());
        unsafe {
            assert_eq!(
                lede_shim_inject_text(
                    core::ptr::null_mut(),
                    text.as_ptr(),
                    300,
                    crate::LEDE_INJECT_FLAG_KEEP_CLIPBOARD
                ),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_shim_inject_text(
                    ctx,
                    core::ptr::null(),
                    300,
                    crate::LEDE_INJECT_FLAG_KEEP_CLIPBOARD
                ),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_shim_clipboard_set(core::ptr::null_mut(), text.as_ptr()),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_shim_clipboard_set(ctx, core::ptr::null()),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_shim_cleanup_upload(ctx, text.as_ptr()),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_shim_play_earcon(core::ptr::null_mut(), 1, 0.5),
                LEDE_ERR_INVALID_ARG
            );
            lede_shim_shutdown(ctx);
        }
    }

    #[test]
    fn ctx_null_doctor_shims_safe() {
        let mut dir_buf = [0 as c_char; 512];
        let mut dev_buf = [0 as c_char; 8192];
        unsafe {
            for kind in 0..=3 {
                let st = lede_shim_perm_status(core::ptr::null_mut(), kind);
                assert!((0..=4).contains(&st), "unexpected perm_status({kind})={st}");
            }
            let dir_n = lede_shim_app_data_dir(
                core::ptr::null_mut(),
                dir_buf.as_mut_ptr(),
                dir_buf.len(),
            );
            assert!(dir_n > 0, "app_data_dir(NULL) must succeed, got {dir_n}");
            let dev_n = lede_shim_audio_list_devices_json(
                core::ptr::null_mut(),
                dev_buf.as_mut_ptr(),
                dev_buf.len(),
            );
            assert!(dev_n >= 2, "audio_list_devices_json(NULL) must return JSON array");
            let dev_s = core::ffi::CStr::from_ptr(dev_buf.as_ptr()).to_str().unwrap();
            assert!(dev_s.starts_with('[') && dev_s.ends_with(']'));
            let login_st = lede_shim_login_item_status(core::ptr::null_mut());
            assert!((0..=2).contains(&login_st), "unexpected login_item_status={login_st}");
            let cs = lede_shim_codesign_status();
            assert!((0..=2).contains(&cs), "unexpected codesign_status={cs}");
        }
    }

    #[test]
    fn save_dialog_default_name_sanitized() {
        assert_eq!(sanitize_save_default_name("meeting-2026.md"), "meeting-2026.md");
        assert_eq!(sanitize_save_default_name("--confirm-overwrite"), "confirm-overwrite");
        assert_eq!(sanitize_save_default_name("-rf.txt"), "rf.txt");
        assert_eq!(sanitize_save_default_name("../../etc/passwd"), "etcpasswd");
        assert_eq!(sanitize_save_default_name("..\\..\\evil.txt"), "evil.txt");
        assert_eq!(sanitize_save_default_name("\x00\n--bad\r\tname.txt"), "badname.txt");
        assert_eq!(sanitize_save_default_name("2027-01-02 14-05 what: now?.txt"), "2027-01-02 14-05 what now.txt");
        assert_eq!(sanitize_save_default_name("---"), "transcript.txt");
        assert_eq!(sanitize_save_default_name("///..."), "transcript.txt");
        assert_eq!(sanitize_save_default_name(""), "transcript.txt");
        let mut out = [0 as c_char; 64];
        let name = CString::new("-bad.txt").unwrap();
        assert_eq!(
            unsafe {
                lede_shim_dialog_save_file(
                    core::ptr::null_mut(),
                    name.as_ptr(),
                    out.as_mut_ptr(),
                    out.len(),
                )
            },
            LEDE_ERR_INVALID_ARG
        );
    }

    #[test]
    fn active_app_gen_cache_and_force_refresh() {
        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        assert!(!ctx.is_null());

        let mut buf = [0 as c_char; 2048];
        unsafe {
            assert_eq!(
                lede_shim_active_app_json(core::ptr::null_mut(), 0, buf.as_mut_ptr(), buf.len()),
                LEDE_ERR_INVALID_ARG
            );
            assert_eq!(
                lede_shim_active_app_json(ctx, 0, core::ptr::null_mut(), 0),
                LEDE_ERR_INVALID_ARG
            );
            let n1 = lede_shim_active_app_json(ctx, 0, buf.as_mut_ptr(), buf.len());
            assert!(n1 > 0, "initial active_app_json failed: {n1}");

            // Without a workspace activation observer (headless --ui-server / non-macOS),
            // force_refresh==0 must NOT serve stale cached data forever.
            let sentinel = r#"{"bundle_id":"cached.sentinel","app_name":"Cached","pid":1,"window_title":""}"#;
            (*ctx).active_app_cache_json = sentinel.to_owned();
            (*ctx).active_app_cache_gen = ACTIVE_APP_GEN.load(Ordering::Acquire);
            let n_headless = lede_shim_active_app_json(ctx, 0, buf.as_mut_ptr(), buf.len());
            assert!(n_headless > 0);
            let got_headless = core::ffi::CStr::from_ptr(buf.as_ptr()).to_str().unwrap();
            if platform::has_active_app_observer() {
                assert_eq!(got_headless, sentinel);
            } else {
                assert_ne!(
                    got_headless, sentinel,
                    "headless mode without workspace observer must not serve stale active_app cache"
                );
            }

            // force_refresh != 0 must always bypass cache and refresh from platform.
            (*ctx).active_app_cache_json = sentinel.to_owned();
            let n_forced = lede_shim_active_app_json(ctx, 1, buf.as_mut_ptr(), buf.len());
            assert!(n_forced > 0);
            let got_forced = core::ffi::CStr::from_ptr(buf.as_ptr()).to_str().unwrap();
            assert_ne!(got_forced, sentinel);

            // Bumping ACTIVE_APP_GEN must invalidate cache even when force_refresh == 0.
            (*ctx).active_app_cache_json = sentinel.to_owned();
            lede_internal_bump_active_app_gen();
            let n_bumped = lede_shim_active_app_json(ctx, 0, buf.as_mut_ptr(), buf.len());
            assert!(n_bumped > 0);
            let got_bumped = core::ffi::CStr::from_ptr(buf.as_ptr()).to_str().unwrap();
            assert_ne!(got_bumped, sentinel);

            lede_shim_shutdown(ctx);
        }
    }

    #[test]
    fn headless_pump_wakes_immediately_and_services_cfrunloop_timers() {
        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        assert!(!ctx.is_null());

        // 1. Prime the headless runloop source with a 0ms pump, then verify a background
        //    wake_main_loop() wakes a 5000ms pump well under 500ms.
        assert_eq!(unsafe { lede_shim_pump_events(ctx, 0) }, 0);
        let waker = thread::spawn(|| {
            thread::sleep(Duration::from_millis(30));
            platform::wake_main_loop();
        });
        let t0 = std::time::Instant::now();
        assert_eq!(unsafe { lede_shim_pump_events(ctx, 5000) }, 0);
        let elapsed = t0.elapsed();
        waker.join().unwrap();
        assert!(
            elapsed < Duration::from_millis(500),
            "headless pump_events took {elapsed:?} instead of waking on wake_main_loop()"
        );

        // A request of the page wakes it too
        let queues = unsafe { (*ctx).queues_raw } as usize;
        let page = thread::spawn(move || {
            thread::sleep(Duration::from_millis(30));
            unsafe { lede_internal_push_ipc(queues as *mut c_void, c"{}".as_ptr(), 2) };
        });
        let t0 = std::time::Instant::now();
        assert_eq!(unsafe { lede_shim_pump_events(ctx, 5000) }, 0);
        let elapsed = t0.elapsed();
        page.join().unwrap();
        assert!(elapsed < Duration::from_millis(500), "a request of the page waited {elapsed:?}");

        // 2. On macOS, verify headless CFRunLoop pump executes scheduled RunLoop timers
        //    (the same CFRunLoop kCFRunLoopDefaultMode pump that services dispatch_get_main_queue()).
        #[cfg(target_os = "macos")]
        {
            use core::ffi::c_void;
            use std::sync::atomic::{AtomicBool, Ordering as AtmOrd};

            #[repr(C)]
            struct CFRunLoopTimerContext {
                version: isize,
                info: *mut c_void,
                retain: Option<unsafe extern "C" fn(*const c_void) -> *const c_void>,
                release: Option<unsafe extern "C" fn(*const c_void)>,
                copy_description: Option<unsafe extern "C" fn(*const c_void) -> *const c_void>,
            }
            unsafe extern "C" {
                static kCFRunLoopDefaultMode: *const c_void;
                fn CFAbsoluteTimeGetCurrent() -> f64;
                fn CFRunLoopGetCurrent() -> *mut c_void;
                fn CFRunLoopTimerCreate(
                    allocator: *const c_void,
                    fire_date: f64,
                    interval: f64,
                    flags: usize,
                    order: isize,
                    callout: unsafe extern "C" fn(*mut c_void, *mut c_void),
                    context: *mut CFRunLoopTimerContext,
                ) -> *mut c_void;
                fn CFRunLoopAddTimer(rl: *mut c_void, timer: *mut c_void, mode: *const c_void);
                fn CFRunLoopTimerInvalidate(timer: *mut c_void);
                fn CFRelease(cf: *const c_void);
            }
            unsafe extern "C" fn on_timer(_t: *mut c_void, info: *mut c_void) {
                let flag = &*(info as *const AtomicBool);
                flag.store(true, AtmOrd::SeqCst);
            }

            let fired = AtomicBool::new(false);
            let mut tctx = CFRunLoopTimerContext {
                version: 0,
                info: (&fired as *const AtomicBool) as *mut c_void,
                retain: None,
                release: None,
                copy_description: None,
            };
            unsafe {
                let timer = CFRunLoopTimerCreate(
                    core::ptr::null(),
                    CFAbsoluteTimeGetCurrent() + 0.025,
                    0.0,
                    0,
                    0,
                    on_timer,
                    &mut tctx,
                );
                assert!(!timer.is_null());
                CFRunLoopAddTimer(CFRunLoopGetCurrent(), timer, kCFRunLoopDefaultMode);
                let deadline = std::time::Instant::now() + Duration::from_millis(400);
                while !fired.load(AtmOrd::SeqCst) && std::time::Instant::now() < deadline {
                    assert_eq!(lede_shim_pump_events(ctx, 100), 0);
                }
                CFRunLoopTimerInvalidate(timer);
                CFRelease(timer);
            }
            assert!(
                fired.load(AtmOrd::SeqCst),
                "headless CFRunLoop pump must service scheduled RunLoop timers"
            );
        }

        unsafe { lede_shim_shutdown(ctx) };
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_decodes_real_m4a_via_audiotoolbox_and_screen_perm_is_readonly() {
        use crate::media::{
            lede_asr_load_wav_16k, lede_asr_media_close, lede_asr_media_open, lede_asr_media_read,
        };
        use std::process::Command;

        // 1. Verify perm_status(3) returns granted (1) or denied (2) without triggering TCC prompt
        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        assert!(!ctx.is_null());
        let st = unsafe { lede_shim_perm_status(ctx, 3) };
        assert!(st == 1 || st == 2, "expected 1 (granted) or 2 (denied), got {st}");
        unsafe { lede_shim_shutdown(ctx) };

        // 2. Generate a tiny 0.5s 44.1 kHz mono 440 Hz sine WAV and convert to .m4a via afconvert
        let pid = std::process::id();
        let wav_path = std::env::temp_dir().join(format!("lede_m4a_test_{pid}.wav"));
        let m4a_path = std::env::temp_dir().join(format!("lede_m4a_test_{pid}.m4a"));
        let _ = std::fs::remove_file(&wav_path);
        let _ = std::fs::remove_file(&m4a_path);

        let sr = 44_100u32;
        let frames = (sr / 2) as usize; // 0.5 seconds
        let mut pcm_bytes = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let t = 2.0 * core::f32::consts::PI * 440.0 * (i as f32) / (sr as f32);
            let sample = (t.sin() * 16000.0) as i16;
            pcm_bytes.extend_from_slice(&sample.to_le_bytes());
        }
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + pcm_bytes.len()) as u32).to_le_bytes());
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
        wav.extend_from_slice(&(pcm_bytes.len() as u32).to_le_bytes());
        wav.extend_from_slice(&pcm_bytes);
        std::fs::write(&wav_path, &wav).expect("write temp wav");

        let status = Command::new("afconvert")
            .args([
                "-f",
                "m4af",
                "-d",
                "aac",
                wav_path.to_str().unwrap(),
                m4a_path.to_str().unwrap(),
            ])
            .status()
            .expect("run afconvert");
        assert!(status.success(), "afconvert failed");

        let m4a_c = CString::new(m4a_path.to_str().unwrap()).unwrap();
        let mut err = [0 as c_char; 256];

        // Streaming C ABI check via lede_asr_media_{open,read,close}
        let mut dur_ms: u64 = 0;
        let dec = unsafe {
            lede_asr_media_open(m4a_c.as_ptr(), &mut dur_ms, err.as_mut_ptr(), err.len())
        };
        assert!(!dec.is_null(), "lede_asr_media_open failed on m4a");
        let mut decoded = Vec::new();
        let mut chunk = [0.0f32; 1024];
        loop {
            let n = unsafe {
                lede_asr_media_read(
                    dec,
                    chunk.as_mut_ptr(),
                    chunk.len(),
                    err.as_mut_ptr(),
                    err.len(),
                )
            };
            assert!(n >= 0, "lede_asr_media_read failed: {n}");
            if n == 0 {
                break;
            }
            decoded.extend_from_slice(&chunk[..n as usize]);
        }
        unsafe { lede_asr_media_close(dec) };
        let raw_count = decoded.len();
        // 0.5s @ 16kHz = 8000 samples (AAC priming/padding can add a small margin)
        assert!(
            (6_000..=14_000).contains(&raw_count),
            "unexpected decoded sample count: {raw_count}"
        );
        let mut sum_sq = 0.0f64;
        for &s in &decoded {
            assert!(s.is_finite() && (-1.0..=1.0).contains(&s));
            sum_sq += (s as f64) * (s as f64);
        }
        let rms = (sum_sq / (decoded.len() as f64)).sqrt();
        assert!(rms > 0.1, "decoded m4a RMS unexpectedly low: {rms}");

        // End-to-end C ABI check via lede_asr_load_wav_16k (size query + read)
        let mut total: usize = 0;
        let rc_size = unsafe {
            lede_asr_load_wav_16k(
                m4a_c.as_ptr(),
                core::ptr::null_mut(),
                0,
                &mut total,
                err.as_mut_ptr(),
                err.len(),
            )
        };
        assert_eq!(rc_size, LEDE_OK);
        assert_eq!(total, raw_count);

        let mut buf = vec![0.0f32; total];
        let rc_read = unsafe {
            lede_asr_load_wav_16k(
                m4a_c.as_ptr(),
                buf.as_mut_ptr(),
                buf.len(),
                &mut total,
                err.as_mut_ptr(),
                err.len(),
            )
        };
        assert_eq!(rc_read, LEDE_OK);
        assert_eq!(total, buf.len());

        let _ = std::fs::remove_file(&wav_path);
        let _ = std::fs::remove_file(&m4a_path);
    }
}
