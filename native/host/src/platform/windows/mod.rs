//! Windows: a window of its own with WebView2, tray, global keys, paste, and one running copy.
//!
//! - `ui.rs`    the thread of the windows: Studio, floating display, tray
//! - `web.rs`   the pages inside WebView2 and the bridge to them
//! - `tray.rs`  the mark beside the clock and its menu
//! - `keys.rs`  the dictation key while another program is in front
//! - `paste.rs` clipboard and Ctrl+V
//! - `control.rs` a second start, `--toggle` and `--quit` reach the running copy
//! - `console.rs` words on a terminal when it was started from one
//! - `shell.rs` program in front, file dialogs, start with Windows, microphone switch
//!
//! Everything lies in `%LOCALAPPDATA%\app.bloodhush.desktop`: texts stay on this computer, company networks copy the roaming folder.

use core::ffi::{c_char, c_void};
use std::path::PathBuf;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Threading::{CreateEventW, SetEvent};
use windows::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, MSG, MWMO_INPUTAVAILABLE, MsgWaitForMultipleObjectsEx, PM_REMOVE, PeekMessageW, QS_ALLINPUT,
};
use windows::core::HSTRING;

mod console;
mod control;
#[cfg(test)]
mod desktop_test;
mod keys;
mod paste;
mod shell;
mod tray;
mod ui;
mod web;

use super::PlatformOps;
use crate::{
    LEDE_CODESIGN_UNSIGNED, LEDE_ERR_INTERNAL, LEDE_ERR_INVALID_ARG, LEDE_ERR_UNSUPPORTED, LEDE_KEYS_RAW, LEDE_OK,
    LEDE_PERM_MIC, LEDE_PERM_NOT_REQUIRED, LEDE_PLATFORM_WINDOWS, LEDE_TARGET_HUD, LEDE_TARGET_STUDIO,
    LEDE_TARGET_VISIBLE_ONLY, write_c_string,
};

const APP_ID: &str = "app.bloodhush.desktop";

/// Set by every thread that has something for the main loop.
fn wake_event() -> HANDLE {
    static EVENT: OnceLock<usize> = OnceLock::new();
    let raw = *EVENT.get_or_init(|| unsafe { CreateEventW(None, false, false, None) }.map_or(0, |h| h.0 as usize));
    HANDLE(raw as *mut c_void)
}

fn folder(variable: &str, app_id: &str) -> PathBuf {
    std::env::var_os(variable).map_or_else(std::env::temp_dir, PathBuf::from).join(app_id)
}

/// Window place and the browser data of WebView2.
fn local_dir() -> PathBuf {
    folder("LOCALAPPDATA", APP_ID)
}

/// What the thread of the windows needs, known from `init_platform` on.
static QUEUES: AtomicUsize = AtomicUsize::new(0);

pub struct WindowsPlatform;

pub struct PlatformHandle {
    queues: *mut c_void,
    pages: PathBuf,
}

impl PlatformHandle {
    pub fn empty() -> Self {
        Self { queues: core::ptr::null_mut(), pages: PathBuf::new() }
    }

    fn windows(&self) -> bool {
        !self.queues.is_null() && ui::start(self.queues as usize, &self.pages)
    }
}

static PAGES: std::sync::Mutex<PathBuf> = std::sync::Mutex::new(PathBuf::new());

impl PlatformOps for WindowsPlatform {
    type Handle = PlatformHandle;

    fn platform_id() -> i32 {
        LEDE_PLATFORM_WINDOWS
    }

    fn init_platform(rust_ctx: *mut c_void, ui_dir: &str) -> Self::Handle {
        let pages = PathBuf::from(ui_dir);
        QUEUES.store(rust_ctx as usize, Ordering::Release);
        if let Ok(mut p) = PAGES.lock() {
            p.clone_from(&pages);
        }
        PlatformHandle { queues: rust_ctx, pages }
    }

    fn shutdown_platform(handle: &mut Self::Handle) {
        // Nothing may reach the queues after this
        let _ = QUEUES.compare_exchange(handle.queues as usize, 0, Ordering::AcqRel, Ordering::Relaxed);
        if !handle.queues.is_null() {
            control::stop(handle.queues);
            keys::stop(handle.queues);
        }
        paste::shutdown();
        ui::stop();
        Self::wake_main_loop();
    }

