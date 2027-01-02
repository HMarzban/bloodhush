//! The dictation key, the clipboard, the paste at the cursor and the app in front. The work is in `csrc/linux_input.c`;
//! here is what the platform trait asks for, and what can be decided without a desktop.

use super::*;
use crate::shim::ShimQueues;
use core::ffi::CStr;
use std::ffi::CString;
use std::sync::Arc;
use std::sync::atomic::{AtomicI32, Ordering};

const APP_ID: &str = "app.bloodhush.desktop";

unsafe extern "C" {
    fn lede_linux_keys_start(rust_ctx: *mut c_void) -> i32;
    fn lede_linux_keys_stop();
    fn lede_linux_keys_hold_back(chords: *const u32, n: usize) -> u32;
    fn lede_linux_keys_keep(chords: *const u32, n: usize);
    fn lede_linux_desktop_keys_start(rust_ctx: *mut c_void) -> i32;
    fn lede_linux_desktop_keys_mute();
    fn lede_linux_desktop_key_mode() -> i32;
    fn lede_linux_desktop_key_label(out: *mut c_char, size: usize) -> i32;
    fn lede_linux_desktop_key_setup(parent: core::ffi::c_ulong) -> i32;
    fn lede_linux_desktop_key_remove() -> i32;
    fn lede_linux_desktop_key_seen();
    fn lede_linux_key_repeat() -> i32;
    fn lede_linux_paste_permission() -> i32;
    fn lede_linux_paste_ask(parent: core::ffi::c_ulong) -> i32;
    fn lede_linux_paste(text: *const c_char, restore_delay_ms: u32, flags: u32) -> i32;
    fn lede_linux_copy(text: *const c_char) -> i32;
    #[cfg(test)]
    fn lede_linux_clip_adopt();
    #[cfg(test)]
    fn lede_linux_keys_locked(locked: bool);
    fn lede_linux_front_app(app: *mut c_char, name: *mut c_char, title: *mut c_char, each: usize, pid: *mut u32) -> i32;
    fn lede_linux_input_data_dir(path: *const c_char);
    fn lede_linux_input_shutdown();
    fn lede_linux_own_window() -> core::ffi::c_ulong;
}

/// The threads of `linux_input.c` call this after they pushed something.
#[unsafe(no_mangle)]
pub extern "C" fn lede_linux_input_wake() {
    LinuxPlatform::wake_main_loop();
}

/// `LEDE_KEYS_RAW` once the keys of an X11 session are heard. Stays while the page records a shortcut.
static X11_KEYS: AtomicI32 = AtomicI32::new(crate::LEDE_KEYS_NONE);

pub fn hotkey_start(handle: &mut PlatformHandle) -> i32 {
    if !is_wayland() {
        let rc = unsafe { lede_linux_keys_start(handle._rust_ctx) };
        X11_KEYS.store(if rc == LEDE_OK { crate::LEDE_KEYS_RAW } else { crate::LEDE_KEYS_NONE }, Ordering::Release);
        return rc;
    }
    let dir = LinuxPlatform::app_data_dir(APP_ID);
    if std::fs::create_dir_all(&dir).is_ok()
        && let Ok(dir) = CString::new(dir.into_os_string().into_encoded_bytes())
    {
        unsafe { lede_linux_input_data_dir(dir.as_ptr()) };
    }
    unsafe { lede_linux_desktop_keys_start(handle._rust_ctx) }
}

pub fn hold_back_chords(chords: &[u32]) -> u32 {
    if is_wayland() { 0 } else { unsafe { lede_linux_keys_hold_back(chords.as_ptr(), chords.len()) } }
}

pub fn keep_while_speaking(chords: &[u32]) {
    if !is_wayland() {
        unsafe { lede_linux_keys_keep(chords.as_ptr(), chords.len()) }
    }
}

pub fn hotkey_stop(_handle: &mut PlatformHandle) -> i32 {
    unsafe {
        lede_linux_keys_stop();
        lede_linux_desktop_keys_mute();
    }
    LEDE_OK
}

pub fn key_mode(_handle: &mut PlatformHandle) -> i32 {
    if is_wayland() { unsafe { lede_linux_desktop_key_mode() } } else { X11_KEYS.load(Ordering::Acquire) }
}

pub fn key_setup(_handle: &mut PlatformHandle) -> i32 {
    if is_wayland() { unsafe { lede_linux_desktop_key_setup(lede_linux_own_window()) } } else { LEDE_ERR_UNSUPPORTED }
}

/// Takes the shortcut of the desktop away again, for `--remove-key`: a process of its own, without a window. Also under X11,
/// where GNOME still has the key that was set up under Wayland. `LEDE_ERR_PERMISSION_DENIED`: a newer desktop holds the key,
/// and only the person can take it away there.
pub fn key_remove() -> i32 {
    if super::control::uid() == 0 {
        return LEDE_ERR_UNSUPPORTED; // with sudo: these would be the settings of root
    }
    let note = LinuxPlatform::app_data_dir(APP_ID).join("desktop-key");
    let rc = unsafe { lede_linux_desktop_key_remove() };
    if std::fs::read(&note).is_ok_and(|n| n.starts_with(b"portal")) {
        return crate::LEDE_ERR_PERMISSION_DENIED;
    }
    if rc == LEDE_OK {
        let _ = std::fs::remove_file(&note); // or the app takes the key of Plasma 5 again when it starts
    }
    rc
}

