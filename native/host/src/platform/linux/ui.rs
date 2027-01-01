//! Windows of the app: the Studio, the floating display (HUD) and the file dialogs.

use super::*;

unsafe extern "C" {
    fn lede_linux_pump(timeout_ms: u32) -> i32;
    fn lede_linux_wake();
}

/// Runs GTK's main loop. False while there is no window system: then the caller waits in its own way.
pub fn pump(timeout_ms: u32) -> bool {
    unsafe { lede_linux_pump(timeout_ms) == 0 }
}

/// Ends the wait in `pump`. From any thread.
pub fn wake() {
    unsafe { lede_linux_wake() }
}

pub fn shutdown(_handle: &mut PlatformHandle) {}

fn sanitize_filter_exts(filter_ext: &str) -> Vec<String> {
    filter_ext
        .split([',', ';', ' '])
        .map(|s| s.trim().trim_start_matches('.').trim_start_matches("*."))
        .filter(|s| !s.is_empty() && s.len() <= 16 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(|s| format!("*.{}", s.to_ascii_lowercase()))
        .collect()
}

pub fn webview_open_studio(
    _handle: &mut PlatformHandle,
    _width: i32,
    _height: i32,
    _title: &str,
) -> i32 {
    // CI-targeted WebKitGTK integration hook; use HTTP bridge when running headless/without GTK.
    LEDE_ERR_UNSUPPORTED
}

pub fn webview_show_studio(_handle: &mut PlatformHandle, _visible: bool) -> i32 {
    LEDE_ERR_UNSUPPORTED
}

pub fn webview_open_hud(
    _handle: &mut PlatformHandle,
    _x: i32,
    _y: i32,
    _width: i32,
    _height: i32,
) -> i32 {
    LEDE_ERR_UNSUPPORTED
}

pub fn webview_set_hud(
    _handle: &mut PlatformHandle,
    _visible: bool,
    _click_through: bool,
    _x: i32,
    _y: i32,
    _width: i32,
    _height: i32,
) -> i32 {
    LEDE_ERR_UNSUPPORTED
}

pub fn hud_set_anchor(_handle: &mut PlatformHandle, _anchor_mode: i32) -> i32 {
    LEDE_ERR_UNSUPPORTED
}

pub fn window_action(_handle: &mut PlatformHandle, _action: i32) -> i32 {
    LEDE_ERR_UNSUPPORTED
}

pub fn webview_send(_handle: &mut PlatformHandle, _target: i32, _json: &str) -> i32 {
    LEDE_OK
}

pub fn dialog_open_files(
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

pub fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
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