    /// Waits for `wake_main_loop`. The audio library makes the main thread one that must also take window messages.
    fn pump_events(_handle: &mut Self::Handle, timeout_ms: u32) -> i32 {
        let end = Instant::now() + Duration::from_millis(timeout_ms.into());
        unsafe {
            loop {
                let left = end.saturating_duration_since(Instant::now());
                let left = u32::try_from(left.as_micros().div_ceil(1000)).unwrap_or(u32::MAX);
                let which =
                    MsgWaitForMultipleObjectsEx(Some(&[wake_event()]), left, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                // 1: a message, not the event
                if which.0 != 1 {
                    return LEDE_OK;
                }
                let mut msg = MSG::default();
                while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(&msg);
                }
            }
        }
    }

    fn prewarm() {
        // The page for tests in a browser needs no window
        if std::env::args_os().any(|a| a == "--ui-server") {
            return;
        }
        let (queues, pages) = (QUEUES.load(Ordering::Acquire), PAGES.lock().map(|p| p.clone()));
        if let (1.., Ok(pages)) = (queues, pages) {
            ui::start(queues, &pages);
        }
    }

    fn wake_main_loop() {
        let _ = unsafe { SetEvent(wake_event()) };
    }

    fn set_app_nap_active(active: bool) {
        keys::set_working(active);
    }

    fn has_active_app_observer() -> bool {
        ui::watches_front()
    }

    fn app_data_dir(app_id: &str) -> PathBuf {
        folder("LOCALAPPDATA", app_id)
    }

    fn app_cache_dir(app_id: &str) -> PathBuf {
        folder("LOCALAPPDATA", app_id).join("cache")
    }

    fn perm_status(perm_kind: i32) -> i32 {
        if perm_kind == LEDE_PERM_MIC { shell::mic_status() } else { LEDE_PERM_NOT_REQUIRED }
    }

    fn perm_request(perm_kind: i32) -> i32 {
        // Windows asks nobody: programs of this kind share one switch in Settings
        Self::perm_status(perm_kind)
    }

    fn perm_open_settings(perm_kind: i32) -> i32 {
        if perm_kind == LEDE_PERM_MIC { shell::open("ms-settings:privacy-microphone") } else { LEDE_ERR_UNSUPPORTED }
    }

    fn webview_open_studio(handle: &mut Self::Handle, width: i32, height: i32, title: &str) -> i32 {
        if !handle.windows() {
            return LEDE_ERR_INTERNAL;
        }
        let title = title.to_owned();
        ui::call(move |ui| ui.open_studio(width, height, &title)).unwrap_or(LEDE_ERR_INTERNAL)
    }

    fn webview_show_studio(_handle: &mut Self::Handle, visible: bool) -> i32 {
        ui::call(move |ui| ui.show_studio(visible)).unwrap_or(LEDE_ERR_INTERNAL)
    }

    fn webview_open_hud(handle: &mut Self::Handle, x: i32, y: i32, width: i32, height: i32) -> i32 {
        if !handle.windows() {
            return LEDE_ERR_INTERNAL;
        }
        ui::call(move |ui| ui.open_hud((x, y, width, height))).unwrap_or(LEDE_ERR_INTERNAL)
    }

