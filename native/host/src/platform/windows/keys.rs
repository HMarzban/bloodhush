//! The dictation key while any app is in front: a low level keyboard hook on a thread of its own that only queues.
//!
//! Windows drops a hook that answers late, so the hook keeps no lock for long and never waits for the app. Three things
//! need care here:
//! - **Keys that never come up.** On the lock screen, a UAC question or an elevated window the hook is deaf. Everything
//!   that was down is let go when the desktop changes, and a held key is compared with the keyboard twice a second.
//! - **AltGr** arrives as a Left Ctrl that nobody pressed, followed by Right Alt. That Ctrl is left out.
//! - **What a person types stays here.** Of a key that writes something the app hears at most that there was one, never
//!   which. Names go out for modifiers, for keys that write nothing, and for keys pressed with Ctrl, Alt or Win.
//! - **A lone Alt or Win** opens a menu when it is let go, which would swallow the paste. While the app works, a key
//!   without a meaning is pressed in between.
//! - **A shortcut of ours is not one of the app in front.** Notepad answers Alt+Shift+D with its menu, Word writes a date.
//!   The last key of such a chord stops here, as with the global shortcuts of Windows.

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, mpsc};
use std::thread::JoinHandle;

use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Threading::{
    GetCurrentThread, GetCurrentThreadId, SetThreadPriority, THREAD_PRIORITY_TIME_CRITICAL,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP,
    SendInput, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetMessageW, HC_ACTION,
    KBDLLHOOKSTRUCT, KillTimer, LLKHF_EXTENDED, LLKHF_UP, MSG, PostThreadMessageW, SetTimer, SetWindowsHookExW,
    UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_APP, WM_QUIT, WM_TIMER,
};

use crate::shim::{lede_internal_push_key_event, monotonic_elapsed_ms};
use crate::{LEDE_ERR_INTERNAL, LEDE_OK};

const KEY_DOWN: u8 = 1;
const KEY_UP: u8 = 2;
const KEY_FLAGS: u8 = 3;

/// Marks the keys this app presses itself, so that the hook does not take them for the person's.
pub const OWN_INPUT: usize = 0x4248_5553;

const RELEASE_ALL: u32 = WM_APP + 1;
const MASK_LONE_MODIFIER: u32 = WM_APP + 2;
const REHOOK: u32 = WM_APP + 3;
const MASK_NOW: u32 = WM_APP + 4;

static QUEUES: AtomicIsize = AtomicIsize::new(0);
static THREAD_ID: AtomicU32 = AtomicU32::new(0);
/// The app records or transcribes: every key counts, and a lone Alt must not open a menu.
static WORKING: AtomicBool = AtomicBool::new(false);
/// When a key was last pressed that can move the cursor or write, for the space between two dictations.
static LAST_TYPED_MS: AtomicU64 = AtomicU64::new(0);
/// The picture of the lock screen is a window like any other, so the hook still gets the keys there.
static LOCKED: AtomicBool = AtomicBool::new(false);
static THREAD: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);
/// The chords that do not reach the app in front: the key in the low 16 bits, the modifiers above.
static OUR_CHORDS: Mutex<Vec<u32>> = Mutex::new(Vec::new());
/// The same for the keys that end a recording, while there is one.
static WHILE_SPEAKING: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// The modifier bit (`LEDE_MOD_*`) of a side specific virtual key.
fn modifier_bit(vk: u16) -> Option<u32> {
    Some(match vk {
        0xA0 => 1 << 0,
        0xA1 => 1 << 1,
        0xA2 => 1 << 2,
        0xA3 => 1 << 3,
        0xA4 => 1 << 4,
        0xA5 => 1 << 5,
        0x5B => 1 << 6,
        0x5C => 1 << 7,
        _ => return None,
    })
}

const MODIFIER_KEYS: [u16; 8] = [0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C];

