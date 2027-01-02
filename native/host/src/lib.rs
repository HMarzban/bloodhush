#![allow(unsafe_op_in_unsafe_fn)]

pub mod asr;
pub mod audio;
#[cfg(target_os = "macos")]
mod big_alloc;
pub mod download;
pub mod http_bridge;
pub mod measure;
pub mod media;
pub mod paste_policy;
pub mod platform;
pub mod recording;
pub mod rewrite;
pub mod shim;
#[cfg(any(test, not(target_os = "macos")))]
pub mod wav;

use core::ffi::{CStr, c_char};

/// What this library was built from, for `scripts/native-key.sh`. Only CI sets it.
#[used]
static BUILT_FROM: Option<&str> = option_env!("LEDE_BUILT_FROM");

/* ---- Status / result codes ---- */
pub const LEDE_OK: i32 = 0;
pub const LEDE_INJECT_CLIPBOARD_ONLY: i32 = 1;
pub const LEDE_INJECT_COPIED_ELEVATED: i32 = 2;
pub const LEDE_INJECT_COPIED_WAYLAND: i32 = 3;
pub const LEDE_INJECT_SECURE_INPUT: i32 = 5;
pub const LEDE_INJECT_TRIED: i32 = 6;
pub const LEDE_INJECT_OWN_WINDOW: i32 = 7;
pub const LEDE_INJECT_LATER: i32 = 8;

pub const LEDE_ERR_INVALID_ARG: i32 = -1;
pub const LEDE_ERR_BUF_TOO_SMALL: i32 = -2;
pub const LEDE_ERR_PERMISSION_DENIED: i32 = -3;
pub const LEDE_ERR_DEVICE_UNAVAIL: i32 = -4;
pub const LEDE_ERR_UNSUPPORTED: i32 = -5;
pub const LEDE_ERR_IO: i32 = -6;
pub const LEDE_ERR_CORRUPT: i32 = -7;
pub const LEDE_ERR_INTERNAL: i32 = -8;
pub const LEDE_ERR_NETWORK: i32 = -9;
pub const LEDE_ERR_NO_SPACE: i32 = -10;

/* ---- Inject flags ---- */
pub const LEDE_INJECT_FLAG_TERMINAL_SHIFT: u32 = 1 << 0;
pub const LEDE_INJECT_FLAG_KEEP_CLIPBOARD: u32 = 1 << 1;
pub const LEDE_INJECT_FLAG_RETURN: u32 = 1 << 2;

/* ---- Tray commands ---- */
pub const LEDE_TRAY_CMD_OPEN_STUDIO: u32 = 1;
pub const LEDE_TRAY_CMD_TOGGLE_DICTATION: u32 = 2;
pub const LEDE_TRAY_CMD_TOGGLE_HUD: u32 = 3;
pub const LEDE_TRAY_CMD_QUIT: u32 = 4;
pub const LEDE_TRAY_CMD_DICTATE_DOWN: u32 = 5;
pub const LEDE_TRAY_CMD_DICTATE_UP: u32 = 6;
pub const LEDE_TRAY_CMD_END: u32 = 7;
pub const LEDE_TRAY_CMD_LOCKED: u32 = 8;

/* ---- Who listens for the dictation key ---- */
pub const LEDE_KEYS_NONE: i32 = 0;
pub const LEDE_KEYS_RAW: i32 = 1;
pub const LEDE_KEYS_DESKTOP_HOLD: i32 = 2;
pub const LEDE_KEYS_DESKTOP_TOGGLE: i32 = 3;
pub const LEDE_KEYS_DESKTOP_SETUP: i32 = 4;

/* ---- Platform IDs ---- */
pub const LEDE_PLATFORM_MACOS: i32 = 1;
pub const LEDE_PLATFORM_LINUX: i32 = 2;
pub const LEDE_PLATFORM_WINDOWS: i32 = 3;
pub const LEDE_PLATFORM_LINUX_WAYLAND: i32 = 4;