pub fn key_label(_handle: &mut PlatformHandle) -> String {
    let mut out = [0 as c_char; 96];
    unsafe { lede_linux_desktop_key_label(out.as_mut_ptr(), out.len()) };
    text_of(&out)
}

/// May the app press Ctrl+V in others? X11 asks nobody. On Wayland the portal wants the person's yes, once.
pub fn paste_permission() -> i32 {
    if is_wayland() { unsafe { lede_linux_paste_permission() } } else { LEDE_PERM_NOT_REQUIRED }
}

/// Shows the question of the desktop and does not wait for the answer.
pub fn paste_ask() -> i32 {
    if is_wayland() {
        unsafe { lede_linux_paste_ask(lede_linux_own_window()) };
    }
    paste_permission()
}

/// Ends the threads and hands the copied text to the clipboard manager of the desktop.
pub fn shutdown() {
    unsafe { lede_linux_input_shutdown() };
}

fn text_of(buf: &[c_char]) -> String {
    unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().into_owned()
}

/* ---- The key of GNOME, which only says that it was pressed ---- */

/// GNOME runs `bloodhush --toggle` when its shortcut goes down, and again and again while it is held (measured on GNOME 46:
/// after the repeat delay of the keyboard, then every 30 ms). So the end of the repeats is the release of the key, and
/// hold to talk works. A press without repeats was a tap. A tap that comes just when the first repeat would (the next text,
/// half a second after the last one) looks like that repeat, but no second one follows it.
#[derive(Debug, Default)]
struct HeldKey {
    down_at: Option<u64>,
    last: u64,
    repeats: u32,
    /// The last repeat came late: perhaps it was a new press, right after the key was let go.
    late: bool,
}

/// A computer that is busy with speech starts a program late now and then. Shorter than this is no release.
const SILENCE_MS: u64 = 250;
/// A tap is told as one this long, whenever it turns out to have been one.
const TAP_MS: u64 = 80;
/// Longer than this between two repeats is late. Then the silence after it may be that of a new press before its first
/// repeat, and the release is told only when that time is over. So two texts with so short a pause are one dictation.
const LATE_MS: u64 = 60;
/// No finger taps twice this fast: these are repeats, and the press itself was missed.
const TWO_TAPS_MS: u64 = 120;
/// When the first repeat of a held key comes, in milliseconds after the press: at the earliest, and at the latest.
type Delay = (u64, u64);
/// What desktops and people set, where nobody says it. GNOME starts with 500, KDE and Sway with 600, an X server with 660.
const ANY_DELAY: Delay = (250, 660);

impl HeldKey {
    /// When the silence says that the key is up.
    fn deadline(&self, delay: Delay) -> u64 {
        if self.repeats == 0 || self.late { self.last + delay.1 + SILENCE_MS } else { self.last + SILENCE_MS }
    }

    fn up_at(&self) -> u64 {
        if self.repeats == 0 { self.last + TAP_MS } else { self.last }
    }

    /// One start of `--toggle`. Returns what the key did, with its time.
    fn pressed(&mut self, now: u64, delay: Delay) -> Vec<(u32, u64)> {
        let mut out = self.silence(now, delay);
        if self.down_at.is_some() {
            // The first repeat cannot come before the delay is over: until then it is a second tap
            let repeat = self.repeats > 0 || now < self.last + TWO_TAPS_MS || now + 100 >= self.last + delay.0;
            if repeat {
                self.late = self.repeats > 0 && now > self.last + LATE_MS;
                self.repeats += 1;
                self.last = now;
                return out;
            }
            out.extend(self.released());
        }
        *self = Self { down_at: Some(now), last: now, ..Self::default() };
        out.push((crate::LEDE_TRAY_CMD_DICTATE_DOWN, now));
        out
    }

    /// What the silence until now says: nothing yet, or that the key is up.
    fn silence(&mut self, now: u64, delay: Delay) -> Vec<(u32, u64)> {
        let mut out = Vec::new();
        while let Some(down_at) = self.down_at
            && now >= self.deadline(delay)
        {
            if self.repeats == 1 {
                // A held key goes on to repeat. So this was a press of its own, and may still be held
                out.push((crate::LEDE_TRAY_CMD_DICTATE_UP, down_at + TAP_MS));
                out.push((crate::LEDE_TRAY_CMD_DICTATE_DOWN, self.last));
                *self = Self { down_at: Some(self.last), last: self.last, ..Self::default() };
            } else {
                out.extend(self.released());
            }
        }
        out
    }

    fn released(&mut self) -> Option<(u32, u64)> {
        self.down_at.take()?;
        Some((crate::LEDE_TRAY_CMD_DICTATE_UP, self.up_at()))
    }
}

