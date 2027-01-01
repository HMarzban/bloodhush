//! Linux platform backend (tried on Ubuntu 24.04 with X11 and Wayland in a virtual machine, not on a real PC).
//!
//! Design:
//! - Storage: strict XDG Base Directory (`$XDG_DATA_HOME/bloodhush`, `$XDG_CACHE_HOME/bloodhush`).
//! - Display server awareness: detects `$WAYLAND_DISPLAY` vs `$DISPLAY`.
//! - Clipboard: `wl-copy` on Wayland, `xclip`/`xsel` on X11. The text stays there and the person pastes it.
//! - Active app: queries X11 `_NET_ACTIVE_WINDOW` via `xprop` when on X11; degrades cleanly on Wayland.
//! - WebView/Tray/Hotkeys: none. The app is a page in the browser (`lede_shim_http_start`), without a global key.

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
    LEDE_INJECT_CLIPBOARD_ONLY, LEDE_INJECT_COPIED_WAYLAND, LEDE_LOGIN_NOT_REGISTERED, LEDE_OK, LEDE_PERM_NOT_REQUIRED,
    LEDE_PLATFORM_LINUX, LEDE_PLATFORM_LINUX_WAYLAND, push_json_str, write_c_string,
    write_c_string_with_needed,
};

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

fn is_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
        || std::env::var("XDG_SESSION_TYPE")
            .ok()
            .is_some_and(|v| v.eq_ignore_ascii_case("wayland"))
}