/* ---- Permission states ---- */
pub const LEDE_PERM_MIC: i32 = 0;
pub const LEDE_PERM_UNKNOWN: i32 = 0;
pub const LEDE_PERM_GRANTED: i32 = 1;
pub const LEDE_PERM_DENIED: i32 = 2;
pub const LEDE_PERM_NOT_REQUIRED: i32 = 3;
pub const LEDE_PERM_CHOSEN_APPS: i32 = 4;

/* ---- WebView targets ---- */
pub const LEDE_TARGET_ALL: i32 = 0;
pub const LEDE_TARGET_STUDIO: i32 = 1;
pub const LEDE_TARGET_HUD: i32 = 2;
pub const LEDE_TARGET_VISIBLE_ONLY: i32 = 4;

/* ---- Microphone policies ---- */
pub const LEDE_MIC_POLICY_SYSTEM_DEFAULT: i32 = 0;
pub const LEDE_MIC_POLICY_PREFER_NON_BT: i32 = 1;
pub const LEDE_MIC_POLICY_EXPLICIT: i32 = 2;

/* ---- Audio capture states ---- */
pub const LEDE_AUDIO_STATE_STOPPED: i32 = 0;
pub const LEDE_AUDIO_STATE_CONNECTING: i32 = 1;
pub const LEDE_AUDIO_STATE_LIVE: i32 = 2;
pub const LEDE_AUDIO_STATE_STALLED: i32 = 3;

/* ---- Earcon cue IDs ---- */
pub const LEDE_EARCON_START: i32 = 1;
pub const LEDE_EARCON_COMMIT: i32 = 2;
pub const LEDE_EARCON_CANCEL: i32 = 3;
pub const LEDE_EARCON_ERROR: i32 = 4;

/* ---- Login item states ---- */
pub const LEDE_LOGIN_NOT_REGISTERED: i32 = 0;
pub const LEDE_LOGIN_ENABLED: i32 = 1;
pub const LEDE_LOGIN_REQUIRES_APPROVAL: i32 = 2;

/* ---- Codesign status ---- */
pub const LEDE_CODESIGN_UNSIGNED: i32 = 0;
pub const LEDE_CODESIGN_ADHOC: i32 = 1;
pub const LEDE_CODESIGN_DEVELOPER_ID: i32 = 2;

pub unsafe fn cstr_to_str<'a>(p: *const c_char) -> Option<&'a str> {
    if p.is_null() {
        return None;
    }
    CStr::from_ptr(p).to_str().ok()
}

pub unsafe fn write_err(msg: &str, err: *mut c_char, err_len: usize) {
    if err.is_null() || err_len == 0 {
        return;
    }
    let mut n = msg.len().min(err_len - 1);
    while !msg.is_char_boundary(n) {
        n -= 1;
    }
    core::ptr::copy_nonoverlapping(msg.as_ptr(), err as *mut u8, n);
    *err.add(n) = 0;
}

pub unsafe fn write_c_string(s: &str, out: *mut c_char, out_len: usize) -> i32 {
    if out.is_null() || out_len == 0 {
        return LEDE_ERR_INVALID_ARG;
    }
    if s.len() + 1 > out_len {
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    core::ptr::copy_nonoverlapping(s.as_ptr(), out as *mut u8, s.len());
    *out.add(s.len()) = 0;
    s.len() as i32
}

pub unsafe fn write_c_string_with_needed(
    s: &str,
    out: *mut c_char,
    out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    let needed = s.len() + 1;
    if !needed_out.is_null() {
        *needed_out = needed;
    }
    if out.is_null() || out_len < needed {
        return LEDE_ERR_BUF_TOO_SMALL;
    }
    core::ptr::copy_nonoverlapping(s.as_ptr(), out as *mut u8, s.len());
    *out.add(s.len()) = 0;
    s.len() as i32
}

pub fn push_json_str(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}
