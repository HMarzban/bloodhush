//! The item beside the clock (`csrc/linux_tray.c`).

use std::ffi::{CStr, CString};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};

use super::*;
use crate::shim::{ShimQueues, lede_internal_push_tray_cmd};

unsafe extern "C" {
    fn lede_linux_tray_start() -> i32;
    fn lede_linux_tray_set(state: i32, tip: *const c_char) -> i32;
    fn lede_linux_tray_shown() -> i32;
    fn lede_linux_tray_note_hidden();
    fn lede_linux_tray_stop() -> i32;
}

/// A counted reference to the queues while the tray's thread may push into them.
static QUEUES: AtomicPtr<ShimQueues> = AtomicPtr::new(core::ptr::null_mut());
static HIDDEN_NOTED: AtomicBool = AtomicBool::new(false);

/// Returns at once: the desktop is asked on the tray's own thread. Without a desktop that shows such items nothing appears,
/// and the item comes as soon as one does.
pub fn tray_init(handle: &mut PlatformHandle, tooltip: &str) -> i32 {
    let queues = handle._rust_ctx as *mut ShimQueues;
    if queues.is_null() {
        return LEDE_ERR_INVALID_ARG;
    }
    control::start(queues.cast());
    if QUEUES.load(Ordering::Acquire).is_null() {
        // SAFETY: made by `Arc::into_raw` in `lede_shim_init`, which keeps its own count until after the shutdown
        unsafe { Arc::increment_strong_count(queues.cast_const()) };
        QUEUES.store(queues, Ordering::Release);
    }
    login::repair();
    tray_set_state(handle, 0, tooltip);
    unsafe { lede_linux_tray_start() }
}

pub fn tray_set_state(_handle: &mut PlatformHandle, state: i32, tooltip: &str) -> i32 {
    let tip = CString::new(tooltip).unwrap_or_default();
    unsafe { lede_linux_tray_set(state, tip.as_ptr()) }
}

/// The person closed the window while the app goes on. Where no item is shown, a notification says once how to get it back.
pub fn window_hidden() {
    if !HIDDEN_NOTED.load(Ordering::Relaxed) && unsafe { lede_linux_tray_shown() } == 0 {
        HIDDEN_NOTED.store(true, Ordering::Relaxed);
        unsafe { lede_linux_tray_note_hidden() };
    }
}

pub fn shutdown() {
    if unsafe { lede_linux_tray_stop() } == 1 {
        let queues = QUEUES.swap(core::ptr::null_mut(), Ordering::AcqRel);
        if !queues.is_null() {
            unsafe { Arc::decrement_strong_count(queues.cast_const()) };
        }
    }
}

#[unsafe(no_mangle)]
extern "C" fn lede_linux_tray_clicked(cmd_id: u32) {
    unsafe { lede_internal_push_tray_cmd(QUEUES.load(Ordering::Acquire).cast(), cmd_id) };
    LinuxPlatform::wake_main_loop();
}

#[unsafe(no_mangle)]
unsafe extern "C" fn lede_linux_tray_token(token: *const c_char) {
    if let Ok(token) = unsafe { CStr::from_ptr(token) }.to_str() {
        control::set_activation_token(token);
    }
}