/// A shortcut names the place of a key, as the page does (`KeyboardEvent.code`), not its letter: on a French keyboard
/// the key right of Tab is `KeyQ` although it writes an a. So the scan code is turned into the virtual key that a US
/// keyboard has there. Keys without a letter keep theirs.
fn physical_vk(vk: u16, scan: u16, extended: bool) -> u16 {
    if extended {
        return vk;
    }
    const ROWS: [(u16, &[u8]); 3] = [(0x10, b"QWERTYUIOP"), (0x1E, b"ASDFGHJKL"), (0x2C, b"ZXCVBNM")];
    for (first, letters) in ROWS {
        if scan >= first && usize::from(scan - first) < letters.len() {
            return u16::from(letters[usize::from(scan - first)]);
        }
    }
    match scan {
        0x02..=0x0A => 0x30 + scan - 1, // 1 to 9
        0x0B => 0x30,
        0x29 => 0xC0, // left of the 1
        0x0C => 0xBD,
        0x0D => 0xBB,
        0x1A => 0xDB,
        0x1B => 0xDD,
        0x27 => 0xBA,
        0x28 => 0xDE,
        0x2B => 0xDC,
        0x33 => 0xBC,
        0x34 => 0xBE,
        0x35 => 0xBF,
        0x56 => 0xE2, // between Left Shift and Z on European keyboards
        _ => vk,
    }
}

/// A chord that is ours at any time has Ctrl, Alt or Win.
fn is_chord(chord: u32, vk: u16, mods: u32) -> bool {
    (chord >> 16) & !SHIFTS != 0 && is_pressed(chord, vk, mods)
}

/// Whether the keys make this chord. With both sides of a modifier in `chord` either side will do.
fn is_pressed(chord: u32, vk: u16, mods: u32) -> bool {
    let want = chord >> 16;
    chord & 0xffff == u32::from(vk)
        && [0x03, 0x0c, 0x30, 0xc0].iter().all(|pair| {
            let (want, held) = (want & pair, mods & pair);
            held & !want == 0 && (held != 0 || want == 0)
        })
}

/// Keys that write nothing may be a shortcut all alone.
fn writes_nothing(vk: u16) -> bool {
    matches!(vk, 0x03 | 0x08 | 0x09 | 0x0D | 0x13 | 0x14 | 0x1B | 0x21..=0x28 | 0x2C..=0x2E | 0x5D | 0x70..=0x87 | 0x90 | 0x91)
}

/// A key that is held comes again within this time. Filter Keys lets it wait for two seconds at most.
const REPEATS_WITHIN_MS: u64 = 2100;

const SHIFTS: u32 = 0x3;
const RIGHT_ALT: u32 = 1 << 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Out {
    kind: u8,
    repeat: bool,
    vk: u16,
    mods: u32,
}

/// What is held, and what the app was told about it. No system calls, so that every order of events can be tested.
#[derive(Default)]
struct Keyboard {
    mods: u32,
    /// Keys whose press was told to the app, so that their release is told as well.
    told: Vec<u16>,
    last_mods_ms: u64,
    /// The keyboard has an AltGr, so that Right Alt with a letter writes as well.
    alt_gr: bool,
    /// Keys whose press the app in front did not get, so that it does not get their release either, and when each was last
    /// pressed or repeated. Windows does not count such a key as down: nobody can ask whether it still is.
    kept: Vec<(u16, u64)>,
}

