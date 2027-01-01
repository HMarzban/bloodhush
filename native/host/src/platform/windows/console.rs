//! Words on a terminal from a program with windows.
//!
//! The released `bloodhush.exe` is marked as a program with windows, so that no black box opens beside it. Then Windows
//! gives it no terminal either. `bloodhush --doctor` is typed in one, and its answer belongs there.

use windows::Win32::Foundation::HANDLE;
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    FILE_TYPE_DISK, FILE_TYPE_PIPE, GetFileType, OPEN_EXISTING,
};
use windows::Win32::System::Console::{
    ATTACH_PARENT_PROCESS, AttachConsole, GetConsoleWindow, GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE,
    STD_OUTPUT_HANDLE, SetStdHandle,
};
use windows::core::w;

/// The C runtime runs this before `main`, because the first words are printed before anything else of this library runs.
#[used]
#[unsafe(link_section = ".CRT$XCU")]
static BEFORE_MAIN: extern "C" fn() = take_terminal;

extern "C" fn take_terminal() {
    // Without words it is the app: a terminal that closes, or Ctrl+C in it, must not end a dictation
    if std::env::args_os().len() < 2 {
        return;
    }
    unsafe {
        if !GetConsoleWindow().is_invalid() || AttachConsole(ATTACH_PARENT_PROCESS).is_err() {
            return;
        }
        for (which, name) in [
            (STD_INPUT_HANDLE, w!("CONIN$")),
            (STD_OUTPUT_HANDLE, w!("CONOUT$")),
            (STD_ERROR_HANDLE, w!("CONOUT$")),
        ] {
            // `bloodhush --help > file` or `| more` came with a handle that works
            let given = GetStdHandle(which).unwrap_or_default();
            if matches!(GetFileType(given), FILE_TYPE_DISK | FILE_TYPE_PIPE) {
                continue;
            }
            let console = CreateFileW(
                name,
                (FILE_GENERIC_READ | FILE_GENERIC_WRITE).0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAGS_AND_ATTRIBUTES(0),
                None::<HANDLE>,
            );
            if let Ok(console) = console {
                let _ = SetStdHandle(which, console);
            }
        }
    }
}
