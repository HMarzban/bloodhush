//! Small questions to Windows: who is in front, may we hear the microphone, do we start with the computer, which file.

use core::ffi::c_char;
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use windows::Win32::Foundation::{CloseHandle, ERROR_FILE_NOT_FOUND, HWND, LPARAM, WIN32_ERROR, WPARAM};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemFree};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_SZ, RRF_RT_ANY, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW,
    RegSetKeyValueW,
};
use windows::Win32::System::Threading::{
    GetCurrentThreadId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::System::Ole::{OleInitialize, OleUninitialize};
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetThreadDpiAwarenessContext};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{
    FOLDERID_Documents, FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_OVERWRITEPROMPT, FileOpenDialog,
    FileSaveDialog, IFileDialog, IFileOpenDialog, IFileSaveDialog, IShellItem, KF_FLAG_DEFAULT, SHGetKnownFolderItem,
    SIGDN_FILESYSPATH, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumThreadWindows, GetClassNameW, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, IDCANCEL, PostMessageW,
    SW_SHOWNORMAL, WM_COMMAND,
};
use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR, Result, w};

use crate::{
    LEDE_ERR_BUF_TOO_SMALL, LEDE_ERR_INTERNAL, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_LOGIN_ENABLED,
    LEDE_LOGIN_NOT_REGISTERED, LEDE_LOGIN_REQUIRES_APPROVAL, LEDE_OK, LEDE_PERM_DENIED, LEDE_PERM_GRANTED,
    push_json_str, write_c_string, write_c_string_with_needed,
};

pub fn open(target: &str) -> i32 {
    let done = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(target), None, None, SW_SHOWNORMAL) };
    if done.0 as usize > 32 { LEDE_OK } else { LEDE_ERR_IO }
}

/* ---- Registry ---- */

fn reg_text(root: HKEY, key: &str, value: &str) -> Option<String> {
    let mut buf = [0u16; 2048];
    let mut bytes = size_of_val(&buf) as u32;
    let rc = unsafe {
        RegGetValueW(root, &HSTRING::from(key), &HSTRING::from(value), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut bytes))
    };
    rc.is_ok().then(|| from_wide(&buf))
}

/// The choice "app mode" in the settings of Windows. Light is what Windows comes with.
pub fn apps_are_light() -> bool {
    reg_number(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme") != Some(0)
}

pub fn reg_number(key: &str, value: &str) -> Option<u32> {
    let mut n = [0u8; 4];
    let mut bytes = 4u32;
    let rc = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(value), RRF_RT_ANY, None, Some(n.as_mut_ptr().cast()), Some(&mut bytes))
    };
    rc.is_ok().then(|| u32::from_le_bytes(n))
}

pub fn from_wide(buf: &[u16]) -> String {
    String::from_utf16_lossy(&buf[..buf.iter().position(|&c| c == 0).unwrap_or(buf.len())])
}

/* ---- Microphone ---- */

/// Settings has three switches: for the computer, for this user, and for programs that do not come from the Store.
/// Windows never asks for such a program: a switch that is off simply gives silence.
pub fn mic_status() -> i32 {
    const KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
    let off = |root, key: &str| reg_text(root, key, "Value").is_some_and(|v| v.eq_ignore_ascii_case("Deny"));
    let denied = off(HKEY_LOCAL_MACHINE, KEY)
        || off(HKEY_CURRENT_USER, KEY)
        || off(HKEY_CURRENT_USER, &format!(r"{KEY}\NonPackaged"));
    if denied { LEDE_PERM_DENIED } else { LEDE_PERM_GRANTED }
}

/* ---- Start with the computer ---- */

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Task Manager and Settings keep their own switch beside the list. Its first byte is odd when the person turned it off.
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const ENTRY: &str = "Bloodhush";

fn login_command() -> Option<String> {
    Some(format!("\"{}\"", std::env::current_exe().ok()?.display()))
}

