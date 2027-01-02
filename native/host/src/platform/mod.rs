//! Cross-platform OS dispatch via static `PlatformOps` trait:
//! - macOS (`macos.rs` + `objc/macos_{ui,audio,paste}.m`): empirically verified on Apple Silicon (arm64-apple-darwin).
//! - Linux (`linux.rs`): CI-targeted X11/Wayland/XDG implementation (pending real Linux HW verification).
//! - Windows (`windows.rs`): CI-targeted Win32/APPDATA implementation (pending real Windows HW verification).

use core::ffi::{c_char, c_void};
use std::path::PathBuf;

pub trait PlatformOps {
    type Handle;

    fn platform_id() -> i32;
    fn init_platform(rust_ctx: *mut c_void, ui_dir: &str) -> Self::Handle;
    fn shutdown_platform(handle: &mut Self::Handle);
    fn pump_events(handle: &mut Self::Handle, timeout_ms: u32) -> i32;
    /// Contacts slow system services on worker threads so later calls do not wait for them.
    fn prewarm();
    fn wake_main_loop();
    fn set_app_nap_active(active: bool);
    fn has_active_app_observer() -> bool;
    fn app_data_dir(app_id: &str) -> PathBuf;
    fn app_cache_dir(app_id: &str) -> PathBuf;
    fn perm_status(perm_kind: i32) -> i32;
    fn perm_request(perm_kind: i32) -> i32;
    fn perm_open_settings(perm_kind: i32) -> i32;
    fn webview_open_studio(
        handle: &mut Self::Handle,
        width: i32,
        height: i32,
        title: &str,
    ) -> i32;
    fn webview_show_studio(handle: &mut Self::Handle, visible: bool) -> i32;
    fn webview_open_hud(
        handle: &mut Self::Handle,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32;
    fn webview_set_hud(
        handle: &mut Self::Handle,
        visible: bool,
        click_through: bool,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
    ) -> i32;
    fn hud_set_anchor(handle: &mut Self::Handle, anchor_mode: i32) -> i32;
    fn window_action(handle: &mut Self::Handle, action: i32) -> i32;
    fn webview_send(handle: &mut Self::Handle, target: i32, json: &str) -> i32;
    fn tray_init(handle: &mut Self::Handle, tooltip: &str) -> i32;
    fn tray_set_state(handle: &mut Self::Handle, state: i32, tooltip: &str) -> i32;
    fn hotkey_start(handle: &mut Self::Handle) -> i32;
    fn hotkey_stop(handle: &mut Self::Handle) -> i32;
    /// The chords that are not for the app in front as well. Only where the listener is in the way of the keys.
    /// Returns a bit for each that another program has already.
    fn hold_back_chords(handle: &mut Self::Handle, chords: &[u32]) -> u32;
    /// The keys that end a recording, ours alone until the next list.
    fn keep_while_speaking(handle: &mut Self::Handle, chords: &[u32]);
    /// `LEDE_KEYS_*`: who listens for the dictation key while another app is in front.
    fn key_mode(handle: &mut Self::Handle) -> i32;
    fn key_setup(handle: &mut Self::Handle) -> i32;
    /// Takes back what the desktop keeps of `key_setup`, also when the app is gone.
    fn key_remove() -> i32 {
        crate::LEDE_ERR_UNSUPPORTED
    }
    fn key_label(handle: &mut Self::Handle) -> String;
    /// Hands a tray command to the copy of the app that already runs for this user.
    fn control_send(cmd_id: u32) -> i32;
    /// Shows a sentence in a small window before the app has one, and prints nothing.
    fn tell(_utf8_text: &str) -> i32 {
        crate::LEDE_ERR_UNSUPPORTED
    }
    fn inject_text(utf8_text: &str, restore_delay_ms: u32, flags: u32) -> i32;
    fn clipboard_set(utf8_text: &str) -> i32;
    fn active_app_json(out: *mut c_char, out_len: usize) -> i32;
    fn dialog_open_files(
        filter_ext: &str,
        allow_multiple: bool,
        out: *mut c_char,
        out_len: usize,
        needed_out: *mut usize,
    ) -> i32;
    fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32;
    fn open_url(url: &str) -> i32;
    fn login_item_status() -> i32;
    fn login_item_set(enabled: bool) -> i32;
    fn codesign_status() -> i32;
}

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub type CurrentPlatform = macos::MacosPlatform;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub type CurrentPlatform = linux::LinuxPlatform;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub type CurrentPlatform = windows::WindowsPlatform;

pub type PlatformHandle = <CurrentPlatform as PlatformOps>::Handle;

pub fn platform_id() -> i32 {
    <CurrentPlatform as PlatformOps>::platform_id()
}
pub fn init_platform(rust_ctx: *mut c_void, ui_dir: &str) -> PlatformHandle {
    <CurrentPlatform as PlatformOps>::init_platform(rust_ctx, ui_dir)
}
pub fn shutdown_platform(handle: &mut PlatformHandle) {
    <CurrentPlatform as PlatformOps>::shutdown_platform(handle)
}
pub fn pump_events(handle: &mut PlatformHandle, timeout_ms: u32) -> i32 {
    <CurrentPlatform as PlatformOps>::pump_events(handle, timeout_ms)
}
pub fn prewarm() {
    <CurrentPlatform as PlatformOps>::prewarm()
}
pub fn wake_main_loop() {
    <CurrentPlatform as PlatformOps>::wake_main_loop()
}
pub fn set_app_nap_active(active: bool) {
    <CurrentPlatform as PlatformOps>::set_app_nap_active(active)
}
pub fn has_active_app_observer() -> bool {
    <CurrentPlatform as PlatformOps>::has_active_app_observer()
}
pub fn app_data_dir(app_id: &str) -> PathBuf {
    <CurrentPlatform as PlatformOps>::app_data_dir(app_id)
}
pub fn app_cache_dir(app_id: &str) -> PathBuf {
    <CurrentPlatform as PlatformOps>::app_cache_dir(app_id)
}
pub fn perm_status(perm_kind: i32) -> i32 {
    <CurrentPlatform as PlatformOps>::perm_status(perm_kind)
}
pub fn perm_request(perm_kind: i32) -> i32 {
    <CurrentPlatform as PlatformOps>::perm_request(perm_kind)
}
pub fn perm_open_settings(perm_kind: i32) -> i32 {
    <CurrentPlatform as PlatformOps>::perm_open_settings(perm_kind)
}
pub fn webview_open_studio(
    handle: &mut PlatformHandle,
    width: i32,
    height: i32,
    title: &str,
) -> i32 {
    <CurrentPlatform as PlatformOps>::webview_open_studio(handle, width, height, title)
}
pub fn webview_show_studio(handle: &mut PlatformHandle, visible: bool) -> i32 {
    <CurrentPlatform as PlatformOps>::webview_show_studio(handle, visible)
}
pub fn webview_open_hud(
    handle: &mut PlatformHandle,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> i32 {
    <CurrentPlatform as PlatformOps>::webview_open_hud(handle, x, y, width, height)
}
pub fn webview_set_hud(
    handle: &mut PlatformHandle,
    visible: bool,
    click_through: bool,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> i32 {
    <CurrentPlatform as PlatformOps>::webview_set_hud(
        handle,
        visible,
        click_through,
        x,
        y,
        width,
        height,
    )
}
pub fn hud_set_anchor(handle: &mut PlatformHandle, anchor_mode: i32) -> i32 {
    <CurrentPlatform as PlatformOps>::hud_set_anchor(handle, anchor_mode)
}
pub fn window_action(handle: &mut PlatformHandle, action: i32) -> i32 {
    <CurrentPlatform as PlatformOps>::window_action(handle, action)
}
pub fn webview_send(handle: &mut PlatformHandle, target: i32, json: &str) -> i32 {
    <CurrentPlatform as PlatformOps>::webview_send(handle, target, json)
}
pub fn tray_init(handle: &mut PlatformHandle, tooltip: &str) -> i32 {
    <CurrentPlatform as PlatformOps>::tray_init(handle, tooltip)
}
pub fn tray_set_state(handle: &mut PlatformHandle, state: i32, tooltip: &str) -> i32 {
    <CurrentPlatform as PlatformOps>::tray_set_state(handle, state, tooltip)
}
pub fn hotkey_start(handle: &mut PlatformHandle) -> i32 {
    <CurrentPlatform as PlatformOps>::hotkey_start(handle)
}
pub fn hotkey_stop(handle: &mut PlatformHandle) -> i32 {
    <CurrentPlatform as PlatformOps>::hotkey_stop(handle)
}
pub fn hold_back_chords(handle: &mut PlatformHandle, chords: &[u32]) -> u32 {
    <CurrentPlatform as PlatformOps>::hold_back_chords(handle, chords)
}
pub fn keep_while_speaking(handle: &mut PlatformHandle, chords: &[u32]) {
    <CurrentPlatform as PlatformOps>::keep_while_speaking(handle, chords)
}
pub fn key_mode(handle: &mut PlatformHandle) -> i32 {
    <CurrentPlatform as PlatformOps>::key_mode(handle)
}
pub fn key_setup(handle: &mut PlatformHandle) -> i32 {
    <CurrentPlatform as PlatformOps>::key_setup(handle)
}
pub fn key_remove() -> i32 {
    <CurrentPlatform as PlatformOps>::key_remove()
}
pub fn key_label(handle: &mut PlatformHandle) -> String {
    <CurrentPlatform as PlatformOps>::key_label(handle)
}
pub fn control_send(cmd_id: u32) -> i32 {
    <CurrentPlatform as PlatformOps>::control_send(cmd_id)
}
pub fn tell(utf8_text: &str) -> i32 {
    <CurrentPlatform as PlatformOps>::tell(utf8_text)
}
pub fn inject_text(utf8_text: &str, restore_delay_ms: u32, flags: u32) -> i32 {
    <CurrentPlatform as PlatformOps>::inject_text(utf8_text, restore_delay_ms, flags)
}
pub fn clipboard_set(utf8_text: &str) -> i32 {
    <CurrentPlatform as PlatformOps>::clipboard_set(utf8_text)
}
pub fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
    <CurrentPlatform as PlatformOps>::active_app_json(out, out_len)
}
pub fn dialog_open_files(
    filter_ext: &str,
    allow_multiple: bool,
    out: *mut c_char,
    out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    <CurrentPlatform as PlatformOps>::dialog_open_files(
        filter_ext,
        allow_multiple,
        out,
        out_len,
        needed_out,
    )
}
pub fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
    <CurrentPlatform as PlatformOps>::dialog_save_file(default_name, out, out_len)
}
pub fn open_url(url: &str) -> i32 {
    <CurrentPlatform as PlatformOps>::open_url(url)
}
pub fn login_item_status() -> i32 {
    <CurrentPlatform as PlatformOps>::login_item_status()
}
pub fn login_item_set(enabled: bool) -> i32 {
    <CurrentPlatform as PlatformOps>::login_item_set(enabled)
}
pub fn codesign_status() -> i32 {
    <CurrentPlatform as PlatformOps>::codesign_status()
}
