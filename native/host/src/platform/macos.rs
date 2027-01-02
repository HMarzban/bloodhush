//! macOS platform backend wrapping `objc/macos_{ui,audio,paste}.m` (WKWebView, non-activating
//! NSPanel HUD, NSStatusItem tray, CGEventTap global key ring, NSPasteboard transient paste,
//! NSWorkspace active app).
//! Strictly zero TCC folder scanning: stores data only in `~/Library/Application Support/<app_id>`
//! and `~/Library/Caches/<app_id>`.

use core::ffi::{c_char, c_void};
use std::ffi::CString;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use super::PlatformOps;
use crate::{LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_OK, LEDE_PLATFORM_MACOS};

unsafe extern "C" {
    fn lede_macos_init(rust_ctx: *mut c_void, ui_dir: *const c_char) -> *mut c_void;
    fn lede_macos_prewarm();
    fn lede_macos_pump_events(ptr: *mut c_void, timeout_ms: u32) -> i32;
    fn lede_macos_wake_main_loop();
    fn lede_macos_set_app_nap_active(active: i32);
    fn lede_macos_has_workspace_observer() -> i32;
    fn lede_macos_open_studio(
        ptr: *mut c_void,
        width: i32,
        height: i32,
        title: *const c_char,
    ) -> i32;
    fn lede_macos_show_studio(ptr: *mut c_void, visible: i32) -> i32;
    fn lede_macos_open_hud(ptr: *mut c_void, x: i32, y: i32, width: i32, height: i32) -> i32;
    fn lede_macos_set_hud(
        ptr: *mut c_void,
        visible: i32,
        click_through: i32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32;
    fn lede_macos_hud_set_anchor(ptr: *mut c_void, anchor_mode: i32) -> i32;
    fn lede_macos_window_action(ptr: *mut c_void, action: i32) -> i32;
    fn lede_macos_webview_send(ptr: *mut c_void, target: i32, json_utf8: *const c_char) -> i32;
    fn lede_macos_tray_init(ptr: *mut c_void, tooltip: *const c_char) -> i32;
    fn lede_macos_tray_set_state(ptr: *mut c_void, state: i32, tooltip: *const c_char) -> i32;
    fn lede_macos_hotkey_start(ptr: *mut c_void) -> i32;
    fn lede_macos_hotkey_stop(ptr: *mut c_void) -> i32;
    fn lede_macos_perm_status(perm_kind: i32) -> i32;
    fn lede_macos_perm_request(perm_kind: i32) -> i32;
    fn lede_macos_perm_open_settings(perm_kind: i32) -> i32;
    fn lede_macos_clipboard_set(utf8_text: *const c_char) -> i32;
    fn lede_macos_keep_chords(ptr: *mut c_void, speaking: bool, chords: *const u32, n: usize);
    fn lede_macos_inject_text(utf8_text: *const c_char, restore_delay_ms: u32, flags: u32) -> i32;
    fn lede_macos_active_app_json(out: *mut c_char, out_len: usize) -> i32;
    fn lede_macos_dialog_open_files(
        filter_ext: *const c_char,
        allow_multiple: i32,
        out: *mut c_char,
        out_len: usize,
        needed_out: *mut usize,
    ) -> i32;
    fn lede_macos_dialog_save_file(
        default_name: *const c_char,
        out: *mut c_char,
        out_len: usize,
    ) -> i32;
    fn lede_macos_login_item_status() -> i32;
    fn lede_macos_login_item_set(enabled: i32) -> i32;
    fn lede_macos_codesign_status() -> i32;
    fn lede_macos_shutdown(ptr: *mut c_void);
}

pub struct MacosPlatform;

pub struct PlatformHandle {
    ptr: *mut c_void,
}

impl PlatformHandle {
    pub fn empty() -> Self {
        Self {
            ptr: core::ptr::null_mut(),
        }
    }
}

impl PlatformOps for MacosPlatform {
    type Handle = PlatformHandle;

    fn platform_id() -> i32 {
        LEDE_PLATFORM_MACOS
    }

    fn init_platform(rust_ctx: *mut c_void, ui_dir: &str) -> Self::Handle {
        let c_ui = CString::new(ui_dir).unwrap_or_else(|_| CString::new("").unwrap());
        let ptr = unsafe { lede_macos_init(rust_ctx, c_ui.as_ptr()) };
        PlatformHandle { ptr }
    }

    fn shutdown_platform(handle: &mut Self::Handle) {
        if !handle.ptr.is_null() {
            unsafe { lede_macos_shutdown(handle.ptr) };
            handle.ptr = core::ptr::null_mut();
        }
    }

    fn pump_events(handle: &mut Self::Handle, timeout_ms: u32) -> i32 {
        unsafe { lede_macos_pump_events(handle.ptr, timeout_ms) }
    }

    fn prewarm() {
        unsafe { lede_macos_prewarm() }
    }

    fn wake_main_loop() {
        unsafe { lede_macos_wake_main_loop() }
    }

    fn set_app_nap_active(active: bool) {
        unsafe { lede_macos_set_app_nap_active(if active { 1 } else { 0 }) }
    }

    fn has_active_app_observer() -> bool {
        unsafe { lede_macos_has_workspace_observer() != 0 }
    }

    fn app_data_dir(app_id: &str) -> PathBuf {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        home.join("Library")
            .join("Application Support")
            .join(app_id)
    }

    fn app_cache_dir(app_id: &str) -> PathBuf {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        home.join("Library").join("Caches").join(app_id)
    }

    fn perm_status(perm_kind: i32) -> i32 {
        unsafe { lede_macos_perm_status(perm_kind) }
    }

    fn perm_request(perm_kind: i32) -> i32 {
        unsafe { lede_macos_perm_request(perm_kind) }
    }

    fn perm_open_settings(perm_kind: i32) -> i32 {
        unsafe { lede_macos_perm_open_settings(perm_kind) }
    }

    fn webview_open_studio(
        handle: &mut Self::Handle,
        width: i32,
        height: i32,
        title: &str,
    ) -> i32 {
        let Ok(c_title) = CString::new(title) else {
            return LEDE_ERR_INVALID_ARG;
        };
        unsafe { lede_macos_open_studio(handle.ptr, width, height, c_title.as_ptr()) }
    }

    fn webview_show_studio(handle: &mut Self::Handle, visible: bool) -> i32 {
        unsafe { lede_macos_show_studio(handle.ptr, if visible { 1 } else { 0 }) }
    }

    fn webview_open_hud(
        handle: &mut Self::Handle,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32 {
        unsafe { lede_macos_open_hud(handle.ptr, x, y, width, height) }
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
        unsafe {
            lede_macos_set_hud(
                handle.ptr,
                if visible { 1 } else { 0 },
                if click_through { 1 } else { 0 },
                x,
                y,
                width,
                height,
            )
        }
    }

    fn hud_set_anchor(handle: &mut Self::Handle, anchor_mode: i32) -> i32 {
        unsafe { lede_macos_hud_set_anchor(handle.ptr, anchor_mode) }
    }

    fn window_action(handle: &mut Self::Handle, action: i32) -> i32 {
        unsafe { lede_macos_window_action(handle.ptr, action) }
    }

    fn webview_send(handle: &mut Self::Handle, target: i32, json: &str) -> i32 {
        let Ok(c_json) = CString::new(json) else {
            return LEDE_ERR_INVALID_ARG;
        };
        unsafe { lede_macos_webview_send(handle.ptr, target, c_json.as_ptr()) }
    }

    fn tray_init(handle: &mut Self::Handle, tooltip: &str) -> i32 {
        let Ok(c_tip) = CString::new(tooltip) else {
            return LEDE_ERR_INVALID_ARG;
        };
        unsafe { lede_macos_tray_init(handle.ptr, c_tip.as_ptr()) }
    }

    fn tray_set_state(handle: &mut Self::Handle, state: i32, tooltip: &str) -> i32 {
        let Ok(c_tip) = CString::new(tooltip) else {
            return LEDE_ERR_INVALID_ARG;
        };
        unsafe { lede_macos_tray_set_state(handle.ptr, state, c_tip.as_ptr()) }
    }

    fn hotkey_start(handle: &mut Self::Handle) -> i32 {
        unsafe { lede_macos_hotkey_start(handle.ptr) }
    }

    fn hotkey_stop(handle: &mut Self::Handle) -> i32 {
        unsafe { lede_macos_hotkey_stop(handle.ptr) }
    }

    fn hold_back_chords(handle: &mut Self::Handle, chords: &[u32]) -> u32 {
        unsafe { lede_macos_keep_chords(handle.ptr, false, chords.as_ptr(), chords.len()) };
        0 // who else has them, macOS does not tell
    }

    fn keep_while_speaking(handle: &mut Self::Handle, chords: &[u32]) {
        unsafe { lede_macos_keep_chords(handle.ptr, true, chords.as_ptr(), chords.len()) };
    }

    fn key_mode(_handle: &mut Self::Handle) -> i32 {
        crate::LEDE_KEYS_RAW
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

    fn inject_text(utf8_text: &str, restore_delay_ms: u32, flags: u32) -> i32 {
        let Ok(c_text) = CString::new(utf8_text) else {
            return LEDE_ERR_INVALID_ARG;
        };
        unsafe { lede_macos_inject_text(c_text.as_ptr(), restore_delay_ms, flags) }
    }

    fn clipboard_set(utf8_text: &str) -> i32 {
        let Ok(c_text) = CString::new(utf8_text) else {
            return LEDE_ERR_INVALID_ARG;
        };
        unsafe { lede_macos_clipboard_set(c_text.as_ptr()) }
    }

    fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
        unsafe { lede_macos_active_app_json(out, out_len) }
    }

    fn dialog_open_files(
        filter_ext: &str,
        allow_multiple: bool,
        out: *mut c_char,
        out_len: usize,
        needed_out: *mut usize,
    ) -> i32 {
        let c_ext = CString::new(filter_ext).unwrap_or_else(|_| CString::new("").unwrap());
        unsafe {
            lede_macos_dialog_open_files(
                c_ext.as_ptr(),
                if allow_multiple { 1 } else { 0 },
                out,
                out_len,
                needed_out,
            )
        }
    }

    fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
        let c_name =
            CString::new(default_name).unwrap_or_else(|_| CString::new("transcript.txt").unwrap());
        unsafe { lede_macos_dialog_save_file(c_name.as_ptr(), out, out_len) }
    }

    fn open_url(url: &str) -> i32 {
        match Command::new("open")
            .args(["--", url])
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
        unsafe { lede_macos_login_item_status() }
    }

    fn login_item_set(enabled: bool) -> i32 {
        unsafe { lede_macos_login_item_set(if enabled { 1 } else { 0 }) }
    }

    fn codesign_status() -> i32 {
        unsafe { lede_macos_codesign_status() }
    }
}

#[cfg(test)]
mod tests {
    /// After a first yes `CGPreflightPostEventAccess` keeps saying yes on macOS 15 to 27.2, even when the user takes the
    /// permission away. The paste then went nowhere and the text was lost. Only `AXIsProcessTrusted` may decide.
    #[test]
    fn nobody_asks_the_post_event_check() {
        let calls = [include_str!("../../objc/macos_ui.m"), include_str!("../../objc/macos_paste.m"), include_str!("../../objc/macos_audio.m")]
            .map(|source| source.matches("CGPreflightPostEventAccess()").count());
        assert_eq!(calls, [0, 0, 0]);
    }

    /// Finder makes a file "Pasted ….textClipping" of a Cmd+V while no name is edited.
    #[test]
    fn no_key_is_pressed_in_finder_without_a_text_field() {
        let source = include_str!("../../objc/macos_paste.m");
        let (_, rest) = source.split_once("if (lede_finder_without_text_field(frontApp)) {").expect("the case of Finder");
        let (finder, _) = rest.split_once("\n        }").expect("its end");
        assert!(finder.contains("return LEDE_INJECT_OWN_WINDOW") && !finder.contains("lede_press_cmd_v"), "{finder}");
    }

    use core::ffi::{CStr, c_char, c_void};
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn class_getSuperclass(class: *mut c_void) -> *mut c_void;
        fn class_createInstance(class: *mut c_void, extra_bytes: usize) -> *mut c_void;
        fn class_getMethodImplementation(class: *mut c_void, name: *mut c_void) -> *const c_void;
        fn class_respondsToSelector(class: *mut c_void, name: *mut c_void) -> bool;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
    }

    fn class(name: &CStr) -> *mut c_void {
        let found = unsafe { objc_getClass(name.as_ptr()) };
        assert!(!found.is_null(), "{name:?}");
        found
    }

    /// WebKit answers `draggingUpdated:` for the page, and then macOS drops files on the Files page only.
    #[test]
    fn a_file_can_be_dropped_on_every_page() {
        let studio = class(c"LedeStudioWebView");
        for name in [c"draggingEntered:", c"draggingUpdated:", c"performDragOperation:"] {
            let (ours, webkit) = unsafe {
                let sel = sel_registerName(name.as_ptr());
                (class_getMethodImplementation(studio, sel), class_getMethodImplementation(class_getSuperclass(studio), sel))
            };
            assert_ne!(ours, webkit, "{name:?} is left to WebKit");
        }
    }

    /// The floating display takes the keys while its search field is typed in, and never otherwise: they belong to the app in
    /// front. The panel is only allocated here, so no window comes to the screen.
    #[test]
    fn the_display_takes_the_keys_only_for_a_text_field() {
        let panel_class = class(c"LedeHudPanel");
        let method = |name: &CStr| unsafe {
            let sel = sel_registerName(name.as_ptr());
            assert!(class_respondsToSelector(panel_class, sel), "{name:?}");
            (sel, class_getMethodImplementation(panel_class, sel))
        };
        let (can, can_imp) = method(c"canBecomeKeyWindow");
        let (set, set_imp) = method(c"setTyping:");
        unsafe {
            let can_become_key: extern "C" fn(*mut c_void, *mut c_void) -> bool = core::mem::transmute(can_imp);
            let set_typing: extern "C" fn(*mut c_void, *mut c_void, bool) = core::mem::transmute(set_imp);
            let panel = class_createInstance(panel_class, 0);
            assert!(!can_become_key(panel, can));
            set_typing(panel, set, true);
            assert!(can_become_key(panel, can));
            set_typing(panel, set, false);
            assert!(!can_become_key(panel, can));
        }
    }
}
