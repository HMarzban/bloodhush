//! The item beside the clock.

use super::*;

pub fn tray_init(handle: &mut PlatformHandle, _tooltip: &str) -> i32 {
    control::start(handle._rust_ctx);
    LEDE_ERR_UNSUPPORTED
}

pub fn tray_set_state(_handle: &mut PlatformHandle, _state: i32, _tooltip: &str) -> i32 {
    LEDE_OK
}