    fn webview_set_hud(
        _handle: &mut Self::Handle,
        visible: bool,
        click_through: bool,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32 {
        sent(ui::post(move |ui| {
            ui.set_hud(visible, click_through, (x, y, width, height));
        }))
    }

    fn hud_set_anchor(_handle: &mut Self::Handle, anchor_mode: i32) -> i32 {
        sent(ui::post(move |ui| {
            ui.anchor_hud(anchor_mode);
        }))
    }

    fn window_action(_handle: &mut Self::Handle, action: i32) -> i32 {
        sent(ui::post(move |ui| {
            ui.window_action(action);
        }))
    }

    fn webview_send(_handle: &mut Self::Handle, target: i32, json: &str) -> i32 {
        if !ui::runs() {
            return LEDE_OK; // the page for tests in a browser
        }
        let only_visible = target & LEDE_TARGET_VISIBLE_ONLY != 0;
        let who = target & !LEDE_TARGET_VISIBLE_ONLY;
        let json = HSTRING::from(json);
        sent(ui::post(move |ui| ui.send(who != LEDE_TARGET_HUD, who != LEDE_TARGET_STUDIO, only_visible, &json)))
    }

    fn tray_init(handle: &mut Self::Handle, tooltip: &str) -> i32 {
        if !handle.windows() {
            return LEDE_ERR_INTERNAL;
        }
        let tip = tooltip.to_owned();
        sent(ui::post(move |ui| ui.tray_init(&tip)))
    }

    fn tray_set_state(_handle: &mut Self::Handle, state: i32, tooltip: &str) -> i32 {
        let tip = tooltip.to_owned();
        ui::post(move |ui| ui.tray_set(state, &tip));
        LEDE_OK
    }

    fn hotkey_start(handle: &mut Self::Handle) -> i32 {
        if handle.queues.is_null() { LEDE_ERR_INVALID_ARG } else { keys::start(handle.queues) }
    }

    fn keep_while_speaking(_handle: &mut Self::Handle, chords: &[u32]) {
        keys::keep_while_speaking(chords);
    }

    fn hold_back_chords(_handle: &mut Self::Handle, chords: &[u32]) -> u32 {
        keys::hold_back(chords);
        0 // whoever hooked the keyboard last gets them first
    }

    fn hotkey_stop(handle: &mut Self::Handle) -> i32 {
        keys::stop(handle.queues)
    }

    fn key_mode(_handle: &mut Self::Handle) -> i32 {
        LEDE_KEYS_RAW
    }

    fn key_setup(_handle: &mut Self::Handle) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn key_label(_handle: &mut Self::Handle) -> String {
        String::new()
    }

    fn control_send(cmd_id: u32) -> i32 {
        control::send(cmd_id)
    }

    fn tell(utf8_text: &str) -> i32 {
        ui::say_problem(utf8_text);
        LEDE_OK
    }

    fn inject_text(utf8_text: &str, restore_delay_ms: u32, flags: u32) -> i32 {
        paste::inject(utf8_text, restore_delay_ms, flags)
    }

    fn clipboard_set(utf8_text: &str) -> i32 {
        paste::set(utf8_text)
    }

    fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
        if out.is_null() || out_len == 0 {
            return LEDE_ERR_INVALID_ARG;
        }
        unsafe { write_c_string(&shell::active_app_json(), out, out_len) }
    }

    fn dialog_open_files(
        filter_ext: &str,
        allow_multiple: bool,
        out: *mut c_char,
        out_len: usize,
        needed_out: *mut usize,
    ) -> i32 {
        if !needed_out.is_null() {
            unsafe { *needed_out = 0 };
        }
        if out.is_null() || out_len == 0 {
            return LEDE_ERR_INVALID_ARG;
        }
        match ui::studio_window().map(|owner| shell::pick_files(owner, filter_ext, allow_multiple)) {
            Some(Ok(paths)) => shell::write_paths(&paths, out, out_len, needed_out),
            Some(Err(_)) => LEDE_ERR_INTERNAL,
            None => LEDE_ERR_UNSUPPORTED,
        }
    }

    fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
        if out.is_null() || out_len == 0 {
            return LEDE_ERR_INVALID_ARG;
        }
        match ui::studio_window().map(|owner| shell::pick_target(owner, default_name)) {
            Some(Ok(path)) => shell::write_path(path.as_deref(), out, out_len),
            Some(Err(_)) => LEDE_ERR_INTERNAL,
            None => LEDE_ERR_UNSUPPORTED,
        }
    }

    fn open_url(url: &str) -> i32 {
        shell::open(url)
    }

    fn login_item_status() -> i32 {
        shell::login_status()
    }

    fn login_item_set(enabled: bool) -> i32 {
        shell::login_set(enabled)
    }

    fn codesign_status() -> i32 {
        LEDE_CODESIGN_UNSIGNED
    }
}

/// The result of a job that the thread of the windows does later.
fn sent(posted: bool) -> i32 {
    if posted { LEDE_OK } else { LEDE_ERR_UNSUPPORTED }
}
