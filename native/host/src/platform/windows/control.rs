//! One running copy per user: a second start, `--toggle` and `--quit` hand their wish to the first through a named pipe.
//! The pipe carries the user's SID in its name and lets in nobody else.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{CloseHandle, ERROR_FILE_NOT_FOUND, ERROR_PIPE_CONNECTED, ERROR_PIPE_BUSY, HANDLE, HLOCAL, LocalFree};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{GetTokenInformation, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER, TokenUser};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_NONE, FlushFileBuffers,
    OPEN_EXISTING, PIPE_ACCESS_DUPLEX, ReadFile, SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT, WriteFile,
};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeServerProcessId, PIPE_READMODE_MESSAGE,
    PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_MESSAGE, PIPE_WAIT, PeekNamedPipe, WaitNamedPipeW,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;
use windows::core::{HSTRING, PWSTR};

use crate::{LEDE_ERR_DEVICE_UNAVAIL, LEDE_ERR_INTERNAL, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_OK};

/// Asked of the server only to end it.
const STOP: u32 = 0xFFFF_FFFF;

static QUEUES: AtomicIsize = AtomicIsize::new(0);
static LISTENING: AtomicBool = AtomicBool::new(false);

fn is_ours(pid: u32) -> bool {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
        let theirs = sid_of(process);
        let _ = CloseHandle(process);
        theirs.is_some() && theirs == user_sid()
    }
}

fn user_sid() -> Option<String> {
    sid_of(unsafe { GetCurrentProcess() })
}

fn sid_of(process: HANDLE) -> Option<String> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(process, TOKEN_QUERY, &mut token).ok()?;
        let mut buf = [0u64; 32];
        let mut len = 0;
        let got = GetTokenInformation(token, TokenUser, Some(buf.as_mut_ptr().cast()), size_of_val(&buf) as u32, &mut len);
        let _ = CloseHandle(token);
        got.ok()?;
        let mut text = PWSTR::null();
        ConvertSidToStringSidW((*(buf.as_ptr() as *const TOKEN_USER)).User.Sid, &mut text).ok()?;
        let sid = text.to_string().ok();
        let _ = LocalFree(Some(HLOCAL(text.0.cast())));
        sid
    }
}

fn pipe_name(app: &str) -> Option<HSTRING> {
    Some(HSTRING::from(format!(r"\\.\pipe\{app}-{}", user_sid()?)))
}

fn open_server(name: &HSTRING) -> Option<HANDLE> {
    // Full access for this user, no entry for anybody else, and nothing from programs with fewer rights such as a sandbox
    let sddl = HSTRING::from(format!("D:P(A;;GA;;;{})S:(ML;;NWNR;;;ME)", user_sid()?));
    unsafe {
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&sddl, SDDL_REVISION_1, &mut sd, None).ok()?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            bInheritHandle: false.into(),
        };
        let pipe = CreateNamedPipeW(
            name,
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            16,
            16,
            0,
            Some(&attributes),
        );
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        (!pipe.is_invalid()).then_some(pipe)
    }
}

/// Answers until it is told to stop. `take` says whether a command is known.
fn serve(pipe: HANDLE, mut take: impl FnMut(u32) -> bool) {
    loop {
        unsafe {
            if let Err(e) = ConnectNamedPipe(pipe, None)
                && e.code() != ERROR_PIPE_CONNECTED.to_hresult()
            {
                break;
            }
            let mut buf = [0u8; 4];
            let mut n = 0;
            let asked = ReadFile(pipe, Some(&mut buf), Some(&mut n), None).is_ok() && n == 4;
            let cmd = u32::from_le_bytes(buf);
            let answer = if asked && (cmd == STOP || take(cmd)) { LEDE_OK } else { LEDE_ERR_INVALID_ARG };
            let _ = WriteFile(pipe, Some(&answer.to_le_bytes()), None, None);
            let _ = FlushFileBuffers(pipe);
            let _ = DisconnectNamedPipe(pipe);
            if asked && cmd == STOP {
                break;
            }
        }
    }
    let _ = unsafe { CloseHandle(pipe) };
}

