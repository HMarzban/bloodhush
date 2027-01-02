//! Linux platform backend (tried on Ubuntu 24.04 with X11 and Wayland in virtual machines, not on a real PC).
//!
//! - `ui`: windows, pages and file dialogs with GTK 3 and WebKitGTK 4.1 (`csrc/linux_ui.c`), loaded when the first window opens.
//! - `input`: the dictation key, clipboard, paste at the cursor and the app in front.
//! - `tray`, `control`, `login`: the item beside the clock, one running copy, start at login.
//! - Storage: XDG Base Directory (`$XDG_DATA_HOME/app.bloodhush.desktop`, `$XDG_CACHE_HOME/app.bloodhush.desktop`).
//! - `--ui-server` and the command line never load GTK: their main loop waits on `WAKE_SIGNAL`.

use core::ffi::{c_char, c_void};
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

mod control;
mod input;
mod login;
mod tray;
mod ui;

use super::PlatformOps;
use crate::{
    LEDE_CODESIGN_UNSIGNED, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_ERR_UNSUPPORTED,
    LEDE_INJECT_CLIPBOARD_ONLY, LEDE_INJECT_COPIED_WAYLAND, LEDE_LOGIN_NOT_REGISTERED, LEDE_OK, LEDE_PERM_NOT_REQUIRED,
    LEDE_PLATFORM_LINUX, LEDE_PLATFORM_LINUX_WAYLAND, push_json_str, write_c_string,
    write_c_string_with_needed,
};

/// `LEDE_PERM_ACCESSIBILITY` of `lede_host.h`: may the app press Ctrl+V in others?
const PERM_ACCESSIBILITY: i32 = 1;

static WAKE_SIGNAL: OnceLock<(Mutex<bool>, Condvar)> = OnceLock::new();

fn wake_signal() -> &'static (Mutex<bool>, Condvar) {
    WAKE_SIGNAL.get_or_init(|| (Mutex::new(false), Condvar::new()))
}

pub struct LinuxPlatform;

pub struct PlatformHandle {
    _rust_ctx: *mut c_void,
    _ui_dir: String,
}

impl PlatformHandle {
    pub fn empty() -> Self {
        Self {
            _rust_ctx: core::ptr::null_mut(),
            _ui_dir: String::new(),
        }
    }
}

pub(crate) fn is_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
        || std::env::var("XDG_SESSION_TYPE")
            .ok()
            .is_some_and(|v| v.eq_ignore_ascii_case("wayland"))
}

impl PlatformOps for LinuxPlatform {
    type Handle = PlatformHandle;

    fn platform_id() -> i32 {
        if is_wayland() {
            LEDE_PLATFORM_LINUX_WAYLAND
        } else {
            LEDE_PLATFORM_LINUX
        }
    }

    fn init_platform(rust_ctx: *mut c_void, ui_dir: &str) -> Self::Handle {
        PlatformHandle {
            _rust_ctx: rust_ctx,
            _ui_dir: ui_dir.to_owned(),
        }
    }

    fn shutdown_platform(handle: &mut Self::Handle) {
        // Their threads push into the queues, so they end first
        tray::shutdown();
        control::stop();
        input::shutdown();
        ui::shutdown(handle);
        Self::wake_main_loop();
    }

    fn pump_events(_handle: &mut Self::Handle, timeout_ms: u32) -> i32 {
        if ui::pump(timeout_ms) {
            return LEDE_OK;
        }
        let (mu, cv) = wake_signal();
        if let Ok(mut woken) = mu.lock() {
            if *woken || timeout_ms == 0 {
                *woken = false;
                return LEDE_OK;
            }
            let (mut guard, _) = cv
                .wait_timeout_while(woken, Duration::from_millis(timeout_ms as u64), |w| !*w)
                .unwrap_or_else(|e| e.into_inner());
            *guard = false;
        } else if timeout_ms > 0 {
            thread::sleep(Duration::from_millis(timeout_ms as u64));
        }
        LEDE_OK
    }

    fn prewarm() {}

    fn wake_main_loop() {
        let (mu, cv) = wake_signal();
        if let Ok(mut woken) = mu.lock() {
            *woken = true;
            cv.notify_all();
        }
        ui::wake();
    }

    fn set_app_nap_active(_active: bool) {}

    fn has_active_app_observer() -> bool {
        input::has_active_app_observer()
    }

