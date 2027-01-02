//! Puts a finished text where the cursor is: clipboard, Ctrl+V, and the old clipboard back.
//!
//! All of it runs on a thread of its own, which also waits until the old clipboard may come back.

use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND};
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
    TokenIntegrityLevel,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData, GetClipboardSequenceNumber, OpenClipboard,
    RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentProcessId, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, GetForegroundWindow, GetWindowThreadProcessId, HWND_MESSAGE, WINDOW_EX_STYLE,
    WINDOW_STYLE,
};
use windows::core::{PCWSTR, w};

use super::keys;
use crate::paste_policy::lede_internal_needs_space;
use crate::shim::lede_internal_press_waits;
use crate::{
    LEDE_ERR_INTERNAL, LEDE_INJECT_CLIPBOARD_ONLY, LEDE_INJECT_COPIED_ELEVATED, LEDE_INJECT_FLAG_KEEP_CLIPBOARD,
    LEDE_INJECT_FLAG_RETURN, LEDE_INJECT_FLAG_TERMINAL_SHIFT, LEDE_INJECT_LATER, LEDE_INJECT_OWN_WINDOW, LEDE_OK,
};

const CF_UNICODETEXT: u32 = 13;
/// More than this is not kept: reading it would hold up the text.
const KEEP_AT_MOST: usize = 64 * 1024 * 1024;
const READ_FOR_AT_MOST: Duration = Duration::from_millis(250);
/// A person who holds a key for longer than this does not notice that it is let go for them.
const WAIT_FOR_MODIFIERS: Duration = Duration::from_millis(1000);
/// Nobody tells when the app has taken the text. A Return that comes first would send an empty message.
const RETURN_AFTER: Duration = Duration::from_millis(150);
/// A person who holds a key for that long after the text speaks the next one. Then Return comes before that text.
const RETURN_LOOKS_AGAIN: Duration = Duration::from_millis(20);

type Formats = Vec<(u32, Vec<u8>)>;

enum Job {
    Paste { text: String, restore_ms: u32, flags: u32, answer: Sender<i32> },
    Set { text: String, answer: Sender<i32> },
    Stop(Sender<()>),
}

static JOBS: Mutex<Option<Sender<Job>>> = Mutex::new(None);

/// What the last paste left behind, for the space between two dictations.
struct Behind {
    window: isize,
    last: char,
    at_ms: u64,
}

/// The old clipboard, and the state of the clipboard in which it may come back.
struct Waiting {
    old: Formats,
    due: Instant,
    only_if: u32,
}

/// Formats that hold a handle of the window system instead of memory. Windows makes the useful ones anew from others.
fn is_plain_memory(format: u32) -> bool {
    !matches!(format, 2 | 3 | 9 | 14 | 0x80..=0x8E | 0x200..=0x3FF)
}

fn private_formats() -> [u32; 3] {
    static IDS: OnceLock<[u32; 3]> = OnceLock::new();
    *IDS.get_or_init(|| unsafe {
        [
            RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")),
            RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory")),
            RegisterClipboardFormatW(w!("CanUploadToCloudClipboard")),
        ]
    })
}

/// Asks the history of Windows, its cloud and clipboard managers to look away.
fn private_marks() -> Formats {
    private_formats().iter().map(|&id| (id, vec![0u8; 4])).collect()
}

fn text_format(text: &str) -> (u32, Vec<u8>) {
    // Edit fields of Windows want CR LF
    let text = text.replace("\r\n", "\n").replace('\n', "\r\n");
    (CF_UNICODETEXT, text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect())
}

/// The open clipboard. Without an owner window it refuses data. The window goes as soon as it is closed, because the next
/// program that copies sends a message to the owner and would wait for a thread that sleeps.
struct Clipboard(HWND);

