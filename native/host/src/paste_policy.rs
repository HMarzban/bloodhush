//! What becomes of a finished text on macOS, and what the permission for it is called. No system calls in here: the
//! Objective-C side asks macOS and brings the answers, so every case can be tested without a window.
//!
//! macOS 27.3 can allow pasting app by app ("Choose Apps"). Measured there: `AXIsProcessTrusted` says yes as soon as one
//! app is on the list, and the answer for a single app is yes for "Always" and for "Ask First" after "Allow Until
//! Tomorrow". "Ask First" before that and "not on the list" look the same in every function there is. Only a try tells
//! them apart: macOS then puts its question on the screen, or does nothing. macOS 15 to 27.2 know one yes or no.

use crate::{
    LEDE_INJECT_CLIPBOARD_ONLY, LEDE_INJECT_OWN_WINDOW, LEDE_INJECT_TRIED, LEDE_OK,
    LEDE_PERM_CHOSEN_APPS, LEDE_PERM_DENIED, LEDE_PERM_GRANTED,
};

/// `LEDE_OK`: press Cmd+V, and the old clipboard may come back. Every other plan leaves the text on the clipboard:
/// `LEDE_INJECT_TRIED` presses Cmd+V all the same, so that macOS gets to ask.
#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_paste_plan(own_window: bool, this_app: bool, any_app: bool) -> i32 {
    if own_window {
        LEDE_INJECT_OWN_WINDOW
    } else if this_app {
        LEDE_OK
    } else if any_app {
        LEDE_INJECT_TRIED
    } else {
        LEDE_INJECT_CLIPBOARD_ONLY
    }
}

/// "Granted" is said only when the text lands in every app.
#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_paste_permission(all_apps: bool, any_app: bool) -> i32 {
    if all_apps {
        LEDE_PERM_GRANTED
    } else if any_app {
        LEDE_PERM_CHOSEN_APPS
    } else {
        LEDE_PERM_DENIED
    }
}

/// Whether a password is wanted to get back to the screen. `since` is when macOS began or will begin to want it, 0 for not
/// at all: while the display only sleeps it lies ahead. `before` is the last answer: a clock that is set back opens no lock.
#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_screen_is_locked(since: i64, now: i64, before: bool) -> bool {
    since != 0 && (before || since <= now)
}

/// Scripts that write words without spaces between them.
fn without_spaces(c: char) -> bool {
    matches!(u32::from(c),
        0x0E00..=0x0EFF     // Thai, Lao
        | 0x1000..=0x109F   // Burmese
        | 0x1780..=0x17FF   // Khmer
        | 0x2E80..=0x9FFF   // Chinese and Japanese, with their punctuation
        | 0xF900..=0xFAFF
        | 0xFF00..=0xFFEF
        | 0x20000..=0x3FFFF)
}

/// Whether the text needs a space first, so that it does not stick to the word or sentence before the cursor.
/// `before` is 0 when nobody knows what is there: then nothing is added.
#[unsafe(no_mangle)]
pub extern "C" fn lede_internal_needs_space(before: u32, first: u32) -> bool {
    let (Some(before), Some(first)) = (char::from_u32(before), char::from_u32(first)) else {
        return false;
    };
    if !first.is_alphanumeric() || without_spaces(first) || without_spaces(before) {
        return false;
    }
    before.is_alphanumeric() || ".,!?;:…%)]}»”’؟،؛।".contains(before)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_display_that_only_sleeps_is_not_locked() {
        const NOW: i64 = 1_798_830_506;
        let locked = |since, before| lede_internal_screen_is_locked(since, NOW, before);
        assert!(!locked(0, false));
        assert!(!locked(0, true), "unlocked");
        assert!(locked(NOW, false), "Lock Screen, or password at once");
        assert!(!locked(NOW + 300, false), "password after 5 minutes");
        assert!(lede_internal_screen_is_locked(NOW + 300, NOW + 300, false), "and now they are over");
        assert!(!locked(NOW + (1 << 31), false), "password never");
        assert!(locked(1, false), "locked, and no time told");
        assert!(locked(NOW + 2, true), "the clock was set back behind the lock");
    }

    #[test]
    fn the_four_states_of_choose_apps() {
        // (Always and "Allow Until Tomorrow"), (Ask First and not on the list), no permission at all
        assert_eq!(lede_internal_paste_plan(false, true, true), LEDE_OK);
        assert_eq!(lede_internal_paste_plan(false, false, true), LEDE_INJECT_TRIED);
        assert_eq!(lede_internal_paste_plan(false, false, false), LEDE_INJECT_CLIPBOARD_ONLY);
        assert_eq!(lede_internal_paste_plan(true, true, true), LEDE_INJECT_OWN_WINDOW);
    }

    #[test]
    fn granted_means_every_app() {
        assert_eq!(lede_internal_paste_permission(true, true), LEDE_PERM_GRANTED);
        assert_eq!(lede_internal_paste_permission(false, true), LEDE_PERM_CHOSEN_APPS);
        assert_eq!(lede_internal_paste_permission(false, false), LEDE_PERM_DENIED);
    }

    #[test]
    fn a_space_only_where_two_words_would_stick_together() {
        let needs = |before: char, first: char| lede_internal_needs_space(before.into(), first.into());
        for (before, first) in [('.', 'T'), ('y', 'a'), ('?', 'S'), ('؟', 'ب'), ('م', 'ب'), ('।', 'अ'), (',', '5')] {
            assert!(needs(before, first), "{before}{first}");
        }
        for (before, first) in
            [(' ', 'T'), ('\n', 'T'), ('(', 'T'), ('/', 't'), ('"', 'T'), ('-', 't'), ('。', '今'), ('今', '日'), ('ก', 'ข'), ('y', ','), ('\0', 'T')]
        {
            assert!(!needs(before, first), "{before:?}{first}");
        }
    }
}