fn turned_off_by_the_person() -> bool {
    let mut buf = [0u8; 16];
    let mut bytes = buf.len() as u32;
    let rc = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, &HSTRING::from(APPROVED), &HSTRING::from(ENTRY), RRF_RT_ANY, None, Some(buf.as_mut_ptr().cast()), Some(&mut bytes))
    };
    rc.is_ok() && buf[0] & 1 == 1
}

pub fn login_status() -> i32 {
    // An entry of another copy, for example of an unpacked zip that is gone, is not ours
    match (reg_text(HKEY_CURRENT_USER, RUN, ENTRY), login_command()) {
        (Some(entry), Some(own)) if entry.eq_ignore_ascii_case(&own) => {
            if turned_off_by_the_person() { LEDE_LOGIN_REQUIRES_APPROVAL } else { LEDE_LOGIN_ENABLED }
        }
        _ => LEDE_LOGIN_NOT_REGISTERED,
    }
}

pub fn login_set(enabled: bool) -> i32 {
    let (key, entry) = (HSTRING::from(RUN), HSTRING::from(ENTRY));
    let rc: WIN32_ERROR = if enabled {
        let Some(own) = login_command() else { return LEDE_ERR_INTERNAL };
        let wide: Vec<u16> = own.encode_utf16().chain([0]).collect();
        // Only a click on our switch gets here, and it is newer than the one in Task Manager
        let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(APPROVED), &entry) };
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, &entry, REG_SZ.0, Some(wide.as_ptr().cast()), (wide.len() * 2) as u32) }
    } else {
        match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &entry) } {
            ERROR_FILE_NOT_FOUND => WIN32_ERROR(0),
            rc => rc,
        }
    };
    if rc.is_ok() { login_status() } else { LEDE_ERR_IO }
}

/* ---- The app in front ---- */

fn exe_path(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let got = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        got.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// "Notepad" and not "notepad.exe", from the version of the file.
fn product_name(path: &str) -> Option<String> {
    unsafe {
        let file = HSTRING::from(path);
        let size = GetFileVersionInfoSizeW(&file, None);
        if size == 0 || size > 1 << 20 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(&file, None, size, data.as_mut_ptr().cast()).ok()?;
        let (mut p, mut len) = (std::ptr::null_mut(), 0u32);
        let query = |what: &str, p: &mut *mut _, len: &mut u32| {
            VerQueryValueW(data.as_ptr().cast(), &HSTRING::from(what), p, len).as_bool() && *len > 0
        };
        if !query(r"\VarFileInfo\Translation", &mut p, &mut len) || len < 4 {
            return None;
        }
        let (lang, page) = (*(p as *const u16), *(p as *const u16).add(1));
        if !query(&format!(r"\StringFileInfo\{lang:04x}{page:04x}\FileDescription"), &mut p, &mut len) {
            return None;
        }
        let name = from_wide(std::slice::from_raw_parts(p as *const u16, len as usize));
        (!name.trim().is_empty()).then(|| name.trim().to_owned())
    }
}

/// Store apps sit inside a frame of Windows. The program itself is the child that belongs to another process.
fn inner_pid(window: HWND, frame: u32) -> u32 {
    struct Search {
        frame: u32,
        found: u32,
    }
    unsafe extern "system" fn look(child: HWND, p: LPARAM) -> BOOL {
        let search = unsafe { &mut *(p.0 as *mut Search) };
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(child, Some(&mut pid)) };
        if pid != 0 && pid != search.frame {
            search.found = pid;
        }
        (search.found == 0).into()
    }
    let mut search = Search { frame, found: 0 };
    let _ = unsafe { EnumChildWindows(Some(window), Some(look), LPARAM(&raw mut search as isize)) };
    if search.found != 0 { search.found } else { frame }
}

fn cut(s: &str, max: usize) -> &str {
    &s[..s.floor_char_boundary(max)]
}