impl Clipboard {
    /// Another program may hold it for a moment.
    fn open() -> Option<Self> {
        let owner = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0), w!("STATIC"), PCWSTR::null(), WINDOW_STYLE(0), 0, 0, 0, 0,
                Some(HWND_MESSAGE), None, None, None,
            )
        }
        .ok()?;
        for turn in 0..25 {
            if unsafe { OpenClipboard(Some(owner)) }.is_ok() {
                return Some(Self(owner));
            }
            std::thread::sleep(Duration::from_millis(if turn < 5 { 2 } else { 10 }));
        }
        let _ = unsafe { DestroyWindow(owner) };
        None
    }

    fn read_all(&self) -> Option<Formats> {
        let started = Instant::now();
        let mut out: Formats = Vec::new();
        let (mut format, mut total) = (0, 0);
        loop {
            format = unsafe { EnumClipboardFormats(format) };
            if format == 0 {
                return Some(out);
            }
            if format == private_formats()[0] {
                // The owner asks clipboard managers to look away. That holds for the copy that comes back, too.
                out.push((format, vec![0u8; 4]));
                continue;
            }
            if !is_plain_memory(format) || private_formats().contains(&format) {
                continue;
            }
            let Ok(handle) = (unsafe { GetClipboardData(format) }) else { continue };
            let memory = HGLOBAL(handle.0);
            unsafe {
                let size = GlobalSize(memory);
                total += size;
                if total > KEEP_AT_MOST || started.elapsed() > READ_FOR_AT_MOST {
                    return None;
                }
                let p = GlobalLock(memory) as *const u8;
                if !p.is_null() {
                    out.push((format, std::slice::from_raw_parts(p, size).to_vec()));
                    let _ = GlobalUnlock(memory);
                }
            }
        }
    }

    fn write(&self, formats: &Formats) -> bool {
        if unsafe { EmptyClipboard() }.is_err() {
            return false;
        }
        let mut wrote = formats.is_empty();
        for (format, bytes) in formats {
            unsafe {
                let Ok(memory) = GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1)) else { continue };
                let p = GlobalLock(memory) as *mut u8;
                if p.is_null() {
                    let _ = GlobalFree(Some(memory));
                    continue;
                }
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), p, bytes.len());
                let _ = GlobalUnlock(memory);
                match SetClipboardData(*format, Some(HANDLE(memory.0))) {
                    Ok(_) => wrote = true,
                    Err(_) => {
                        let _ = GlobalFree(Some(memory));
                    }
                }
            }
        }
        wrote
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
            let _ = DestroyWindow(self.0);
        }
    }
}

fn integrity(process: HANDLE) -> Option<u32> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(process, TOKEN_QUERY, &mut token).ok()?;
        let mut buf = [0u64; 16];
        let mut len = 0;
        let got = GetTokenInformation(token, TokenIntegrityLevel, Some(buf.as_mut_ptr().cast()), size_of_val(&buf) as u32, &mut len);
        let _ = CloseHandle(token);
        got.ok()?;
        let sid = (*(buf.as_ptr() as *const TOKEN_MANDATORY_LABEL)).Label.Sid;
        Some(*GetSidSubAuthority(sid, u32::from(*GetSidSubAuthorityCount(sid)) - 1))
    }
}

/// Windows lets no key through to a program with more rights. One that does not even say what rights it has, has more.
fn has_more_rights(pid: u32) -> bool {
    unsafe {
        let own = integrity(GetCurrentProcess()).unwrap_or(0x2000);
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return true };
        let theirs = integrity(process);
        let _ = CloseHandle(process);
        theirs.is_none_or(|level| level > own)
    }
}

fn modifiers_down() -> Vec<u16> {
    [0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C].into_iter().filter(|&vk| keys::is_down(vk)).collect()
}

/// Ctrl+V while the dictation key is still held would be another shortcut. `false`: a key went down again, and with it
/// the next dictation begins. To let go of that key here would end it.
fn wait_for_modifiers() -> bool {
    let started = Instant::now();
    loop {
        if lede_internal_press_waits() {
            return false;
        }
        let down = modifiers_down();
        if down.is_empty() {
            return true;
        }
        if started.elapsed() > WAIT_FOR_MODIFIERS {
            let _ = keys::send(&down.iter().map(|&vk| keys::key_input(vk, true)).collect::<Vec<_>>());
            return true;
        }
        std::thread::sleep(Duration::from_millis(4));
    }
}

fn press_paste(shift: bool) -> bool {
    let chord: &[u16] = if shift { &[0xA2, 0xA0, 0x56] } else { &[0xA2, 0x56] };
    let inputs: Vec<_> = chord
        .iter()
        .map(|&vk| keys::key_input(vk, false))
        .chain(chord.iter().rev().map(|&vk| keys::key_input(vk, true)))
        .collect();
    keys::send(&inputs)
}

#[derive(Default)]
struct Worker {
    waiting: Option<Waiting>,
    behind: Option<Behind>,
    /// Return follows at this time, in this window.
    press_return: Option<(Instant, isize)>,
}

