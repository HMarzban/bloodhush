//! Real keys into another program on this desktop, and what arrives there. It presses keys, moves the pointer and uses the
//! clipboard, so it runs only when it is asked for, and not while somebody works here:
//!
//!   cargo test on_a_real_desktop -- --ignored
//!
//! On Linux the same has a screen of its own: `keys_and_paste_on_a_real_screen` in `linux/input.rs`.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, INPUT, INPUT_0, INPUT_MOUSE, MAP_VIRTUAL_KEY_TYPE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, MapVirtualKeyW, SendInput,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DispatchMessageW, ES_MULTILINE, GetForegroundWindow, GetMessageW, GetWindowTextLengthW, GetWindowTextW,
    GetWindowThreadProcessId, MSG, SendMessageW, SetCursorPos, TranslateMessage, WINDOW_STYLE, WM_CHAR, WM_KEYDOWN, WM_PASTE, WS_EX_TOPMOST,
    WS_POPUP, WS_VISIBLE,
};
use windows::core::w;

use super::{keys, paste};
use crate::shim::ShimQueues;
use crate::{LEDE_INJECT_FLAG_RETURN, LEDE_OK};

const EM_SETSEL: u32 = 0xB1;
const CTRL_V: usize = 0x16;
const FIELD: &str = "BLOODHUSH_TEST_FIELD";
const LCTRL: u16 = 0xA2;
const RCTRL: u16 = 0xA3;
const LSHIFT: u16 = 0xA0;
const ENTER: u16 = 0x0D;
const F9: u16 = 0x78;
/// On no keyboard here. When it is heard, everything before it was.
const F24: u16 = 0x87;

/// Another program with an edit field, which prints its text whenever it changes. Runs only as the child of the test below.
#[test]
fn field_as_child() {
    if std::env::var_os(FIELD).is_none() {
        return;
    }
    let style = WS_POPUP | WS_VISIBLE | WINDOW_STYLE(ES_MULTILINE as u32);
    let field = unsafe { CreateWindowExW(WS_EX_TOPMOST, w!("EDIT"), None, style, 100, 100, 400, 200, None, None, None, None) }.unwrap();
    let (mut msg, mut said) = (MSG::default(), String::from("?"));
    loop {
        let mut text = [0u16; 512];
        let n = unsafe { GetWindowTextW(field, &mut text) } as usize;
        let text = String::from_utf16_lossy(&text[..n]);
        if text != said {
            println!("field {text:?}");
            std::io::stdout().flush().unwrap();
            said = text;
        }
        if unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 <= 0 {
            return;
        }
        unsafe {
            // This field does not know Ctrl+A by itself
            if msg.message == WM_KEYDOWN && msg.wParam.0 == usize::from(b'A') && GetKeyState(0x11) < 0 {
                SendMessageW(field, EM_SETSEL, Some(WPARAM(0)), Some(LPARAM(-1)));
                continue;
            }
            let before = GetWindowTextLengthW(field);
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
            // Windows reads every new clipboard for its history, and who asks in that moment is refused. A plain field then pastes
            // nothing, 2 times of 1996, although the app did all it should. A browser asks again, and so does this one, and says so
            for again in 1..=20 {
                if msg.message != WM_CHAR || msg.wParam.0 != CTRL_V || GetWindowTextLengthW(field) != before {
                    break;
                }
                eprintln!("nothing came from the clipboard, asked again: {again}");
                std::thread::sleep(Duration::from_millis(5));
                SendMessageW(field, WM_PASTE, None, None);
            }
        }
    }
}

fn send(keys: &[INPUT]) {
    assert_eq!(unsafe { SendInput(keys, size_of::<INPUT>() as i32) } as usize, keys.len(), "Windows takes no keys here");
}

/// A key as a person presses it: it has a place on the keyboard, and not our mark.
fn key(vk: u16, up: bool) {
    let mut input = keys::key_input(vk, up);
    unsafe {
        input.Anonymous.ki.dwExtraInfo = 0;
        input.Anonymous.ki.wScan = MapVirtualKeyW(vk.into(), MAP_VIRTUAL_KEY_TYPE(0)) as u16;
    }
    send(&[input]);
}

fn tap(vk: u16) {
    key(vk, false);
    key(vk, true);
}

fn with(modifier: u16, vk: u16) {
    key(modifier, false);
    tap(vk);
    key(modifier, true);
}