fn sanitize_filter_exts(filter_ext: &str) -> Vec<String> {
    filter_ext
        .split([',', ';', ' '])
        .map(|s| s.trim().trim_start_matches('.').trim_start_matches("*."))
        .filter(|s| !s.is_empty() && s.len() <= 16 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(|s| format!("*.{}", s.to_ascii_lowercase()))
        .collect()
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

    fn perm_status(_perm_kind: i32) -> i32 {
        LEDE_PERM_NOT_REQUIRED
    }

    fn perm_request(_perm_kind: i32) -> i32 {
        LEDE_PERM_NOT_REQUIRED
    }

    fn perm_open_settings(_perm_kind: i32) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn webview_open_studio(
        _handle: &mut Self::Handle,
        _width: i32,
        _height: i32,
        _title: &str,
    ) -> i32 {
        // CI-targeted WebKitGTK integration hook; use HTTP bridge when running headless/without GTK.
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
        // XInput2 / XDG GlobalShortcuts portal integration target; never silently probes /dev/input.
        LEDE_ERR_UNSUPPORTED
    }

    fn hotkey_stop(_handle: &mut Self::Handle) -> i32 {
        LEDE_OK
    }

    fn clipboard_set(utf8_text: &str) -> i32 {
        let candidates: &[(&str, &[&str])] = if is_wayland() {
            &[("wl-copy", &[]), ("xclip", &["-selection", "clipboard"])]
        } else {
            &[
                ("xclip", &["-selection", "clipboard"]),
                ("xsel", &["--clipboard", "--input"]),
            ]
        };
        for (bin, args) in candidates {
            if let Ok(mut child) = Command::new(bin)
                .args(*args)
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
        }
        LEDE_ERR_IO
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

    /// Copies and leaves the text on the clipboard. The app lives in a browser page and has no global key here,
    /// so the browser is in front when a dictation ends: a pressed Ctrl+V would land in it, and restoring the
    /// old clipboard afterwards would lose the text.
    fn inject_text(utf8_text: &str, _restore_delay_ms: u32, _flags: u32) -> i32 {
        if Self::clipboard_set(utf8_text) != LEDE_OK {
            LEDE_ERR_IO
        } else if is_wayland() {
            LEDE_INJECT_COPIED_WAYLAND
        } else {
            LEDE_INJECT_CLIPBOARD_ONLY
        }
    }

    fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
        let mut wm_class = String::new();
        let mut title = String::new();
        if !is_wayland()
            && let Ok(root) = Command::new("xprop")
                .args(["-root", "_NET_ACTIVE_WINDOW"])
                .output()
            && root.status.success()
        {
            let s = String::from_utf8_lossy(&root.stdout);
            if let Some(wid) = s.split_whitespace().last()
                && wid.starts_with("0x")
                && let Ok(props) = Command::new("xprop")
                    .args(["-id", wid, "WM_CLASS", "_NET_WM_NAME"])
                    .output()
                && props.status.success()
            {
                for line in String::from_utf8_lossy(&props.stdout).lines() {
                    if line.starts_with("WM_CLASS")
                        && let Some((_, rhs)) = line.split_once('=')
                    {
                        wm_class = rhs.trim().trim_matches('"').to_owned();
                    } else if line.starts_with("_NET_WM_NAME")
                        && let Some((_, rhs)) = line.split_once('=')
                    {
                        title = rhs.trim().trim_matches('"').to_owned();
                    }
                }
            }
        }
        let mut json = String::from("{\"bundle_id\":");
        push_json_str(&mut json, &wm_class);
        json.push_str(",\"app_name\":");
        push_json_str(&mut json, &wm_class);
        json.push_str(",\"pid\":0,\"window_title\":");
        push_json_str(&mut json, &title);
        json.push('}');
        unsafe { write_c_string(&json, out, out_len) }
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
        let patterns = sanitize_filter_exts(filter_ext);

        let mut zenity = Command::new("zenity");
        zenity.arg("--file-selection");
        if allow_multiple {
            zenity.args(["--multiple", "--separator=\n"]);
        }
        if !patterns.is_empty() {
            zenity.arg(format!("--file-filter=Supported files | {}", patterns.join(" ")));
        }
        if let Ok(res) = zenity.stderr(Stdio::null()).output() {
            if !res.status.success() {
                return 0;
            }
            let path = String::from_utf8_lossy(&res.stdout).trim().to_owned();
            if path.is_empty() {
                return 0;
            }
            return unsafe { write_c_string_with_needed(&path, out, out_len, needed_out) };
        }

        let mut kdialog = Command::new("kdialog");
        kdialog.args(["--getopenfilename", "."]);
        if allow_multiple {
            kdialog.args(["--multiple", "--separate-output"]);
        }
        if !patterns.is_empty() {
            kdialog.arg(format!("{} | Supported files", patterns.join(" ")));
        }
        if let Ok(res) = kdialog.stderr(Stdio::null()).output() {
            if !res.status.success() {
                return 0;
            }
            let path = String::from_utf8_lossy(&res.stdout).trim().to_owned();
            if path.is_empty() {
                return 0;
            }
            return unsafe { write_c_string_with_needed(&path, out, out_len, needed_out) };
        }

        LEDE_ERR_UNSUPPORTED
    }

    fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
        if out.is_null() || out_len == 0 {
            return LEDE_ERR_INVALID_ARG;
        }
        let safe_name = if default_name.is_empty() {
            "transcript.txt"
        } else {
            default_name
        };

        let filename_arg = format!("--filename={safe_name}");
        if let Ok(res) = Command::new("zenity")
            .args([
                "--file-selection",
                "--save",
                "--confirm-overwrite",
                filename_arg.as_str(),
            ])
            .stderr(Stdio::null())
            .output()
        {
            if !res.status.success() {
                return 0;
            }
            let path = String::from_utf8_lossy(&res.stdout).trim().to_owned();
            if path.is_empty() {
                return 0;
            }
            return unsafe { write_c_string(&path, out, out_len) };
        }

        let kdialog_name = if safe_name.starts_with('-') {
            format!("./{safe_name}")
        } else {
            safe_name.to_owned()
        };
        if let Ok(res) = Command::new("kdialog")
            .args(["--getsavefilename", kdialog_name.as_str()])
            .stderr(Stdio::null())
            .output()
        {
            if !res.status.success() {
                return 0;
            }
            let path = String::from_utf8_lossy(&res.stdout).trim().to_owned();
            if path.is_empty() {
                return 0;
            }
            return unsafe { write_c_string(&path, out, out_len) };
        }

        LEDE_ERR_UNSUPPORTED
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
        LEDE_LOGIN_NOT_REGISTERED
    }

    fn login_item_set(_enabled: bool) -> i32 {
        LEDE_ERR_UNSUPPORTED
    }

    fn codesign_status() -> i32 {
        LEDE_CODESIGN_UNSIGNED
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    const LOG: &str = "BLOODHUSH_TEST_LOG";

    /// Runs only as the child of the test below, which gives it a PATH with stand-ins for the clipboard tools.
    #[test]
    fn copy_as_child() {
        if std::env::var_os(LOG).is_some() {
            assert_eq!(LinuxPlatform::inject_text("my words", 1, 0), LEDE_INJECT_CLIPBOARD_ONLY);
            thread::sleep(Duration::from_millis(400)); // time for a restore that must not come
        }
    }

    #[test]
    fn the_text_is_copied_once_and_no_key_is_pressed() {
        let dir = std::env::temp_dir().join(format!("bloodhush-copy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for tool in ["xclip", "xsel", "xdotool"] {
            let script = format!("#!/bin/sh\necho \"{tool} $*: $(cat)\" >> \"${LOG}\"\n");
            std::fs::write(dir.join(tool), script).unwrap();
            std::fs::set_permissions(dir.join(tool), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let log = dir.join("log");
        let status = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "platform::linux::tests::copy_as_child"])
            .env("PATH", format!("{}:/usr/bin:/bin", dir.display()))
            .env(LOG, &log)
            .env_remove("WAYLAND_DISPLAY")
            .env_remove("XDG_SESSION_TYPE")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .status()
            .unwrap();
        let calls = std::fs::read_to_string(&log).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(status.success());
        assert_eq!(calls, "xclip -selection clipboard: my words\n");
    }

    const DEAF: &str = "BLOODHUSH_TEST_DEAF_CLIPBOARD";

    /// Runs only as the child of the next test: like the app, whose `main` is not Rust's, it starts with the default SIGPIPE.
    #[test]
    fn copy_to_a_tool_that_ends_at_once() {
        let Some(careful) = std::env::var_os(DEAF) else { return };
        unsafe extern "C" {
            fn signal(signum: i32, handler: usize) -> usize;
        }
        unsafe { signal(13, 0) };
        if careful == "1" {
            crate::shim::ignore_sigpipe();
        }
        // more than a pipe holds, so the write is sure to meet the closed end
        assert_ne!(LinuxPlatform::clipboard_set(&"my words ".repeat(40_000)), LEDE_OK);
    }

    #[test]
    fn a_clipboard_tool_that_ends_at_once_does_not_end_the_app() {
        use std::os::unix::process::ExitStatusExt;
        let dir = std::env::temp_dir().join(format!("bloodhush-deaf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for tool in ["xclip", "xsel"] {
            std::fs::write(dir.join(tool), "#!/bin/sh\nexit 1\n").unwrap();
            std::fs::set_permissions(dir.join(tool), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let run = |careful: &str| {
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "platform::linux::tests::copy_to_a_tool_that_ends_at_once"])
                .env("PATH", format!("{}:/usr/bin:/bin", dir.display()))
                .env(DEAF, careful)
                .env_remove("WAYLAND_DISPLAY")
                .env_remove("XDG_SESSION_TYPE")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .status()
                .unwrap()
        };
        let (before, now) = (run("0"), run("1"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(before.signal(), Some(13), "this is what ended the app");
        assert!(now.success());
    }
}