pub fn active_app_json() -> String {
    /// Path and name of the last program: reading the version costs a file access.
    static LAST: Mutex<Option<(String, String)>> = Mutex::new(None);
    let window = unsafe { GetForegroundWindow() };
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    let mut path = exe_path(pid).unwrap_or_default();
    if path.to_ascii_lowercase().ends_with(r"\applicationframehost.exe") {
        pid = inner_pid(window, pid);
        path = exe_path(pid).unwrap_or_default();
    }
    let file = path.rsplit('\\').next().unwrap_or("").to_owned();
    let name = match LAST.lock() {
        Ok(mut last) => match &*last {
            Some((p, name)) if *p == path => name.clone(),
            _ => {
                let name = product_name(&path).unwrap_or_else(|| file.trim_end_matches(".exe").to_owned());
                *last = Some((path, name.clone()));
                name
            }
        },
        Err(_) => String::new(),
    };
    let mut title = [0u16; 512];
    let n = unsafe { GetWindowTextW(window, &mut title) };
    let title = String::from_utf16_lossy(&title[..n.max(0) as usize]);
    let mut out = String::from("{\"bundle_id\":");
    push_json_str(&mut out, cut(&file, 256));
    out.push_str(",\"app_name\":");
    push_json_str(&mut out, cut(&name, 256));
    out.push_str(&format!(",\"pid\":{pid},\"window_title\":"));
    push_json_str(&mut out, cut(&title, 256));
    out.push('}');
    out
}

/// The taskbar, the tray and the windows of this app that are never in front for the person.
pub fn belongs_to_the_shell(window: HWND) -> bool {
    let mut class = [0u16; 128];
    let n = unsafe { GetClassNameW(window, &mut class) };
    matches!(
        String::from_utf16_lossy(&class[..n.max(0) as usize]).as_str(),
        "" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "NotifyIconOverflowWindow" | "TopLevelWindowForOverflowXamlIsland"
            | "XamlExplorerHostIslandWindow" | "BloodhushRoot" | "#32768"
    )
}

/* ---- File dialogs. They run on the thread of the windows. ---- */

fn path_of(item: &IShellItem) -> Option<String> {
    unsafe {
        let p = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = p.to_string().ok();
        CoTaskMemFree(Some(p.0.cast()));
        path
    }
}

/// "mp3, .wav" becomes "*.mp3;*.wav".
fn pattern(extensions: &str) -> String {
    extensions
        .split(',')
        .map(|e| e.trim().trim_start_matches('.'))
        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .map(|e| format!("*.{}", e.to_ascii_lowercase()))
        .collect::<Vec<_>>()
        .join(";")
}

/// The thread of the file dialog that is open, or 0.
static DIALOG_THREAD: AtomicU32 = AtomicU32::new(0);

/// A file dialog runs on a thread of its own. So it can be closed when Windows shuts down while the thread of the windows
/// waits for the main thread, and the main thread for the dialog.
fn with_dialog<T: Send>(owner: Option<HWND>, show: impl FnOnce(Option<HWND>) -> Result<T> + Send) -> Result<T> {
    let owner = owner.map(|w| w.0 as usize);
    let work = move || unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        OleInitialize(None)?;
        DIALOG_THREAD.store(GetCurrentThreadId(), Ordering::Release);
        let chosen = show(owner.map(|w| HWND(w as *mut _)));
        DIALOG_THREAD.store(0, Ordering::Release);
        OleUninitialize();
        chosen
    };
    std::thread::scope(|s| s.spawn(work).join()).unwrap_or_else(|_| Err(windows::core::Error::empty()))
}

/// Presses Cancel in the open file dialog, and in the question that stands before it.
pub fn cancel_dialog() {
    unsafe extern "system" fn cancel(window: HWND, _: LPARAM) -> BOOL {
        let _ = unsafe { PostMessageW(Some(window), WM_COMMAND, WPARAM(IDCANCEL.0 as usize), LPARAM(0)) };
        true.into()
    }
    let thread = DIALOG_THREAD.load(Ordering::Acquire);
    if thread != 0 {
        let _ = unsafe { EnumThreadWindows(thread, Some(cancel), LPARAM(0)) };
    }
}