impl Keyboard {
    /// One event of the keyboard. `held` tells whether the system thinks that a modifier is down right now.
    fn event(&mut self, vk: u16, down: bool, working: bool, now_ms: u64, held: impl Fn(u16) -> bool) -> Vec<Out> {
        let mut out = Vec::new();
        let own = modifier_bit(vk);
        let stale: u32 = MODIFIER_KEYS
            .iter()
            .filter(|&&m| m != vk && !held(m))
            .filter_map(|&m| modifier_bit(m))
            .fold(0, |all, bit| all | bit);
        if self.mods & stale != 0 {
            self.mods &= !stale;
            out.push(Out { kind: KEY_FLAGS, repeat: false, vk: 0, mods: self.mods });
        }
        if let Some(bit) = own {
            let mods = if down { self.mods | bit } else { self.mods & !bit };
            if mods != self.mods {
                self.mods = mods;
                self.last_mods_ms = now_ms;
                out.push(Out { kind: KEY_FLAGS, repeat: false, vk, mods });
            }
            return out;
        }
        let known = self.told.iter().position(|&k| k == vk);
        if !down {
            if let Some(at) = known {
                self.told.swap_remove(at);
                out.push(Out { kind: KEY_UP, repeat: false, vk, mods: self.mods });
            }
            return out;
        }
        // A key right after a modifier tells the double tap that this was no double tap
        let near_modifier = self.last_mods_ms != 0 && now_ms.saturating_sub(self.last_mods_ms) <= 600;
        let writing = SHIFTS | if self.alt_gr { RIGHT_ALT } else { 0 };
        if known.is_none() && self.mods & !writing == 0 && !writes_nothing(vk) {
            if working || self.mods != 0 || near_modifier {
                out.extend([KEY_DOWN, KEY_UP].map(|kind| Out { kind, repeat: false, vk: 0, mods: self.mods }));
            }
            return out;
        }
        if working || self.mods != 0 || near_modifier || writes_nothing(vk) {
            if known.is_none() {
                self.told.push(vk);
            }
            out.push(Out { kind: KEY_DOWN, repeat: known.is_some(), vk, mods: self.mods });
        }
        out
    }

    /// Nothing is held any more, whatever the last events said.
    fn release_all(&mut self) -> Vec<Out> {
        self.kept.clear();
        self.release(0, |_| false)
    }

    /// Lets go of everything that `held` does not confirm. A key that was kept counts as held as long as it repeats.
    fn release(&mut self, now_ms: u64, held: impl Fn(u16) -> bool) -> Vec<Out> {
        let mut out = Vec::new();
        let repeats = |k| self.kept.iter().any(|&(kept, at)| kept == k && now_ms.saturating_sub(at) <= REPEATS_WITHIN_MS);
        let up: Vec<u16> = self.told.iter().copied().filter(|&k| !held(k) && !repeats(k)).collect();
        self.told.retain(|k| !up.contains(k));
        for vk in up {
            out.push(Out { kind: KEY_UP, repeat: false, vk, mods: self.mods });
        }
        let mods = MODIFIER_KEYS
            .iter()
            .filter(|&&m| held(m))
            .filter_map(|&m| modifier_bit(m))
            .fold(0, |all, bit| all | bit)
            & self.mods;
        if mods != self.mods {
            self.mods = mods;
            out.push(Out { kind: KEY_FLAGS, repeat: false, vk: 0, mods });
        }
        out
    }

    /// Whether this event stays here. Comes after `event`, which knows the modifiers.
    fn keep(&mut self, vk: u16, down: bool, now_ms: u64, chords: &[u32], speaking: &[u32]) -> bool {
        // After a longer silence it is a new press, and the release was lost, for example in a window with more rights
        self.kept.retain(|&(k, at)| k != vk || !down || now_ms.saturating_sub(at) <= REPEATS_WITHIN_MS);
        let known = self.kept.iter().position(|&(k, _)| k == vk);
        match (known, down) {
            (Some(at), true) => {
                self.kept[at].1 = now_ms;
                true
            }
            (Some(at), false) => {
                self.kept.swap_remove(at);
                true
            }
            // While somebody speaks another key may be down: the one of the dictation
            (None, true)
                if speaking.iter().any(|&c| is_pressed(c, vk, self.mods))
                    || self.told.iter().all(|&k| k == vk) && chords.iter().any(|&c| is_chord(c, vk, self.mods)) =>
            {
                self.kept.push((vk, now_ms));
                true
            }
            _ => false,
        }
    }