static HELD: Mutex<HeldKey> = Mutex::new(HeldKey { down_at: None, last: 0, repeats: 0, late: false });

/// `bloodhush --toggle` was run. Call it from any thread; it pushes what the key did and wakes the main loop.
pub fn desktop_key_pressed(queues: &Arc<ShimQueues>) {
    let now = crate::shim::monotonic_elapsed_ms();
    let delay = unsafe {
        lede_linux_desktop_key_seen();
        lede_linux_key_repeat()
    };
    let push = |cmds: Vec<(u32, u64)>| {
        if let Ok(mut q) = queues.tray_cmds.lock() {
            q.extend(cmds);
        }
        LinuxPlatform::wake_main_loop();
    };
    let delay = match delay {
        0 => return push(vec![(crate::LEDE_TRAY_CMD_TOGGLE_DICTATION, now)]), // repeating is switched off
        told @ 1.. => (told as u64, told as u64),
        _ => ANY_DELAY, // a shortcut of another desktop, which may repeat or not
    };
    let Ok(mut held) = HELD.lock() else { return };
    let was_down = held.down_at.is_some();
    push(held.pressed(now, delay));
    drop(held);
    if was_down {
        return; // its watcher is still there
    }
    let queues = Arc::clone(queues);
    let _ = thread::Builder::new().name("bloodhush-held".into()).stack_size(128 * 1024).spawn(move || {
        loop {
            let Ok(mut held) = HELD.lock() else { return };
            let now = crate::shim::monotonic_elapsed_ms();
            let did = held.silence(now, delay);
            let (up, end) = (held.down_at.is_none(), held.deadline(delay));
            if !did.is_empty() {
                // With the lock, so that a press that comes now is told after this
                if let Ok(mut q) = queues.tray_cmds.lock() {
                    q.extend(did);
                }
                LinuxPlatform::wake_main_loop();
            }
            drop(held);
            if up {
                return;
            }
            thread::sleep(Duration::from_millis(end - now));
        }
    });
}

/* ---- Clipboard and paste ---- */

/// Without an X server (a Wayland desktop without XWayland) a tool of the person may still do it.
fn copy_with_a_tool(utf8_text: &str) -> i32 {
    let candidates: &[(&str, &[&str])] = if is_wayland() {
        &[("wl-copy", &[]), ("xclip", &["-selection", "clipboard"])]
    } else {
        &[
            ("xclip", &["-selection", "clipboard"]),
            ("xsel", &["--clipboard", "--input"]),
        ]
    };
    for (bin, args) in candidates {
        if let Ok(mut child) = Command::new(bin)
            .args(*args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(utf8_text.as_bytes());
            }
            if child.wait().map(|s| s.success()).unwrap_or(false) {
                return LEDE_OK;
            }
        }
    }
    LEDE_ERR_IO
}

pub fn clipboard_set(utf8_text: &str) -> i32 {
    let Ok(text) = CString::new(utf8_text) else { return LEDE_ERR_INVALID_ARG };
    match unsafe { lede_linux_copy(text.as_ptr()) } {
        LEDE_OK => LEDE_OK,
        _ => copy_with_a_tool(utf8_text),
    }
}

/// `LEDE_OK` only when the app in front has fetched the text. In every other case it stays on the clipboard.
pub fn inject_text(utf8_text: &str, restore_delay_ms: u32, flags: u32) -> i32 {
    let Ok(text) = CString::new(utf8_text) else { return LEDE_ERR_INVALID_ARG };
    match unsafe { lede_linux_paste(text.as_ptr(), restore_delay_ms, flags) } {
        rc if rc >= 0 => rc,
        _ if copy_with_a_tool(utf8_text) != LEDE_OK => LEDE_ERR_IO,
        _ if is_wayland() => LEDE_INJECT_COPIED_WAYLAND,
        _ => LEDE_INJECT_CLIPBOARD_ONLY,
    }
}

/// How a program wants a paste: 0 Ctrl+V, 1 Ctrl+Shift+V (terminals give Ctrl+V to the shell), 2 Shift+Insert.
/// 3: Ctrl+V, but the program fetches the clipboard also where no text can go, to look for files.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn lede_linux_how_to_paste(app: *const c_char) -> i32 {
    if app.is_null() {
        return 0;
    }
    how_to_paste(&unsafe { CStr::from_ptr(app) }.to_string_lossy())
}

