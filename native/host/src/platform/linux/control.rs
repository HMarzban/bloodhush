//! One running copy per user: a second start hands its wish to the first.

use super::*;

pub fn control_send(_cmd_id: u32) -> i32 {
    crate::LEDE_ERR_UNSUPPORTED
}
