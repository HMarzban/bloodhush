//! Start with the session.

use super::*;

pub fn login_item_status() -> i32 {
    LEDE_LOGIN_NOT_REGISTERED
}

pub fn login_item_set(_enabled: bool) -> i32 {
    LEDE_ERR_UNSUPPORTED
}