fn how_to_paste(app: &str) -> i32 {
    const OLD: &[&str] = &["xterm", "uxterm", "urxvt", "rxvt", "st", "st-256color"];
    const TERMINALS: &[&str] = &[
        "konsole", "org.kde.konsole", "org.kde.yakuake", "kgx", "org.gnome.console", "ptyxis", "tilix", "terminator", "alacritty", "kitty", "foot", "footclient",
        "wezterm", "wezterm-gui", "org.wezfurlong.wezterm", "ghostty", "com.mitchellh.ghostty", "terminology", "guake",
        "tilda", "yakuake", "warp", "dev.warp.warp", "rio", "tabby",
    ];
    // The desktop itself is a program of gjs on Ubuntu
    const FILES: &[&str] = &["gjs", "gjs-console", "nautilus", "org.gnome.nautilus", "nemo", "nemo-desktop", "thunar", "caja", "pcmanfm", "dolphin", "org.kde.dolphin", "xfdesktop", "plasmashell"];
    let app = app.to_lowercase();
    if FILES.contains(&app.as_str()) {
        3
    } else if OLD.contains(&app.as_str()) {
        2
    } else if TERMINALS.contains(&app.as_str()) || app.contains("terminal") || app.contains("ptyxis") {
        1 // gnome-terminal-server, xfce4-terminal, mate-terminal, lxterminal, qterminal, io.elementary.terminal
    } else {
        0
    }
}

pub fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
    let (mut app, mut name, mut title) = ([0 as c_char; 256], [0 as c_char; 256], [0 as c_char; 256]);
    let mut pid = 0u32;
    unsafe { lede_linux_front_app(app.as_mut_ptr(), name.as_mut_ptr(), title.as_mut_ptr(), 256, &mut pid) };
    let mut json = String::from("{\"bundle_id\":");
    push_json_str(&mut json, &text_of(&app));
    json.push_str(",\"app_name\":");
    push_json_str(&mut json, &text_of(&name));
    json.push_str(&format!(",\"pid\":{pid},\"window_title\":"));
    push_json_str(&mut json, &text_of(&title));
    json.push('}');
    unsafe { write_c_string(&json, out, out_len) }
}