    fn anything_down(&self) -> bool {
        self.mods != 0 || !self.told.is_empty()
    }

    /// Alt or Win is held, and nothing else. Letting it go would open a menu.
    fn lone_menu_key(&self) -> bool {
        self.told.is_empty() && matches!(self.mods, 0x10 | 0x20 | 0x40 | 0x80)
    }
}

thread_local! {
    static KEYBOARD: RefCell<Keyboard> = RefCell::new(Keyboard::default());
}

pub fn is_down(vk: u16) -> bool {
    unsafe { GetAsyncKeyState(i32::from(vk)) as u16 & 0x8000 != 0 }
}

fn tell(events: &[Out]) {
    let queues = QUEUES.load(Ordering::Acquire);
    if queues == 0 || events.is_empty() {
        return;
    }
    let now = monotonic_elapsed_ms();
    for e in events {
        unsafe { lede_internal_push_key_event(queues as *mut _, e.kind, u8::from(e.repeat), e.vk, e.mods, now) };
    }
    crate::platform::wake_main_loop();
}

unsafe extern "system" fn on_key(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let k = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        // 0x21D is the scan code of the Left Ctrl that Windows makes up for AltGr
        let made_up_ctrl = k.vkCode == 0xA2 && k.scanCode == 0x21D;
        if made_up_ctrl {
            KEYBOARD.with_borrow_mut(|kb| kb.alt_gr = true);
        }
        if k.dwExtraInfo != OWN_INPUT && !made_up_ctrl && !LOCKED.load(Ordering::Relaxed) {
            let down = !k.flags.contains(LLKHF_UP);
            let vk = physical_vk(k.vkCode as u16, k.scanCode as u16, k.flags.contains(LLKHF_EXTENDED));
            let working = WORKING.load(Ordering::Relaxed);
            let now = monotonic_elapsed_ms();
            let (events, lone, keep, first) = KEYBOARD.with_borrow_mut(|kb| {
                let events = kb.event(vk, down, working, now, is_down);
                if down && modifier_bit(vk).is_none() && kb.mods & !0x3 == 0 {
                    LAST_TYPED_MS.store(now, Ordering::Relaxed);
                }
                let before = kb.kept.len();
                let keep = match (OUR_CHORDS.lock(), WHILE_SPEAKING.lock()) {
                    (Ok(chords), Ok(speaking)) => kb.keep(vk, down, now, &chords, &speaking),
                    _ => false,
                };
                (events, down && kb.lone_menu_key(), keep, kb.kept.len() > before)
            });
            tell(&events);
            if lone && working {
                let _ = unsafe { PostThreadMessageW(GetCurrentThreadId(), MASK_LONE_MODIFIER, WPARAM(0), LPARAM(0)) };
            }
            if first {
                // For the app in front Alt or Win is alone now
                let _ = unsafe { PostThreadMessageW(GetCurrentThreadId(), MASK_NOW, WPARAM(0), LPARAM(0)) };
            }
            if down && !events.is_empty() {
                HELD_TIMER.with(|t| {
                    if t.get() == 0 {
                        t.set(unsafe { SetTimer(None, 0, 500, None) });
                    }
                });
            }
            if keep {
                return LRESULT(1);
            }
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

thread_local! {
    /// Runs only while a key is held.
    static HELD_TIMER: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

pub fn key_input(vk: u16, up: bool) -> INPUT {
    let extended = matches!(vk, 0xA3 | 0xA5 | 0x5B | 0x5C);
    let mut flags = KEYBD_EVENT_FLAGS(if extended { 1 } else { 0 });
    if up {
        flags |= KEYEVENTF_KEYUP;
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: OWN_INPUT },
        },
    }
}

pub fn send(keys: &[INPUT]) -> bool {
    unsafe { SendInput(keys, size_of::<INPUT>() as i32) as usize == keys.len() }
}

/// 0xE8 is assigned to no key. Pressed while Alt or Win is held, it makes them no longer alone.
fn mask_menu_key() {
    let _ = send(&[key_input(0xE8, false), key_input(0xE8, true)]);
}

fn run(started: mpsc::Sender<bool>) {
    let hook = || unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), Some(super::ui::instance()), 0) };
    let mut current = match hook() {
        Ok(h) => h,
        Err(_) => {
            let _ = started.send(false);
            return;
        }
    };
    THREAD_ID.store(unsafe { GetCurrentThreadId() }, Ordering::Release);
    let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL) };
    let _ = started.send(true);
    let mut msg = MSG::default();
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
        match msg.message {
            WM_TIMER => {
                let (events, more) = KEYBOARD.with_borrow_mut(|kb| (kb.release(monotonic_elapsed_ms(), is_down), kb.anything_down()));
                tell(&events);
                if !more {
                    HELD_TIMER.with(|t| {
                        let _ = unsafe { KillTimer(None, t.replace(0)) };
                    });
                }
            }
            RELEASE_ALL => tell(&KEYBOARD.with_borrow_mut(Keyboard::release_all)),
            MASK_LONE_MODIFIER => {
                if KEYBOARD.with_borrow(Keyboard::lone_menu_key) {
                    mask_menu_key();
                }
            }
            MASK_NOW => mask_menu_key(),
            REHOOK => {
                // Windows takes a hook away without a word when it once answered too late, for example after sleep
                if let Ok(fresh) = hook() {
                    let _ = unsafe { UnhookWindowsHookEx(std::mem::replace(&mut current, fresh)) };
                }
            }
            _ => unsafe {
                DispatchMessageW(&msg);
            },
        }
    }
    THREAD_ID.store(0, Ordering::Release);
    let _ = unsafe { UnhookWindowsHookEx(current) };
}