fn until<T: std::fmt::Debug + PartialEq>(what: &str, want: T, mut is: impl FnMut() -> T) {
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        let now = is();
        if now == want {
            return;
        }
        assert!(Instant::now() < end, "{what}: waited for {want:?}, there is {now:?}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
#[ignore = "presses keys and uses the clipboard of this desktop"]
fn keys_and_paste_on_a_real_desktop() {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "platform::windows::desktop_test::field_as_child", "--nocapture"])
        .env(FIELD, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let text = Arc::new(Mutex::new(String::from("no field")));
    let (lines, sink) = (BufReader::new(child.stdout.take().unwrap()).lines(), Arc::clone(&text));
    std::thread::spawn(move || {
        for line in lines.map_while(Result::ok) {
            if let Some((_, said)) = line.split_once("field \"") {
                *sink.lock().unwrap() = said.trim_end_matches('"').into();
            }
        }
    });
    let field = || text.lock().unwrap().clone();
    let pid = child.id();
    let all = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| type_and_paste(pid, &field)));
    paste::shutdown();
    let _ = child.kill();
    let _ = child.wait();
    if let Err(why) = all {
        std::panic::resume_unwind(why);
    }
}

fn type_and_paste(pid: u32, field: &dyn Fn() -> String) {
    until("the field", String::new(), field);
    // A click, as a person brings a window to the front
    unsafe { SetCursorPos(300, 200) }.unwrap();
    let mouse = |flags| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dwFlags: flags, ..Default::default() } } };
    send(&[mouse(MOUSEEVENTF_LEFTDOWN), mouse(MOUSEEVENTF_LEFTUP)]);
    until("the field in front", pid, || {
        let mut front = 0;
        unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut front)) };
        front
    });

    let queues = Arc::new(ShimQueues { ipc_inbox: Arc::default(), tray_cmds: Mutex::default(), key_events: Mutex::default() });
    let rust = Arc::as_ptr(&queues) as *mut core::ffi::c_void;
    assert_eq!(keys::start(rust), LEDE_OK);
    let heard = || -> Vec<(u8, u16, u32)> {
        tap(F24);
        let mut all = VecDeque::new();
        until("the last key", true, || {
            all.extend(queues.key_events.lock().unwrap().drain(..).map(|e| (e.kind, e.raw_keycode, e.modifiers)));
            all.back().is_some_and(|e| e.0 == 2 && e.1 == F24)
        });
        all.into_iter().filter(|e| e.1 != F24).collect()
    };

    tap(b'H'.into());
    tap(b'I'.into());
    assert_eq!(heard(), [], "typing stays in the thread");
    until("typing", "hi".into(), field);
    with(LSHIFT, b'D'.into());
    assert_eq!(heard(), [(3, LSHIFT, 1), (1, 0, 1), (2, 0, 1), (3, LSHIFT, 0)], "a capital letter has no name");
    until("a capital letter", "hiD".into(), field);
    tap(F9);
    assert_eq!(heard(), [(1, F9, 0), (2, F9, 0)]);

    // Ctrl+A is ours alone: the app in front selects nothing, so the next letter replaces nothing
    let told = [(3, LCTRL, 4), (1, b'A'.into(), 4), (2, b'A'.into(), 4), (3, LCTRL, 0)];
    keys::hold_back(&[u32::from(b'A') | (4 << 16)]);
    with(LCTRL, b'A'.into());
    assert_eq!(heard(), told, "we hear it");
    tap(b'X'.into());
    until("a chord of ours", "hiDx".into(), field);
    keys::hold_back(&[]);
    with(LCTRL, b'A'.into());
    tap(b'Y'.into());
    until("no longer ours", "y".into(), field);
    keys::keep_while_speaking(&[ENTER.into()]);
    tap(ENTER);
    tap(b'Z'.into());
    until("Enter ends the recording and no line", "yz".into(), field);
    keys::keep_while_speaking(&[]);
    with(LCTRL, b'A'.into());
    tap(0x08);
    until("an empty field", String::new(), field);

    assert_eq!(paste::set("older"), LEDE_OK);
    heard();
    assert_eq!(paste::inject("One.", 2000, 0), LEDE_OK);
    until("the first", "One.".into(), field);
    assert_eq!(paste::inject("Two.", 100, 0), LEDE_OK, "before the old clipboard came back");
    until("a space between two dictations", "One. Two.".into(), field);
    assert_eq!(heard(), [], "a paste presses Ctrl, and that is not the person");
    until("the old clipboard", "older".into(), paste::on_the_clipboard);
    tap(b'X'.into());
    until("a letter", "One. Two.x".into(), field);

    // The key of the dictation is still down when the text is there
    key(RCTRL, false);
    let letting_go = std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(150));
        key(RCTRL, true);
    });
    assert_eq!(paste::inject("Three.", 100, LEDE_INJECT_FLAG_RETURN), LEDE_OK);
    letting_go.join().unwrap();
    until("the third and Return", r"One. Two.xThree.\r\n".into(), field);
    until("the old clipboard again", "older".into(), paste::on_the_clipboard);
    with(LCTRL, b'V'.into());
    until("it pastes as before", r"One. Two.xThree.\r\nolder".into(), field);
    assert_eq!(keys::stop(rust), LEDE_OK);
}