pub fn pick_files(owner: Option<HWND>, extensions: &str, many: bool) -> Result<Vec<String>> {
    with_dialog(owner, |owner| unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        open_in_documents(&dialog);
        let mut options = dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST;
        if many {
            options |= FOS_ALLOWMULTISELECT;
        }
        dialog.SetOptions(options)?;
        let spec = HSTRING::from(pattern(extensions));
        if !spec.is_empty() {
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Recordings"), pszSpec: PCWSTR(spec.as_ptr()) }])?;
        }
        if dialog.Show(owner).is_err() {
            return Ok(Vec::new());
        }
        let items = dialog.GetResults()?;
        (0..items.GetCount()?).filter_map(|i| items.GetItemAt(i).map(|item| path_of(&item)).transpose()).collect()
    })
}

/// The folder of the first dialog ever. Without it Windows takes the folder the app was started in, and at sign-in that is System32.
fn open_in_documents(dialog: &IFileDialog) {
    unsafe {
        if let Ok(folder) = SHGetKnownFolderItem::<IShellItem>(&FOLDERID_Documents, KF_FLAG_DEFAULT, None) {
            let _ = dialog.SetDefaultFolder(&folder);
        }
    }
}

pub fn pick_target(owner: Option<HWND>, name: &str) -> Result<Option<String>> {
    with_dialog(owner, |owner| unsafe {
        let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
        open_in_documents(&dialog);
        dialog.SetOptions(dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_OVERWRITEPROMPT)?;
        dialog.SetFileName(&HSTRING::from(name))?;
        if let Some(ext) = Path::new(name).extension().and_then(|e| e.to_str()) {
            let (label, spec) = (HSTRING::from(ext.to_uppercase()), HSTRING::from(pattern(ext)));
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: PCWSTR(label.as_ptr()), pszSpec: PCWSTR(spec.as_ptr()) }])?;
            dialog.SetDefaultExtension(&HSTRING::from(ext))?;
        }
        if dialog.Show(owner).is_err() {
            return Ok(None);
        }
        Ok(path_of(&dialog.GetResult()?))
    })
}

pub fn write_paths(paths: &[String], out: *mut c_char, out_len: usize, needed_out: *mut usize) -> i32 {
    if paths.is_empty() {
        return 0;
    }
    let mut json = String::from("[");
    for (i, p) in paths.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        push_json_str(&mut json, p);
    }
    json.push(']');
    unsafe { write_c_string_with_needed(&json, out, out_len, needed_out) }
}

pub fn write_path(path: Option<&str>, out: *mut c_char, out_len: usize) -> i32 {
    match path {
        None => 0,
        Some(_) if out.is_null() || out_len == 0 => LEDE_ERR_INVALID_ARG,
        Some(p) if p.len() + 1 > out_len => LEDE_ERR_BUF_TOO_SMALL,
        Some(p) => unsafe { write_c_string(p, out, out_len) },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_filter_for_the_dialog_cannot_be_broken_out_of() {
        assert_eq!(pattern("wav, .MP3,,"), "*.wav;*.mp3");
        assert_eq!(pattern("*;exe"), "");
    }

    #[test]
    fn the_app_in_front_is_always_an_object() {
        let json = active_app_json();
        assert!(json.starts_with("{\"bundle_id\":\"") && json.contains("\"pid\":") && json.ends_with('}'), "{json}");
    }

    #[test]
    fn a_name_is_cut_between_letters() {
        assert_eq!(cut("aйй", 2), "a");
        assert_eq!(product_name(r"C:\Windows\System32\notepad.exe").as_deref(), Some("Notepad"));
    }
}