fn post(message: u32) {
    let id = THREAD_ID.load(Ordering::Acquire);
    if id != 0 {
        let _ = unsafe { PostThreadMessageW(id, message, WPARAM(0), LPARAM(0)) };
    }
}

pub fn start(queues: *mut core::ffi::c_void) -> i32 {
    let Ok(mut thread) = THREAD.lock() else { return LEDE_ERR_INTERNAL };
    QUEUES.store(queues as isize, Ordering::Release);
    if thread.as_ref().is_some_and(|t| !t.is_finished()) {
        return LEDE_OK;
    }
    let (tx, rx) = mpsc::channel();
    let Ok(handle) = std::thread::Builder::new().name("keys".into()).spawn(move || run(tx)) else {
        return LEDE_ERR_INTERNAL;
    };
    *thread = Some(handle);
    if rx.recv().unwrap_or(false) { LEDE_OK } else { LEDE_ERR_INTERNAL }
}

/// Only for the one who started: two contexts live side by side in the tests.
pub fn stop(queues: *mut core::ffi::c_void) -> i32 {
    let Ok(mut thread) = THREAD.lock() else { return LEDE_ERR_INTERNAL };
    if QUEUES.load(Ordering::Acquire) != queues as isize {
        return LEDE_OK;
    }
    QUEUES.store(0, Ordering::Release);
    hold_back(&[]);
    keep_while_speaking(&[]);
    if let Some(handle) = thread.take() {
        post(WM_QUIT);
        let _ = handle.join();
    }
    LEDE_OK
}

/// The lock screen or a UAC question took the keyboard: what was held is let go there, unheard.
pub fn desktop_changed() {
    post(RELEASE_ALL);
}

/// Nobody but the person who unlocks the screen starts a recording.
pub fn set_locked(locked: bool) {
    LOCKED.store(locked, Ordering::Relaxed);
}