/// The clip thread hears of every new window in front, so the shim need not ask again and again.
pub fn has_active_app_observer() -> bool {
    std::env::var_os("DISPLAY").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    const DOWN: u32 = crate::LEDE_TRAY_CMD_DICTATE_DOWN;
    const UP: u32 = crate::LEDE_TRAY_CMD_DICTATE_UP;

    /// Plays the moments at which GNOME ran `--toggle`, with a watcher that looks at every millisecond.
    fn play(starts: &[u64]) -> Vec<(u32, u64)> {
        play_with(starts, (500, 500))
    }

    fn play_with(starts: &[u64], delay: Delay) -> Vec<(u32, u64)> {
        let (mut key, mut out) = (HeldKey::default(), Vec::new());
        for t in 0..starts.last().unwrap() + 2000 {
            out.extend(key.silence(t, delay));
            if starts.contains(&t) {
                out.extend(key.pressed(t, delay));
            }
        }
        out
    }

    #[test]
    fn holding_the_key_of_gnome_is_one_press_and_one_release() {
        let held: Vec<u64> = std::iter::once(100).chain((600..2600).step_by(30)).collect();
        assert_eq!(play(&held), [(DOWN, 100), (UP, 2580)]);
    }

    #[test]
    fn a_late_repeat_does_not_cut_the_dictation() {
        let held: Vec<u64> = std::iter::once(100).chain((640..1200).step_by(30)).chain((1400..1900).step_by(30)).collect();
        assert_eq!(play(&held), [(DOWN, 100), (UP, 1880)]);
    }

    #[test]
    fn a_key_pressed_again_at_once_goes_on_with_the_dictation() {
        // Let go after 1480 and pressed again: that looks like a late repeat, and the next comes 500 ms later
        for again in [1560, 1630, 1700] {
            let first = std::iter::once(100).chain((600..1500).step_by(30));
            let held: Vec<u64> = first.chain([again]).chain((again + 500..3000).step_by(30)).collect();
            for delay in [(500, 500), ANY_DELAY] {
                assert_eq!(play_with(&held, delay), [(DOWN, 100), (UP, *held.last().unwrap())], "{again} {delay:?}");
            }
        }
    }

    #[test]
    fn repeats_without_their_press_are_one_press() {
        let held: Vec<u64> = (100..1500).step_by(30).collect();
        assert_eq!(play(&held), [(DOWN, 100), (UP, *held.last().unwrap())]);
    }

    #[test]
    fn a_tap_is_short_whenever_it_is_told() {
        assert_eq!(play(&[100]), [(DOWN, 100), (UP, 180)]);
        assert_eq!(play(&[100, 5000]), [(DOWN, 100), (UP, 180), (DOWN, 5000), (UP, 5080)]);
    }

    #[test]
    fn a_held_key_is_one_press_also_where_nobody_tells_the_delay() {
        for first in [200, 300, 500, 600, 660] {
            let held: Vec<u64> = std::iter::once(100).chain((100 + first..3000).step_by(30)).collect();
            assert_eq!(play_with(&held, ANY_DELAY), [(DOWN, 100), (UP, *held.last().unwrap())], "{first}");
        }
        assert_eq!(play_with(&[100, 1500], ANY_DELAY), [(DOWN, 100), (UP, 180), (DOWN, 1500), (UP, 1580)]);
        assert_eq!(play_with(&[100, 800], ANY_DELAY), [(DOWN, 100), (UP, 180), (DOWN, 800), (UP, 880)]);
    }

    #[test]
    fn two_quick_taps_are_two_taps() {
        assert_eq!(play(&[100, 350]), [(DOWN, 100), (UP, 180), (DOWN, 350), (UP, 430)]);
    }

    #[test]
    fn a_tap_when_the_first_repeat_would_come_is_a_tap() {
        // The end of one dictation and the start of the next, half a second apart
        for gap in [300, 410, 500, 600, 740, 800] {
            let next = 100 + gap;
            assert_eq!(play(&[100, next]), [(DOWN, 100), (UP, 180), (DOWN, next), (UP, next + 80)], "{gap}");
            // and the next one spoken with the key held
            let held: Vec<u64> = [100, next].into_iter().chain((next + 500..4000).step_by(30)).collect();
            assert_eq!(play(&held), [(DOWN, 100), (UP, 180), (DOWN, next), (UP, *held.last().unwrap())], "{gap} held");
        }
        assert_eq!(play(&[100, 600, 1100]), [(DOWN, 100), (UP, 180), (DOWN, 600), (UP, 680), (DOWN, 1100), (UP, 1180)]);
    }

    #[test]
    fn terminals_get_their_own_paste_key() {
        for app in ["gnome-terminal-server", "Gnome-terminal", "org.gnome.Ptyxis", "kitty", "foot", "konsole", "Xfce4-terminal"] {
            assert_eq!(how_to_paste(app), 1, "{app}");
        }
        for app in ["org.kde.konsole", "Alacritty", "kitty", "foot"] {
            assert_eq!(how_to_paste(app), 1, "{app}");
        }
        for app in ["XTerm", "st"] {
            assert_eq!(how_to_paste(app), 2, "{app}");
        }
        for app in ["gjs-console", "nautilus", "Thunar"] {
            assert_eq!(how_to_paste(app), 3, "{app}");
        }
        for app in ["firefox", "gnome-text-editor", "studio", "footnote", "priority", ""] {
            assert_eq!(how_to_paste(app), 0, "{app}");
        }
    }

    #[test]
    fn the_label_of_a_shortcut_is_written_for_people() {
        unsafe extern "C" {
            fn lede_linux_accel_label(accel: *const c_char, out: *mut c_char, size: usize);
        }
        for (accel, label) in [
            ("<Control><Alt>space", "Ctrl+Alt+Space"),
            ("<Primary><Shift>d", "Ctrl+Shift+D"),
            ("<Super>F9", "Super+F9"),
            ("Press <Control><Alt>space", "Ctrl+Alt+Space"),
            ("Ctrl+Alt+Space", "Ctrl+Alt+Space"),
            ("Meta+Alt++", "Alt+Super++"),
            ("", ""),
        ] {
            let mut out = [0 as c_char; 96];
            let accel = CString::new(accel).unwrap();
            unsafe { lede_linux_accel_label(accel.as_ptr(), out.as_mut_ptr(), out.len()) };
            assert_eq!(text_of(&out), label);
        }
    }

    #[test]
    fn a_key_of_kde_is_written_for_people() {
        unsafe extern "C" {
            fn lede_linux_qt_label(key: i32, out: *mut c_char, size: usize);
        }
        for (key, label) in [
            (0x0c00_0020, "Ctrl+Alt+Space"),
            (0x1200_0044, "Shift+Super+D"),
            (0x0100_0038, "F9"),
            (0x0400_0000 | 0x0100_0007, "Ctrl+Delete"),
            (0x1000_0e01, "Super+?"),
            (0, ""),
        ] {
            let mut out = [0 as c_char; 96];
            unsafe { lede_linux_qt_label(key, out.as_mut_ptr(), out.len()) };
            assert_eq!(text_of(&out), label);
        }
    }

    const LOG: &str = "BLOODHUSH_TEST_LOG";

    /// Runs only as the child of the test below, which gives it a PATH with stand-ins for the clipboard tools.
    #[test]
    fn copy_as_child() {
        if std::env::var_os(LOG).is_some() {
            assert_eq!(inject_text("my words", 1, 0), LEDE_INJECT_CLIPBOARD_ONLY);
            thread::sleep(Duration::from_millis(400)); // time for a restore that must not come
        }
    }

    #[test]
    fn the_text_is_copied_once_and_no_key_is_pressed() {
        let dir = std::env::temp_dir().join(format!("bloodhush-copy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for tool in ["xclip", "xsel", "xdotool"] {
            let script = format!("#!/bin/sh\necho \"{tool} $*: $(cat)\" >> \"${LOG}\"\n");
            std::fs::write(dir.join(tool), script).unwrap();
            std::fs::set_permissions(dir.join(tool), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let log = dir.join("log");
        let status = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "platform::linux::input::tests::copy_as_child"])
            .env("PATH", format!("{}:/usr/bin:/bin", dir.display()))
            .env(LOG, &log)
            .env_remove("WAYLAND_DISPLAY")
                .env_remove("DISPLAY")
            .env_remove("XDG_SESSION_TYPE")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .status()
            .unwrap();
        let calls = std::fs::read_to_string(&log).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(status.success());
        assert_eq!(calls, "xclip -selection clipboard: my words\n");
    }

    const DEAF: &str = "BLOODHUSH_TEST_DEAF_CLIPBOARD";

    /// Runs only as the child of the next test: like the app, whose `main` is not Rust's, it starts with the default SIGPIPE.
    #[test]
    fn copy_to_a_tool_that_ends_at_once() {
        let Some(careful) = std::env::var_os(DEAF) else { return };
        unsafe extern "C" {
            fn signal(signum: i32, handler: usize) -> usize;
        }
        unsafe { signal(13, 0) };
        if careful == "1" {
            crate::shim::ignore_sigpipe();
        }
        // more than a pipe holds, so the write is sure to meet the closed end
        assert_ne!(clipboard_set(&"my words ".repeat(40_000)), LEDE_OK);
    }

    #[test]
    fn a_clipboard_tool_that_ends_at_once_does_not_end_the_app() {
        use std::os::unix::process::ExitStatusExt;
        let dir = std::env::temp_dir().join(format!("bloodhush-deaf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for tool in ["xclip", "xsel"] {
            std::fs::write(dir.join(tool), "#!/bin/sh\nexit 1\n").unwrap();
            std::fs::set_permissions(dir.join(tool), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let run = |careful: &str| {
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "platform::linux::input::tests::copy_to_a_tool_that_ends_at_once"])
                .env("PATH", format!("{}:/usr/bin:/bin", dir.display()))
                .env(DEAF, careful)
                .env_remove("WAYLAND_DISPLAY")
                .env_remove("DISPLAY")
                .env_remove("XDG_SESSION_TYPE")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .status()
                .unwrap()
        };
        let (before, now) = (run("0"), run("1"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(before.signal(), Some(13), "this is what ended the app");
        assert!(now.success());
    }

    const NO_BUS: &str = "BLOODHUSH_TEST_NO_BUS";

    unsafe extern "C" {
        fn dlopen(file: *const c_char, how: core::ffi::c_int) -> *mut c_void;
    }

    /// Runs only as the child of the next test.
    #[test]
    fn wayland_without_a_bus_as_child() {
        if std::env::var_os(NO_BUS).is_none() {
            return;
        }
        let front = || unsafe {
            let mut out = [[0 as c_char; 256]; 3];
            let [app, name, title] = &mut out;
            let mut pid = 0;
            lede_linux_front_app(app.as_mut_ptr(), name.as_mut_ptr(), title.as_mut_ptr(), 256, &mut pid)
        };
        assert_eq!(unsafe { lede_linux_desktop_keys_start(std::ptr::null_mut()) }, LEDE_OK);
        // Loaded after the thread of the bus began, it can stop the app for ever
        let webkit = |how| unsafe { dlopen(c"libwebkit2gtk-4.1.so.0".as_ptr(), how) };
        let (lazy, only_if_loaded) = (1, 4);
        assert!(!webkit(lazy | only_if_loaded).is_null() || webkit(lazy).is_null());
        for _ in 0..20 {
            assert_eq!(front(), 0);
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(unsafe { lede_linux_paste_ask(0) }, LEDE_OK);
        assert_eq!(unsafe { lede_linux_desktop_key_remove() }, LEDE_ERR_UNSUPPORTED, "it could not look");
        shutdown();
    }

    #[test]
    fn wayland_without_a_session_bus_does_not_wait_for_ever() {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "platform::linux::input::tests::wayland_without_a_bus_as_child"])
            .envs([(NO_BUS, "1"), ("WAYLAND_DISPLAY", "none"), ("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nowhere")])
            .env_remove("DISPLAY")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        let status = loop {
            if let Some(status) = child.try_wait().unwrap() {
                break Some(status);
            }
            if Instant::now() > end {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            thread::sleep(Duration::from_millis(20));
        };
        assert!(status.expect("it hangs").success());
    }

    const SCREEN: &str = "BLOODHUSH_TEST_SCREEN";

    /// A field that prints its text whenever it changes. The clipboard holds a password, offered as KeePassXC does.
    /// With only a 2 in it, it pastes over a second connection to the screen, as Alacritty does.
    const FIELD: &str = r#"
import gi, sys
gi.require_version("Gtk", "3.0"); gi.require_version("Gdk", "3.0")
from gi.repository import Gtk, Gdk
w = Gtk.Window(title="field"); e = Gtk.Entry(); w.add(e)
for i, target in enumerate(["UTF8_STRING", "x-kde-passwordManagerHint"]):
    Gtk.selection_add_target(w, Gdk.SELECTION_CLIPBOARD, Gdk.Atom.intern(target, False), i)
w.connect("selection-get", lambda w, data, i, t: data.set(data.get_target(), 8, [b"older", b"secret"][i]))
e.connect("changed", lambda e: print(e.get_text(), flush=True))
def paste(e):
    if e.get_text() == "2":
        e.stop_emission_by_name("paste-clipboard")
        e.insert_text(Gtk.Clipboard.get_for_display(second, Gdk.SELECTION_CLIPBOARD).wait_for_text(), 1)
second = Gdk.Display.open(Gdk.Display.get_default().get_name()); e.connect("paste-clipboard", paste)
w.connect("focus-in-event", lambda *a: print("ready", flush=True))
w.show_all(); Gtk.selection_owner_set(w, Gdk.SELECTION_CLIPBOARD, 0); Gtk.main()
"#;

    /// Takes the keyboard, as a lock screen does.
    const LOCKER: &str = r#"
import gi
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, GLib
print(int(Gdk.keyboard_grab(Gdk.get_default_root_window(), True, 0)), flush=True)
GLib.MainLoop().run()
"#;

    /// Prints the text on the clipboard, and what it says about keeping it.
    const CLIPBOARD: &str = r#"
import gi
gi.require_version("Gtk", "3.0"); gi.require_version("Gdk", "3.0")
from gi.repository import Gtk, Gdk
clip = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
told = clip.wait_for_contents(Gdk.Atom.intern("x-kde-passwordManagerHint", False))
print(clip.wait_for_text(), told.get_data().decode() if told else "no hint")
"#;

    fn until(what: &str, mut is: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(10);
        while !is() {
            assert!(Instant::now() < end, "waited for {what}");
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// Runs only as the child of the test below, on a screen of its own.
    #[test]
    fn keys_and_paste_as_child() {
        use std::io::BufRead;
        use std::sync::Mutex;
        if std::env::var_os(SCREEN).is_none() {
            return;
        }
        let press = |words: &str| assert!(Command::new("xdotool").args(words.split(' ')).status().unwrap().success());
        let queues = Arc::new(ShimQueues { ipc_inbox: Arc::default(), tray_cmds: Mutex::default(), key_events: Mutex::default() });
        let rust = Arc::as_ptr(&queues) as *mut c_void;
        assert_eq!(unsafe { lede_linux_keys_start(rust) }, LEDE_OK);
        let told = || queues.key_events.lock().unwrap().drain(..).map(|e| (e.kind, e.raw_keycode, e.modifiers)).collect::<Vec<_>>();
        // When F12 is heard, everything before it was
        let heard = || {
            press("key F12");
            let mut all = told();
            until("F12", || {
                all.extend(told());
                all.last().is_some_and(|e| (e.0, e.1) == (2, 96))
            });
            all.retain(|e| e.1 != 96);
            all
        };

        assert_eq!(unsafe { lede_linux_key_repeat() }, 321, "the X server knows the delay of a held key");
        press("key h i comma 1");
        assert_eq!(heard(), [], "typing stays in the thread");
        press("keydown 50 key 43 keyup 50");
        assert_eq!(heard(), [(3, 50, 1), (1, 0, 1), (2, 0, 1), (3, 50, 0)], "a capital letter has no name");
        press("keydown 105 sleep 0.1 keyup 105");
        assert_eq!(heard(), [(3, 105, 8), (3, 105, 0)]);
        press("key F9");
        assert_eq!(heard(), [(1, 75, 0), (2, 75, 0)]);

        let mut locker = Command::new("python3").args(["-I", "-c", LOCKER]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let mut grabbed = String::new();
        std::io::BufReader::new(locker.stdout.take().unwrap()).read_line(&mut grabbed).unwrap();
        assert_eq!(grabbed.trim(), "0");
        unsafe { lede_linux_keys_locked(true) };
        press("key F9");
        press("keydown 105 sleep 0.1 keyup 105");
        thread::sleep(Duration::from_millis(150));
        assert_eq!(told(), [], "what is pressed on the lock screen stays there");
        locker.kill().unwrap();
        locker.wait().unwrap();
        press("key F9");
        // The thread asks for the keyboard itself to find that out. A key let go in that moment is missed, and told half a second later
        let mut after = told();
        until("it crashed and never said that it is gone", || {
            after.extend(told());
            after == [(1, 75, 0), (2, 75, 0)]
        });

        let mut field = Command::new("python3").args(["-I", "-c", FIELD]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let text = Arc::new(Mutex::new(String::new()));
        let (lines, sink) = (std::io::BufReader::new(field.stdout.take().unwrap()).lines(), Arc::clone(&text));
        thread::spawn(move || lines.map_while(Result::ok).for_each(|l| *sink.lock().unwrap() = l));
        until("the field", || *text.lock().unwrap() == "ready");

        // Super+Shift+D: also written by the app in front, unless it is ours alone. NumLock makes no difference
        let chord = "keydown 133 keydown 50 key 40 keyup 50 keyup 133";
        let d = 40 | (0x41 << 16);
        let chord_told = [(3, 133, 0x40), (3, 50, 0x41), (1, 40, 0x41), (2, 40, 0x41), (3, 50, 0x40), (3, 133, 0)];
        assert_eq!(hold_back_chords(&[d, 41 | (0x14 << 16)]), 0, "nobody else has them");
        for lock in ["", "key 77", "key 66", "key 77", "key 66"] {
            if !lock.is_empty() {
                press(lock);
            }
            press(chord);
            let heard: Vec<_> = heard().into_iter().filter(|e| e.1 != 66 && e.1 != 77).collect();
            assert_eq!(heard, chord_told, "we hear it as before");
            assert_eq!(*text.lock().unwrap(), "ready", "the app in front does not, {lock}");
        }
        press("key 41");
        until("a plain f", || *text.lock().unwrap() == "f");
        assert_eq!(hold_back_chords(&[40 | (0x40 << 16), d]), 1, "openbox shows the desktop with Super+D, and tells us so");
        assert_eq!(hold_back_chords(&[]), 0);
        press(chord);
        until("no longer ours", || *text.lock().unwrap() == "fD");
        press("key ctrl+a BackSpace");
        until("an empty field", || text.lock().unwrap().is_empty());
        heard();

        assert_eq!(inject_text("One.", 100, 0), LEDE_OK);
        assert_eq!(inject_text("Two.", 100, 0), LEDE_OK, "before the old clipboard came back");
        until("a space between two dictations", || *text.lock().unwrap() == "One. Two.");
        assert_eq!(heard(), [], "a paste presses Ctrl, and that is not the person");
        press("key x");
        assert_eq!(inject_text("Three.", 100, 0), LEDE_OK);
        until("the third, where nobody knows what is there", || *text.lock().unwrap() == "One. Two.xThree.");
        thread::sleep(Duration::from_millis(300));
        press("key ctrl+a 2");
        assert_eq!(inject_text("Four.", 100, 0), LEDE_OK, "the app in front took it, over another connection");
        until("the fourth", || *text.lock().unwrap() == "2Four.");
        thread::sleep(Duration::from_millis(300));
        press("key ctrl+a ctrl+v");
        until("the old clipboard", || *text.lock().unwrap() == "older");
        let clipboard = || {
            let out = Command::new("python3").args(["-I", "-c", CLIPBOARD]).stderr(Stdio::null()).output().unwrap();
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        assert_eq!(clipboard(), "older secret", "a password is still marked as one");
        press("key ctrl+a x ctrl+a ctrl+c");
        until("a copy in the field", || clipboard() == "x no hint");
        unsafe { lede_linux_clip_adopt() };
        thread::sleep(Duration::from_millis(300));
        field.kill().unwrap();
        field.wait().unwrap();
        assert_eq!(clipboard(), "x no hint", "taken over, so it outlives its owner");

        until("no window in front", || unsafe {
            let mut out = [[0 as c_char; 256]; 3];
            let [app, name, title] = &mut out;
            let mut pid = 0;
            lede_linux_front_app(app.as_mut_ptr(), name.as_mut_ptr(), title.as_mut_ptr(), 256, &mut pid) == 0
        });
        assert_ne!(inject_text("to nobody", 100, 0), LEDE_OK, "nobody took it");
        unsafe { lede_linux_keys_stop() };
        shutdown();
    }

    #[test]
    fn keys_and_paste_on_a_real_screen() {
        let has = |tool: &str| Command::new("sh").args(["-c", &format!("command -v {tool}")]).stdout(Stdio::null()).status().unwrap().success();
        let gtk = || Command::new("python3").args(["-I", "-c", "import gi; gi.require_version('Gtk', '3.0')"]).stderr(Stdio::null()).status().is_ok_and(|s| s.success());
        if !(has("Xvfb") && has("openbox") && has("xdotool") && gtk()) {
            assert!(std::env::var_os("CI").is_none(), "needs xvfb openbox xdotool python3-gi gir1.2-gtk-3.0");
            eprintln!("not run: needs xvfb openbox xdotool python3-gi gir1.2-gtk-3.0");
            return;
        }
        use std::io::BufRead;
        let quiet = |c: &mut Command| c.stdin(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        let mut screen = quiet(Command::new("Xvfb").args(["-displayfd", "1", "-screen", "0", "800x600x24", "-nolisten", "tcp", "-ardelay", "321"]).stdout(Stdio::piped()));
        let mut number = String::new();
        std::io::BufReader::new(screen.stdout.take().unwrap()).read_line(&mut number).unwrap();
        let display = format!(":{}", number.trim());
        let mut manager = quiet(Command::new("openbox").env("DISPLAY", &display));
        thread::sleep(Duration::from_millis(700));
        let out = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "platform::linux::input::tests::keys_and_paste_as_child", "--nocapture"])
            .env("DISPLAY", &display)
            .env(SCREEN, "1")
            .env_remove("WAYLAND_DISPLAY")
            .env_remove("XAUTHORITY")
            .envs([("XDG_SESSION_TYPE", "x11"), ("GDK_BACKEND", "x11"), ("NO_AT_BRIDGE", "1")])
            .stdin(Stdio::null())
            .output()
            .unwrap();
        for p in [&mut manager, &mut screen] {
            let _ = p.kill();
            let _ = p.wait();
        }
        assert!(out.status.success(), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    }
}