/// Waits up to a second for the answer. The first copy may be frozen, and then this one must not freeze as well.
fn answers(pipe: HANDLE) -> bool {
    let start = Instant::now();
    loop {
        let mut there = 0;
        if unsafe { PeekNamedPipe(pipe, None, 0, None, Some(&mut there), None) }.is_err() {
            return false;
        }
        if there > 0 {
            return true;
        }
        if start.elapsed() > Duration::from_secs(1) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn ask(name: &HSTRING, cmd: u32) -> i32 {
    unsafe {
        let mut pipe = Err(windows::core::Error::empty());
        for _ in 0..10 {
            pipe = CreateFileW(
                name,
                (FILE_GENERIC_READ | FILE_GENERIC_WRITE).0,
                FILE_SHARE_NONE,
                None,
                OPEN_EXISTING,
                // The one who answers may ask who we are, but not act for us
                SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
                None,
            );
            match &pipe {
                Err(e) if e.code() == ERROR_PIPE_BUSY.to_hresult() => {
                    let _ = WaitNamedPipeW(name, 200);
                }
                _ => break,
            }
        }
        let pipe = match pipe {
            Ok(p) => p,
            Err(e) if e.code() == ERROR_FILE_NOT_FOUND.to_hresult() => return LEDE_ERR_DEVICE_UNAVAIL,
            Err(_) => return LEDE_ERR_IO,
        };
        // Windows lets only the program that the person has just used come to the front. That is this one, so it passes the right on.
        let mut server = 0;
        if GetNamedPipeServerProcessId(pipe, &mut server).is_err() || !is_ours(server) {
            // Another user of this computer has taken the name
            let _ = CloseHandle(pipe);
            return LEDE_ERR_IO;
        }
        let _ = AllowSetForegroundWindow(server);
        let mut buf = [0u8; 4];
        let mut n = 0;
        let ok = WriteFile(pipe, Some(&cmd.to_le_bytes()), None, None).is_ok()
            && answers(pipe)
            && ReadFile(pipe, Some(&mut buf), Some(&mut n), None).is_ok()
            && n == 4;
        let _ = CloseHandle(pipe);
        if ok { i32::from_le_bytes(buf) } else { LEDE_ERR_IO }
    }
}

pub fn send(cmd: u32) -> i32 {
    match pipe_name(super::APP_ID) {
        Some(name) if (1..=6).contains(&cmd) => ask(&name, cmd),
        Some(_) => LEDE_ERR_INVALID_ARG,
        None => LEDE_ERR_INTERNAL,
    }
}

pub fn listen(queues: *mut core::ffi::c_void) {
    QUEUES.store(queues as isize, Ordering::Release);
    if LISTENING.swap(true, Ordering::AcqRel) {
        return;
    }
    let started = std::thread::Builder::new().name("control".into()).spawn(|| {
        if let Some(pipe) = pipe_name(super::APP_ID).and_then(|name| open_server(&name)) {
            serve(pipe, |cmd| {
                let queues = QUEUES.load(Ordering::Acquire);
                let known = (1..=6).contains(&cmd) && queues != 0;
                if known {
                    unsafe { crate::shim::lede_internal_push_tray_cmd(queues as *mut _, cmd) };
                    crate::platform::wake_main_loop();
                }
                known
            });
        } else {
            eprintln!("bloodhush: another program has the name of the pipe; a second start, --toggle and --quit will not reach this copy");
        }
        LISTENING.store(false, Ordering::Release);
    });
    if started.is_err() {
        LISTENING.store(false, Ordering::Release);
    }
}

pub fn stop(queues: *mut core::ffi::c_void) {
    if QUEUES.compare_exchange(queues as isize, 0, Ordering::AcqRel, Ordering::Acquire).is_ok()
        && LISTENING.load(Ordering::Acquire)
        && let Some(name) = pipe_name(super::APP_ID)
    {
        let _ = ask(&name, STOP);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_start_reaches_the_first_and_only_one_listens() {
        let name = pipe_name(&format!("bloodhush-test-{}", std::process::id())).unwrap();
        assert_eq!(ask(&name, 1), LEDE_ERR_DEVICE_UNAVAIL, "nobody runs yet");
        let pipe = HANDLE(open_server(&name).unwrap().0);
        assert!(open_server(&name).is_none(), "nobody else can take the name");
        let raw = pipe.0 as usize;
        let server = std::thread::spawn(move || {
            let mut seen = Vec::new();
            serve(HANDLE(raw as *mut _), |cmd| {
                seen.push(cmd);
                cmd < 10
            });
            seen
        });
        assert_eq!(ask(&name, 1), LEDE_OK);
        assert_eq!(ask(&name, 99), LEDE_ERR_INVALID_ARG);
        assert_eq!(ask(&name, STOP), LEDE_OK);
        assert_eq!(server.join().unwrap(), [1, 99]);
        assert_eq!(ask(&name, 1), LEDE_ERR_DEVICE_UNAVAIL);
    }

    #[test]
    fn a_frozen_first_copy_does_not_freeze_the_second() {
        let name = pipe_name(&format!("bloodhush-frozen-{}", std::process::id())).unwrap();
        let pipe = open_server(&name).unwrap();
        let start = Instant::now();
        assert_eq!(ask(&name, 1), LEDE_ERR_IO, "it runs, but does not answer");
        assert!(start.elapsed() < Duration::from_secs(3));
        let _ = unsafe { CloseHandle(pipe) };
    }
}