    fn app_data_dir(app_id: &str) -> PathBuf {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
            return PathBuf::from(xdg).join(app_id);
        }
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        home.join(".local").join("share").join(app_id)
    }

    fn app_cache_dir(app_id: &str) -> PathBuf {
        if let Some(xdg) = std::env::var_os("XDG_CACHE_HOME") {
            return PathBuf::from(xdg).join(app_id);
        }
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        home.join(".cache").join(app_id)
    }

    fn perm_status(perm_kind: i32) -> i32 {
        match perm_kind {
            PERM_ACCESSIBILITY => input::paste_permission(),
            _ => LEDE_PERM_NOT_REQUIRED,
        }
    }

    fn perm_request(perm_kind: i32) -> i32 {
        match perm_kind {
            PERM_ACCESSIBILITY => input::paste_ask(),
            _ => LEDE_PERM_NOT_REQUIRED,
        }
    }

    fn perm_open_settings(_perm_kind: i32) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_open_studio(
        handle: &mut Self::Handle,
        width: i32,
        height: i32,
        title: &str,
    ) -> i32 {
        ui::webview_open_studio(handle, width, height, title)
    }

    fn webview_show_studio(handle: &mut Self::Handle, visible: bool) -> i32 {
        ui::webview_show_studio(handle, visible)
    }

    fn webview_open_hud(
        handle: &mut Self::Handle,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32 {
        ui::webview_open_hud(handle, x, y, width, height)
    }

    fn webview_set_hud(
        handle: &mut Self::Handle,
        visible: bool,
        click_through: bool,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32 {
        ui::webview_set_hud(handle, visible, click_through, x, y, width, height)
    }

    fn hud_set_anchor(handle: &mut Self::Handle, anchor_mode: i32) -> i32 {
        ui::hud_set_anchor(handle, anchor_mode)
    }

    fn window_action(handle: &mut Self::Handle, action: i32) -> i32 {
        ui::window_action(handle, action)
    }

    fn webview_send(handle: &mut Self::Handle, target: i32, json: &str) -> i32 {
        ui::webview_send(handle, target, json)
    }

    fn tray_init(handle: &mut Self::Handle, tooltip: &str) -> i32 {
        tray::tray_init(handle, tooltip)
    }

    fn tray_set_state(handle: &mut Self::Handle, state: i32, tooltip: &str) -> i32 {
        tray::tray_set_state(handle, state, tooltip)
    }

    fn hotkey_start(handle: &mut Self::Handle) -> i32 {
        input::hotkey_start(handle)
    }

    fn hotkey_stop(handle: &mut Self::Handle) -> i32 {
        input::hotkey_stop(handle)
    }

    fn keep_while_speaking(_handle: &mut Self::Handle, chords: &[u32]) {
        input::keep_while_speaking(chords);
    }

    fn hold_back_chords(_handle: &mut Self::Handle, chords: &[u32]) -> u32 {
        input::hold_back_chords(chords)
    }

    fn clipboard_set(utf8_text: &str) -> i32 {
        input::clipboard_set(utf8_text)
    }

    fn key_mode(handle: &mut Self::Handle) -> i32 {
        input::key_mode(handle)
    }

    fn key_setup(handle: &mut Self::Handle) -> i32 {
        input::key_setup(handle)
    }

    fn key_remove() -> i32 {
        input::key_remove()
    }

    fn key_label(handle: &mut Self::Handle) -> String {
        input::key_label(handle)
    }

    fn control_send(cmd_id: u32) -> i32 {
        control::control_send(cmd_id)
    }

    fn tell(text: &str) -> i32 {
        ui::tell(text)
    }
    fn inject_text(utf8_text: &str, restore_delay_ms: u32, flags: u32) -> i32 {
        input::inject_text(utf8_text, restore_delay_ms, flags)
    }

    fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
        input::active_app_json(out, out_len)
    }

    fn dialog_open_files(
        filter_ext: &str,
        allow_multiple: bool,
        out: *mut c_char,
        out_len: usize,
        needed_out: *mut usize,
    ) -> i32 {
        ui::dialog_open_files(filter_ext, allow_multiple, out, out_len, needed_out)
    }

    fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
        ui::dialog_save_file(default_name, out, out_len)
    }

    fn open_url(url: &str) -> i32 {
        if !url.starts_with(concat!("http:", "/", "/")) {
            return LEDE_ERR_INVALID_ARG;
        }
        match Command::new("xdg-open")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(_) => LEDE_OK,
            Err(_) => LEDE_ERR_IO,
        }
    }

    fn login_item_status() -> i32 {
        login::login_item_status()
    }

    fn login_item_set(enabled: bool) -> i32 {
        login::login_item_set(enabled)
    }

    fn codesign_status() -> i32 {
        LEDE_CODESIGN_UNSIGNED
    }
}