impl Worker {
    /// With Ctrl or Alt held it would be another shortcut, so it waits for the keys.
    fn press_return_now(&mut self) {
        let Some((_, window)) = self.press_return else { return };
        if unsafe { GetForegroundWindow() }.0 as isize != window {
            self.press_return = None;
        } else if modifiers_down().is_empty() {
            self.press_return = None;
            self.behind = None;
            let _ = keys::send(&[keys::key_input(0x0D, false), keys::key_input(0x0D, true)]);
        } else {
            self.press_return = Some((Instant::now() + RETURN_LOOKS_AGAIN, window));
        }
    }

    fn set_plain(&mut self, text: &str) -> bool {
        self.waiting = None;
        Clipboard::open().is_some_and(|c| c.write(&vec![text_format(text)]))
    }

    fn paste(&mut self, text: &str, restore_ms: u32, flags: u32) -> i32 {
        let front = unsafe { GetForegroundWindow() };
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(front, Some(&mut pid)) };
        let own = pid != 0 && pid == unsafe { GetCurrentProcessId() };
        let plan = if front.is_invalid() {
            LEDE_INJECT_CLIPBOARD_ONLY
        } else if own {
            LEDE_INJECT_OWN_WINDOW
        } else if has_more_rights(pid) {
            LEDE_INJECT_COPIED_ELEVATED
        } else {
            LEDE_OK
        };
        // Before the clipboard is touched: a paste that is put off leaves nothing behind
        if (own || plan == LEDE_OK) && !wait_for_modifiers() {
            return LEDE_INJECT_LATER;
        }
        if let Some((at, _)) = self.press_return {
            std::thread::sleep(at.saturating_duration_since(Instant::now()));
            self.press_return_now();
            std::thread::sleep(RETURN_LOOKS_AGAIN);
        }
        if plan != LEDE_OK {
            if !self.set_plain(text) {
                return LEDE_ERR_INTERNAL;
            }
            if own {
                // A search or name field of this app takes the text, elsewhere this does nothing
                press_paste(false);
            }
            return plan;
        }

        let terminal = flags & LEDE_INJECT_FLAG_TERMINAL_SHIFT != 0;
        let mut text = std::borrow::Cow::Borrowed(text);
        let sticks = self.behind.as_ref().is_some_and(|b| {
            !terminal
                && b.window == front.0 as isize
                && keys::last_typed_ms() <= b.at_ms
                && lede_internal_needs_space(b.last.into(), text.chars().next().map_or(0, u32::from))
        });
        if sticks {
            text = format!(" {text}").into();
        }

        if flags & LEDE_INJECT_FLAG_KEEP_CLIPBOARD != 0 {
            if !self.set_plain(&text) {
                return LEDE_ERR_INTERNAL;
            }
        } else {
            let Some(clipboard) = Clipboard::open() else { return LEDE_ERR_INTERNAL };
            // A second dictation before the old clipboard came back: what counts is still the old one
            let old = match self.waiting.take() {
                Some(w) if w.only_if == unsafe { GetClipboardSequenceNumber() } => Some(w.old),
                _ => clipboard.read_all(),
            };
            let mut formats = vec![text_format(&text)];
            formats.extend(private_marks());
            if !clipboard.write(&formats) {
                return LEDE_ERR_INTERNAL;
            }
            drop(clipboard);
            self.waiting = old.map(|old| Waiting {
                old,
                due: Instant::now() + WAIT_FOR_MODIFIERS * 2,
                only_if: unsafe { GetClipboardSequenceNumber() },
            });
        }