pub fn hook_again() {
    post(RELEASE_ALL);
    post(REHOOK);
}

pub fn set_working(working: bool) {
    if WORKING.swap(working, Ordering::Relaxed) != working && working {
        // The press that started the dictation is still held
        post(MASK_LONE_MODIFIER);
    }
}

/// The chords of the person's choice that are ours alone from now on. See `LedeKeyEvent` for the modifiers.
pub fn hold_back(chords: &[u32]) {
    if let Ok(mut ours) = OUR_CHORDS.lock() {
        *ours = chords.to_vec();
    }
}

/// The keys that end a recording. An empty list gives them back; one that is down now stays ours until it is let go.
pub fn keep_while_speaking(chords: &[u32]) {
    if let Ok(mut speaking) = WHILE_SPEAKING.lock() {
        *speaking = chords.to_vec();
    }
}

pub fn last_typed_ms() -> u64 {
    LAST_TYPED_MS.load(Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const RALT: u16 = 0xA5;
    const LCTRL: u16 = 0xA2;

    fn flags(vk: u16, mods: u32) -> Out {
        Out { kind: KEY_FLAGS, repeat: false, vk, mods }
    }

    #[test]
    fn a_modifier_is_told_once_however_often_it_repeats() {
        let mut kb = Keyboard::default();
        assert_eq!(kb.event(RALT, true, false, 1, |_| false), [flags(RALT, 0x20)]);
        assert_eq!(kb.event(RALT, true, false, 30, |k| k == RALT), []);
        assert!(kb.lone_menu_key());
        assert_eq!(kb.event(RALT, false, false, 60, |k| k == RALT), [flags(RALT, 0)]);
        assert!(!kb.anything_down());
    }

    #[test]
    fn plain_typing_stays_private_but_a_pair_is_never_torn_apart() {
        let mut kb = Keyboard::default();
        assert_eq!(kb.event(0x41, true, false, 5000, |_| false), []);
        assert_eq!(kb.event(0x41, false, false, 5001, |_| false), []);
        // While the app works every key counts (Escape cancels), and the release follows even when the work has ended
        assert_eq!(kb.event(0x1B, true, true, 5002, |_| false).len(), 1);
        assert_eq!(kb.event(0x1B, false, false, 5003, |_| false)[0].kind, KEY_UP);
        assert_eq!(kb.event(0x77, true, false, 9000, |_| false).len(), 1, "F8 alone may be the dictation key");
    }

    #[test]
    fn no_letter_leaves_this_thread() {
        const SHIFT: u16 = 0xA0;
        let names = |events: Vec<Out>| events.into_iter().filter(|e| e.kind != KEY_FLAGS).map(|e| e.vk).collect::<Vec<_>>();
        let mut kb = Keyboard::default();
        // A letter, a digit, the number block, the space bar and the key left of the 1, all while the app listens
        for vk in [0x41, 0x35, 0x65, 0x20, 0xC0, 0xE2] {
            assert_eq!(names(kb.event(vk, true, true, 5000, |_| false)), [0, 0], "{vk:#x}");
            assert_eq!(names(kb.event(vk, false, true, 5010, |_| false)), []);
        }
        kb.event(SHIFT, true, false, 9000, |_| false);
        assert_eq!(names(kb.event(0x41, true, false, 9010, |k| k == SHIFT)), [0, 0], "a capital letter");
        kb.event(SHIFT, false, false, 9020, |_| false);
        assert_eq!(names(kb.event(0x41, true, false, 9300, |_| false)), [0, 0], "right after a modifier");
        // With Ctrl it is a shortcut, and with the right Alt of a keyboard without AltGr
        kb.event(LCTRL, true, false, 20000, |_| false);
        assert_eq!(names(kb.event(0x41, true, false, 20010, |k| k == LCTRL)), [0x41]);
        assert_eq!(names(kb.event(0x41, false, false, 20020, |k| k == LCTRL)), [0x41]);
        kb.event(LCTRL, false, false, 20030, |_| false);
        kb.event(RALT, true, false, 30000, |_| false);
        assert_eq!(names(kb.event(0x45, true, false, 30010, |k| k == RALT)), [0x45]);
        kb.event(0x45, false, false, 30020, |k| k == RALT);
        kb.alt_gr = true;
        assert_eq!(names(kb.event(0x45, true, false, 30030, |k| k == RALT)), [0, 0], "AltGr with E writes the euro sign");
    }

    #[test]
    fn no_key_counts_while_the_screen_is_locked() {
        let press = |vk: u32, up: bool| {
            let k = KBDLLHOOKSTRUCT { vkCode: vk, flags: if up { LLKHF_UP } else { Default::default() }, ..Default::default() };
            unsafe { on_key(HC_ACTION as i32, WPARAM(0), LPARAM(&raw const k as isize)) };
            KEYBOARD.with_borrow(Keyboard::anything_down)
        };
        const RIGHT_CTRL: u32 = 0xA3;
        set_locked(true);
        assert!(!press(RIGHT_CTRL, false));
        press(RIGHT_CTRL, true);
        set_locked(false);
        assert!(press(RIGHT_CTRL, false));
        assert!(!press(RIGHT_CTRL, true));
    }

    #[test]
    fn a_key_let_go_on_the_lock_screen_does_not_stay_down() {
        let mut kb = Keyboard::default();
        kb.event(LCTRL, true, false, 1, |_| false);
        kb.event(0x5B, true, false, 2, |k| k == LCTRL);
        kb.event(0x4C, true, false, 3, |_| true);
        assert!(kb.anything_down());
        // Win and L were released while the hook was deaf
        let out = kb.release_all();
        assert_eq!(out.last(), Some(&flags(0, 0)));
        assert!(out.iter().any(|e| e.kind == KEY_UP && e.vk == 0x4C));
        assert!(!kb.anything_down());
    }

    #[test]
    fn the_next_key_repairs_a_modifier_that_was_never_let_go() {
        let mut kb = Keyboard::default();
        kb.event(RALT, true, false, 1, |_| false);
        let out = kb.event(0x41, true, false, 9000, |_| false);
        assert_eq!(out, [flags(0, 0)], "Alt is up, so this a is plain typing");
    }

    #[test]
    fn a_chord_of_ours_does_not_reach_the_app_in_front() {
        const D: u16 = 0x44;
        let ours = [(0x13 << 16) | u32::from(D)]; // Left Alt, Shift on either side, D
        let mut kb = Keyboard { mods: 0x12, ..Default::default() };
        assert!(kb.keep(D, true, 0, &ours, &[]) && kb.keep(D, true, 0, &ours, &[]), "the press and its repeats");
        kb.mods = 0;
        assert!(kb.keep(D, false, 0, &ours, &[]), "the release, also when Alt came up first");
        assert!(!kb.keep(D, true, 0, &ours, &[]) && !kb.keep(D, false, 0, &ours, &[]), "a plain d");
        for mods in [0x10, 0x22, 0x16, 0x02] {
            kb.mods = mods;
            assert!(!kb.keep(D, true, 0, &ours, &[]), "{mods:#x} is another chord");
        }
        kb.mods = 0x12;
        kb.told.push(0x41);
        assert!(!kb.keep(D, true, 0, &ours, &[]), "with another key it is no chord for the app either");
        kb.told.clear();
        assert!(!kb.keep(D, true, 0, &[], &[]) && !kb.keep(0x45, true, 0, &ours, &[]));
        kb.mods = 0x01;
        assert!(!kb.keep(D, true, 0, &[(0x03 << 16) | u32::from(D)], &[]), "a capital letter is never ours");
    }

    #[test]
    fn the_key_that_ends_a_recording_is_ours_while_somebody_speaks() {
        const ENTER: u16 = 0x0D;
        const F8: u16 = 0x77;
        let speaking = [u32::from(ENTER), u32::from(ENTER) | (0x20 << 16)];
        let mut kb = Keyboard::default();
        kb.told.push(F8); // the key of the dictation, still held
        assert!(kb.keep(ENTER, true, 0, &[], &speaking));
        assert!(kb.keep(ENTER, true, 0, &[], &[]), "the repeats, when the recording is over");
        assert!(kb.keep(ENTER, false, 0, &[], &[]), "and the release");
        assert!(!kb.keep(ENTER, true, 0, &[], &[]), "the next one is for the app");
        kb.mods = 0x20;
        assert!(kb.keep(ENTER, true, 0, &[], &speaking), "with Right Alt held");
        kb.keep(ENTER, false, 0, &[], &speaking);
        kb.mods = 0x01;
        assert!(!kb.keep(ENTER, true, 0, &[], &speaking), "Shift+Enter is a new line in a chat");
        kb.mods = 0;
        assert!(!kb.keep(0x41, true, 0, &[], &speaking));
    }

    #[test]
    fn a_key_of_ours_stays_ours_however_long_it_is_held() {
        const ENTER: u16 = 0x0D;
        let speaking = [u32::from(ENTER)];
        let mut kb = Keyboard::default();
        // Windows says that a key is up which the hook swallowed
        let nothing_down = |_: u16| false;
        assert_eq!(kb.event(ENTER, true, true, 1000, nothing_down).len(), 1);
        assert!(kb.keep(ENTER, true, 1000, &[], &speaking));
        for at in (1500..6000).step_by(33) {
            assert_eq!(kb.release(at, nothing_down), [], "the look twice a second does not let go of it");
            assert!(kb.event(ENTER, true, false, at, nothing_down).iter().all(|e| e.repeat), "nor is it a new press");
            assert!(kb.keep(ENTER, true, at, &[], &[]), "the app in front gets none of the repeats");
        }
        assert_eq!(kb.event(ENTER, false, false, 6000, nothing_down)[0].kind, KEY_UP);
        assert!(kb.keep(ENTER, false, 6000, &[], &[]));
        assert!(!kb.keep(ENTER, true, 6100, &[], &[]), "the next press is for the app");
    }

    #[test]
    fn a_key_of_ours_whose_release_was_lost_is_not_ours_for_good() {
        const ENTER: u16 = 0x0D;
        let mut kb = Keyboard::default();
        kb.event(ENTER, true, true, 1000, |_| false);
        assert!(kb.keep(ENTER, true, 1000, &[], &[u32::from(ENTER)]));
        assert_eq!(kb.release(9000, |_| false)[0].kind, KEY_UP);
        assert!(!kb.keep(ENTER, true, 9100, &[], &[]), "a new press");
        assert!(kb.keep(ENTER, true, 9200, &[], &[u32::from(ENTER)]));
        kb.release_all();
        assert!(!kb.keep(ENTER, true, 9300, &[], &[]), "the lock screen took the keyboard");
    }

    #[test]
    fn a_shortcut_names_the_place_of_a_key() {
        assert_eq!(physical_vk(0x41, 0x10, false), u16::from(b'Q'), "a on a French keyboard");
        assert_eq!(physical_vk(0x59, 0x2C, false), u16::from(b'Z'), "y on a German keyboard");
        assert_eq!(physical_vk(0xDC, 0x29, false), 0xC0, "left of the 1");
        assert_eq!(physical_vk(0x31, 0x02, false), 0x31);
        assert_eq!(physical_vk(0xA3, 0x1D, true), 0xA3, "Right Ctrl");
        assert_eq!(physical_vk(0x6F, 0x35, true), 0x6F, "the slash of the number block is no letter key");
        assert_eq!(physical_vk(0x41, 0, false), 0x41, "a key from a program has no place");
    }
}
