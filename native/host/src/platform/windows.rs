//! Windows platform backend (CI-targeted; UNVERIFIED on real Windows hardware until tested on Win10/11).
//!
//! Design:
//! - Storage: `%APPDATA%\<app_id>` (data/DB/config) and `%LOCALAPPDATA%\<app_id>\cache` (downloads/models).
//! - Win32 integration targets: WebView2 (`ICoreWebView2`), `Shell_NotifyIconW` tray,
//!   `SetWindowsHookExW(WH_KEYBOARD_LL)` key ring, `SendInput` Ctrl+V with `GetClipboardSequenceNumber`
//!   + `ExcludeClipboardContentFromMonitorProcessing` transient marker + UIPI elevation check,
//!   and `GetForegroundWindow` + `QueryFullProcessImageNameW` active-app metadata.

use core::ffi::{c_char, c_void};
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use super::PlatformOps;
use crate::{
    LEDE_CODESIGN_UNSIGNED, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_ERR_UNSUPPORTED,
    LEDE_INJECT_CLIPBOARD_ONLY, LEDE_LOGIN_NOT_REGISTERED, LEDE_OK, LEDE_PERM_NOT_REQUIRED,
    LEDE_PLATFORM_WINDOWS, write_c_string,
};

static WAKE_SIGNAL: OnceLock<(Mutex<bool>, Condvar)> = OnceLock::new();

fn wake_signal() -> &'static (Mutex<bool>, Condvar) {
    WAKE_SIGNAL.get_or_init(|| (Mutex::new(false), Condvar::new()))
}

pub struct WindowsPlatform;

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

impl PlatformOps for WindowsPlatform {
    type Handle = PlatformHandle;

    fn platform_id() -> i32 {
        LEDE_PLATFORM_WINDOWS
    }

    fn init_platform(rust_ctx: *mut c_void, ui_dir: &str) -> Self::Handle {
        PlatformHandle {
            _rust_ctx: rust_ctx,
            _ui_dir: ui_dir.to_owned(),
        }
    }

    fn shutdown_platform(_handle: &mut Self::Handle) {
        Self::wake_main_loop();
    }

    fn pump_events(_handle: &mut Self::Handle, timeout_ms: u32) -> i32 {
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
    }

    fn set_app_nap_active(_active: bool) {}

    fn has_active_app_observer() -> bool {
        false
    }

    fn app_data_dir(app_id: &str) -> PathBuf {
        std::env::var_os("APPDATA")
            .or_else(|| std::env::var_os("LOCALAPPDATA"))
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(app_id)
    }

    fn app_cache_dir(app_id: &str) -> PathBuf {
        std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("TEMP"))
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(app_id)
            .join("cache")
    }

    fn perm_status(_perm_kind: i32) -> i32 {
        LEDE_PERM_NOT_REQUIRED
    }

    fn perm_request(_perm_kind: i32) -> i32 {
        LEDE_PERM_NOT_REQUIRED
    }

    fn perm_open_settings(perm_kind: i32) -> i32 {
        if perm_kind == 0 {
            return match Command::new("rundll32")
                .args(["url.dll,FileProtocolHandler", "ms-settings:privacy-microphone"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(_) => LEDE_OK,
                Err(_) => LEDE_ERR_IO,
            };
        }
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_open_studio(
        _handle: &mut Self::Handle,
        _width: i32,
        _height: i32,
        _title: &str,
    ) -> i32 {
        // CI-targeted WebView2 hook; falls back to HTTP bridge when running without WebView2Loader.
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_show_studio(_handle: &mut Self::Handle, _visible: bool) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_open_hud(
        _handle: &mut Self::Handle,
        _x: i32,
        _y: i32,
        _width: i32,
        _height: i32,
    ) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_set_hud(
        _handle: &mut Self::Handle,
        _visible: bool,
        _click_through: bool,
        _x: i32,
        _y: i32,
        _width: i32,
        _height: i32,
    ) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn hud_set_anchor(_handle: &mut Self::Handle, _anchor_mode: i32) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn window_action(_handle: &mut Self::Handle, _action: i32) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_send(_handle: &mut Self::Handle, _target: i32, _json: &str) -> i32 {
        LEDE_OK
    }

    fn tray_init(_handle: &mut Self::Handle, _tooltip: &str) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn tray_set_state(_handle: &mut Self::Handle, _state: i32, _tooltip: &str) -> i32 {
        LEDE_OK
    }

    fn hotkey_start(_handle: &mut Self::Handle) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn hotkey_stop(_handle: &mut Self::Handle) -> i32 {
        LEDE_OK
    }

    fn clipboard_set(utf8_text: &str) -> i32 {
        if let Ok(mut child) = Command::new("clip")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(utf8_text.as_bytes());
            }
            if child.wait().map(|s| s.success()).unwrap_or(false) {
                return LEDE_OK;
            }
        }
        LEDE_ERR_UNSUPPORTED
    }

    fn key_mode(_handle: &mut Self::Handle) -> i32 {
        crate::LEDE_KEYS_NONE
    }

    fn key_setup(_handle: &mut Self::Handle) -> i32 {
        crate::LEDE_ERR_UNSUPPORTED
    }

    fn key_label(_handle: &mut Self::Handle) -> String {
        String::new()
    }

    fn control_send(_cmd_id: u32) -> i32 {
        crate::LEDE_ERR_UNSUPPORTED
    }

    fn inject_text(utf8_text: &str, _restore_delay_ms: u32, _flags: u32) -> i32 {
        if Self::clipboard_set(utf8_text) == LEDE_OK {
            LEDE_INJECT_CLIPBOARD_ONLY
        } else {
            LEDE_ERR_UNSUPPORTED
        }
    }

    fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
        if out.is_null() || out_len == 0 {
            return LEDE_ERR_INVALID_ARG;
        }
        let json = r#"{"bundle_id":"","app_name":"","pid":0,"window_title":""}"#;
        unsafe { write_c_string(json, out, out_len) }
    }

    fn dialog_open_files(
        _filter_ext: &str,
        _allow_multiple: bool,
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
        LEDE_ERR_UNSUPPORTED
    }

    fn dialog_save_file(_default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
        if out.is_null() || out_len == 0 {
            return LEDE_ERR_INVALID_ARG;
        }
        LEDE_ERR_UNSUPPORTED
    }

    fn open_url(url: &str) -> i32 {
        match Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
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
        LEDE_LOGIN_NOT_REGISTERED
    }

    fn login_item_set(_enabled: bool) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn codesign_status() -> i32 {
        LEDE_CODESIGN_UNSIGNED
    }
}