        if lede_internal_press_waits() {
            self.bring_back();
            return LEDE_INJECT_LATER;
        }
        if unsafe { GetForegroundWindow() } != front || !press_paste(terminal) {
            self.set_plain(&text);
            return LEDE_INJECT_CLIPBOARD_ONLY;
        }
        if let Some(w) = &mut self.waiting {
            w.due = Instant::now() + Duration::from_millis(restore_ms.clamp(50, 5000).into());
        }
        self.behind = text.chars().next_back().map(|last| Behind {
            window: front.0 as isize,
            last,
            at_ms: crate::shim::monotonic_elapsed_ms(),
        });
        if flags & LEDE_INJECT_FLAG_RETURN != 0 {
            self.press_return = Some((Instant::now() + RETURN_AFTER, front.0 as isize));
        }
        LEDE_OK
    }

    /// Only when nobody else has used the clipboard since.
    fn bring_back(&mut self) {
        let Some(w) = self.waiting.take() else { return };
        if w.only_if != unsafe { GetClipboardSequenceNumber() } {
            return;
        }
        if let Some(clipboard) = Clipboard::open()
            && w.only_if == unsafe { GetClipboardSequenceNumber() }
        {
            let mut formats = w.old;
            if !formats.is_empty() {
                // It is in the history already
                formats.extend(private_marks().into_iter().skip(1));
            }
            clipboard.write(&formats);
        }
    }

    fn run(&mut self, jobs: mpsc::Receiver<Job>) {
        loop {
            let return_at = self.press_return.map(|(at, _)| at);
            let due = self.waiting.as_ref().map(|w| w.due).into_iter().chain(return_at).min();
            let next = match due {
                Some(due) => jobs.recv_timeout(due.saturating_duration_since(Instant::now())),
                None => jobs.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match next {
                Ok(Job::Paste { text, restore_ms, flags, answer }) => {
                    let _ = answer.send(self.paste(&text, restore_ms, flags));
                }
                Ok(Job::Set { text, answer }) => {
                    let _ = answer.send(if self.set_plain(&text) { LEDE_OK } else { LEDE_ERR_INTERNAL });
                }
                Err(RecvTimeoutError::Timeout) => {
                    let now = Instant::now();
                    if return_at.is_some_and(|at| at <= now) {
                        self.press_return_now();
                    }
                    if self.waiting.as_ref().is_some_and(|w| w.due <= now) {
                        self.bring_back();
                    }
                }
                Ok(Job::Stop(done)) => {
                    self.bring_back();
                    let _ = done.send(());
                    return;
                }
                Err(RecvTimeoutError::Disconnected) => return self.bring_back(),
            }
        }
    }
}

fn ask(job: impl FnOnce(Sender<i32>) -> Job) -> i32 {
    let (answer, wait) = mpsc::channel();
    let Ok(mut jobs) = JOBS.lock() else { return LEDE_ERR_INTERNAL };
    let mut job = job(answer);
    for _ in 0..2 {
        if let Some(tx) = jobs.as_ref() {
            match tx.send(job) {
                Ok(()) => {
                    drop(jobs);
                    return wait.recv().unwrap_or(LEDE_ERR_INTERNAL);
                }
                Err(mpsc::SendError(back)) => job = back,
            }
        }
        let (tx, rx) = mpsc::channel();
        let started = std::thread::Builder::new().name("paste".into()).spawn(move || Worker::default().run(rx));
        if started.is_err() {
            break;
        }
        *jobs = Some(tx);
    }
    LEDE_ERR_INTERNAL
}

pub fn inject(text: &str, restore_ms: u32, flags: u32) -> i32 {
    ask(|answer| Job::Paste { text: text.to_owned(), restore_ms, flags, answer })
}

pub fn set(text: &str) -> i32 {
    ask(|answer| Job::Set { text: text.to_owned(), answer })
}

/// The old clipboard comes back before the app ends.
pub fn shutdown() {
    if let Ok(mut jobs) = JOBS.lock()
        && let Some(tx) = jobs.take()
    {
        let (done, wait) = mpsc::channel();
        if tx.send(Job::Stop(done)).is_ok() {
            let _ = wait.recv_timeout(Duration::from_secs(1));
        }
    }
}

/// The text that another program would get. Empty while somebody else holds the clipboard.
#[cfg(test)]
pub fn on_the_clipboard() -> String {
    let all = Clipboard::open().and_then(|c| c.read_all()).unwrap_or_default();
    let bytes = all.into_iter().find(|(format, _)| *format == CF_UNICODETEXT).map_or(Vec::new(), |(_, bytes)| bytes);
    let units: Vec<u16> = bytes.chunks(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|&u| u != 0).collect();
    String::from_utf16_lossy(&units)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_gets_the_line_ends_of_windows_and_an_end() {
        let (format, bytes) = text_format("a\nб\r\nc");
        let units: Vec<u16> = bytes.chunks(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        assert_eq!(format, CF_UNICODETEXT);
        assert_eq!(String::from_utf16(&units).unwrap(), "a\r\nб\r\nc\0");
    }

    #[test]
    fn handles_of_the_window_system_are_not_copied_as_memory() {
        for f in [2, 3, 9, 14, 0x82, 0x300] {
            assert!(!is_plain_memory(f), "{f:#x}");
        }
        for f in [1, 8, 13, 15, 17, 0xC001] {
            assert!(is_plain_memory(f), "{f:#x}");
        }
    }
}
