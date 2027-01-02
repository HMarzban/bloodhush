//! Windows of the app: the Studio, the floating display (HUD) and the file dialogs. The GTK part is `csrc/linux_ui.c`.

use super::*;
use std::ffi::{CStr, CString};
use std::path::Path;

const UI_READY: i32 = 0;
const UI_NO_LIBRARY: i32 = 1;
const UI_OLD_LIBRARY: i32 = 2;

unsafe extern "C" {
    fn lede_linux_gtk_ready() -> i32;
    fn lede_linux_reason() -> *const c_char;
    fn lede_linux_pump(timeout_ms: u32) -> i32;
    fn lede_linux_wake();
    fn lede_linux_shutdown();
    fn lede_linux_open_studio(
        queues: *mut c_void,
        ui_dir: *const c_char,
        width: i32,
        height: i32,
        title: *const c_char,
        startup_id: *const c_char,
    ) -> i32;
    fn lede_linux_show_studio(visible: i32, startup_id: *const c_char) -> i32;
    fn lede_linux_window_action(action: i32) -> i32;
    fn lede_linux_open_hud(x: i32, y: i32, width: i32, height: i32) -> i32;
    fn lede_linux_set_hud(visible: i32, click_through: i32, x: i32, y: i32, width: i32, height: i32) -> i32;
    fn lede_linux_hud_set_anchor(anchor: i32) -> i32;
    fn lede_linux_send(target: i32, js: *const c_char) -> i32;
    fn lede_linux_choose_files(patterns: *const c_char, many: i32) -> *mut *mut c_char;
    fn lede_linux_choose_save(name: *const c_char) -> *mut *mut c_char;
    fn lede_linux_free(paths: *mut *mut c_char);
}

/// Runs GTK's main loop. False while there is no window system: then the caller waits in its own way.
pub fn pump(timeout_ms: u32) -> bool {
    unsafe { lede_linux_pump(timeout_ms) == 0 }
}

/// Ends the wait in `pump`. From any thread.
pub fn wake() {
    unsafe { lede_linux_wake() }
}

pub fn shutdown(_handle: &mut PlatformHandle) {
    unsafe { lede_linux_shutdown() }
}

fn c_string(s: &str) -> CString {
    CString::new(s.replace('\0', "")).unwrap_or_default()
}

// ---- The app's own pages ----

fn mime_for(path: &Path) -> &'static CStr {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => c"text/html; charset=utf-8",
        "css" => c"text/css; charset=utf-8",
        "js" | "mjs" => c"application/javascript; charset=utf-8",
        "json" => c"application/json; charset=utf-8",
        "svg" => c"image/svg+xml",
        "png" => c"image/png",
        "woff2" => c"font/woff2",
        "ico" => c"image/x-icon",
        _ => c"application/octet-stream",
    }
}

fn percent_decoded(raw: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(raw.len());
    let mut rest = raw.bytes();
    while let Some(b) = rest.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let hi = (rest.next()? as char).to_digit(16)?;
        let lo = (rest.next()? as char).to_digit(16)?;
        out.push((hi * 16 + lo) as u8);
    }
    Some(out)
}

/// The file behind `bloodhush://app/...`, or `None`: only regular files inside the ui folder, also after every link is followed.
fn ui_file(ui_dir: &Path, uri: &str) -> Option<PathBuf> {
    let path = uri.strip_prefix("bloodhush://app/")?;
    let path = path.split(['?', '#']).next().unwrap_or("");
    let path = String::from_utf8(percent_decoded(path)?).ok()?;
    let rel = match path.trim_start_matches('/') {
        "" => "index.html",
        rel => rel,
    };
    if rel.starts_with('~') || rel.contains('\0') {
        return None;
    }
    let root = ui_dir.canonicalize().ok()?;
    let full = root.join(rel).canonicalize().ok()?;
    (full != root && full.starts_with(&root) && full.is_file()).then_some(full)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn lede_internal_ui_file(
    ui_dir: *const c_char,
    uri: *const c_char,
    path_out: *mut c_char,
    path_len: usize,
    mime_out: *mut *const c_char,
) -> bool {
    let (Some(ui_dir), Some(uri)) = (unsafe { crate::cstr_to_str(ui_dir) }, unsafe { crate::cstr_to_str(uri) }) else {
        return false;
    };
    let Some(file) = ui_file(Path::new(ui_dir), uri) else { return false };
    let Some(path) = file.to_str() else { return false };
    unsafe {
        *mime_out = mime_for(&file).as_ptr();
        write_c_string(path, path_out, path_len) > 0
    }
}

static ICONS: [&[u8]; 2] = [
    include_bytes!("../../../../../packaging/icons/icon-32.png"),
    include_bytes!("../../../../../packaging/icons/icon-128.png"),
];

#[unsafe(no_mangle)]
unsafe extern "C" fn lede_internal_icon(index: i32, len_out: *mut usize) -> *const u8 {
    let icon = ICONS[index as usize % ICONS.len()];
    unsafe { *len_out = icon.len() };
    icon.as_ptr()
}

// ---- Dropped files ----

fn supported_exts() -> Vec<String> {
    let csv = unsafe { crate::cstr_to_str(crate::media::lede_internal_supported_media_exts_csv()) };
    csv.unwrap_or("").split(',').map(|e| e.trim().to_ascii_lowercase()).filter(|e| !e.is_empty()).collect()
}

/// The local files and folders in a `text/uri-list` (RFC 2483). The page says which of them it cannot read.
fn dropped_files(uri_list: &str) -> Vec<String> {
    uri_list
        .lines()
        .map(str::trim)
        .filter(|line| !line.starts_with('#'))
        .filter_map(|uri| {
            let rest = uri.strip_prefix("file://")?;
            let path = &rest[rest.find('/')?..]; // a host may stand before the path: file://computer/home/...
            String::from_utf8(percent_decoded(path)?).ok()
        })
        .filter(|path| !path.contains('\0'))
        .collect()
}

fn json_list(items: &[String]) -> String {
    let mut json = String::from("[");
    for (i, item) in items.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        push_json_str(&mut json, item);
    }
    json.push(']');
    json
}

/// What the page is told when these files are dropped, or NULL when none of them is on this computer.
#[unsafe(no_mangle)]
unsafe extern "C" fn lede_internal_drop_script(uri_list: *const c_char, len: usize) -> *mut c_char {
    if uri_list.is_null() {
        return core::ptr::null_mut();
    }
    let bytes = unsafe { core::slice::from_raw_parts(uri_list as *const u8, len) };
    let paths = dropped_files(&String::from_utf8_lossy(bytes));
    if paths.is_empty() {
        return core::ptr::null_mut();
    }
    let detail = json_list(&paths);
    c_string(&format!(
        "window.dispatchEvent(new CustomEvent('bloodhush-native-file-drop',{{detail:{{paths:{detail}}}}}))"
    ))
    .into_raw()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn lede_internal_free(text: *mut c_char) {
    if !text.is_null() {
        drop(unsafe { CString::from_raw(text) });
    }
}

/// The person closed the Studio with the button of its title bar. The app goes on, which a desktop without a tray cannot show.
#[unsafe(no_mangle)]
extern "C" fn lede_internal_studio_closed() {
    tray::window_hidden();
}

/// The colour and the place of the window, one small file each.
fn kept_file(what: *const c_char) -> Option<PathBuf> {
    Some(LinuxPlatform::app_cache_dir("app.bloodhush.desktop").join(unsafe { crate::cstr_to_str(what) }?))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn lede_internal_last(what: *const c_char, out: *mut c_char, out_len: usize) -> bool {
    let text = kept_file(what).and_then(|file| std::fs::read_to_string(file).ok());
    text.is_some_and(|last| unsafe { write_c_string(last.trim(), out, out_len) } > 0)
}

/// The next start shows its window in this colour and at this place. Losing it costs a flicker or a move, so no error.
#[unsafe(no_mangle)]
unsafe extern "C" fn lede_internal_keep(what: *const c_char, text: *const c_char) {
    let (Some(text), Some(file)) = (unsafe { crate::cstr_to_str(text) }, kept_file(what)) else { return };
    if std::fs::read_to_string(&file).is_ok_and(|last| last == text) {
        return;
    }
    let _ = file.parent().map(std::fs::create_dir_all);
    let _ = std::fs::write(&file, text);
}

// ---- No window ----

/// What to install, in the words of this distribution.
fn install_hint(os_release: &str) -> &'static str {
    let ids: Vec<&str> = os_release
        .lines()
        .filter_map(|l| l.strip_prefix("ID=").or_else(|| l.strip_prefix("ID_LIKE=")))
        .flat_map(|v| v.trim_matches(['"', '\'']).split_whitespace())
        .collect();
    let is = |names: &[&str]| ids.iter().any(|id| names.iter().any(|n| id == n));
    if is(&["ubuntu", "debian"]) {
        "sudo apt install libwebkit2gtk-4.1-0"
    } else if is(&["fedora", "rhel"]) {
        "sudo dnf install webkit2gtk4.1"
    } else if is(&["arch"]) {
        "sudo pacman -S webkit2gtk-4.1"
    } else if ids.iter().any(|id| id.contains("suse")) {
        "sudo zypper install libwebkit2gtk-4_1-0"
    } else {
        "the package of your distribution with libwebkit2gtk-4.1.so.0 (WebKitGTK 4.1)"
    }
}

fn no_window_reason(state: i32, detail: &str, os_release: &str) -> String {
    match state {
        // The loader names the file it did not find. When that is not WebKitGTK itself, the name helps.
        UI_NO_LIBRARY | UI_OLD_LIBRARY => {
            let what = if state == UI_OLD_LIBRARY {
                format!("Bloodhush needs WebKitGTK 2.40 or newer (this one has no {detail}).")
            } else if detail.starts_with("libwebkit2gtk-4.1.so.0: cannot open") || detail.is_empty() {
                "Bloodhush needs WebKitGTK 4.1 to show its window.".to_owned()
            } else {
                format!("Bloodhush could not load WebKitGTK 4.1: {detail}.")
            };
            format!("{what} Install it and start Bloodhush again: {}", install_hint(os_release))
        }
        _ => "Bloodhush found no desktop to show its window on. Start it inside a desktop session.".to_owned(),
    }
}

/// On the terminal, and in a dialog where there is a desktop: most people start the app from a menu and see no terminal.
fn tell_why_no_window(state: i32) {
    let detail = unsafe { crate::cstr_to_str(lede_linux_reason()) }.unwrap_or("");
    let os_release = std::fs::read_to_string("/etc/os-release").unwrap_or_default();
    let text = no_window_reason(state, detail, &os_release);
    eprintln!("bloodhush: {text}");
    if state != UI_NO_LIBRARY && state != UI_OLD_LIBRARY {
        return;
    }
    tell(&text);
}

/// One sentence in a dialog of the desktop, for when the app has no window. Waits until it is closed.
pub fn tell(text: &str) -> i32 {
    if !["DISPLAY", "WAYLAND_DISPLAY"].iter().any(|d| std::env::var_os(d).is_some_and(|v| !v.is_empty())) {
        return LEDE_ERR_UNSUPPORTED;
    }
    let dialogs: [(&str, &[&str]); 3] = [
        ("zenity", &["--error", "--no-markup", "--width=420", "--title=Bloodhush", "--text"]),
        ("kdialog", &["--title", "Bloodhush", "--error"]),
        ("notify-send", &["--app-name=Bloodhush", "--urgency=critical", "Bloodhush"]),
    ];
    let shown = dialogs.iter().any(|(tool, args)| {
        let run = Command::new(tool).args(*args).arg(text).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
        // zenity: 1 is the window closed without OK. Anything else, 127 or 255, could not show it
        run.is_ok_and(|status| matches!(status.code(), Some(0 | 1)))
    });
    if shown { LEDE_OK } else { LEDE_ERR_UNSUPPORTED }
}

// ---- Studio and HUD ----

/// What the desktop gave to the start or the click that asks for the window, so that it lets the window come to the front.
fn activation_token() -> CString {
    c_string(&control::take_activation_token().unwrap_or_default())
}

pub fn webview_open_studio(handle: &mut PlatformHandle, width: i32, height: i32, title: &str) -> i32 {
    control::start(handle._rust_ctx); // a second start is heard while this one still opens its window
    let state = unsafe { lede_linux_gtk_ready() };
    if state != UI_READY {
        tell_why_no_window(state);
        return LEDE_ERR_UNSUPPORTED;
    }
    let (ui_dir, title, token) = (c_string(&handle._ui_dir), c_string(title), activation_token());
    unsafe { lede_linux_open_studio(handle._rust_ctx, ui_dir.as_ptr(), width, height, title.as_ptr(), token.as_ptr()) }
}

pub fn webview_show_studio(_handle: &mut PlatformHandle, visible: bool) -> i32 {
    let token = activation_token();
    unsafe { lede_linux_show_studio(visible as i32, token.as_ptr()) }
}

pub fn webview_open_hud(_handle: &mut PlatformHandle, x: i32, y: i32, width: i32, height: i32) -> i32 {
    unsafe { lede_linux_open_hud(x, y, width, height) }
}

pub fn webview_set_hud(
    _handle: &mut PlatformHandle,
    visible: bool,
    click_through: bool,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> i32 {
    unsafe { lede_linux_set_hud(visible as i32, click_through as i32, x, y, width, height) }
}

pub fn hud_set_anchor(_handle: &mut PlatformHandle, anchor_mode: i32) -> i32 {
    unsafe { lede_linux_hud_set_anchor(anchor_mode) }
}

pub fn window_action(_handle: &mut PlatformHandle, action: i32) -> i32 {
    unsafe { lede_linux_window_action(action) }
}

/// The message is data inside a JavaScript string, never code.
fn message_script(json: &str) -> String {
    let mut js = String::with_capacity(json.len() + json.len() / 8 + 80);
    js.push_str("window.__LEDE_ON_MESSAGE__&&window.__LEDE_ON_MESSAGE__(JSON.parse(");
    push_json_str(&mut js, json);
    js.push_str("))");
    js
}

pub fn webview_send(_handle: &mut PlatformHandle, target: i32, json: &str) -> i32 {
    unsafe { lede_linux_send(target, c_string(&message_script(json)).as_ptr()) }
}

// ---- File dialogs ----

/// "wav, .MP3" -> "*.wav\n*.WAV\n*.mp3\n*.MP3": GTK compares patterns letter by letter.
fn file_patterns(filter_ext: &str) -> String {
    filter_ext
        .split([',', ';', ' '])
        .map(|s| s.trim().trim_start_matches("*.").trim_start_matches('.').to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 16 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(|s| format!("*.{s}\n*.{}", s.to_ascii_uppercase()))
        .collect::<Vec<_>>()
        .join("\n")
}

fn take_paths(list: *mut *mut c_char) -> Vec<String> {
    let mut paths = Vec::new();
    if !list.is_null() {
        unsafe {
            let mut at = list;
            while !(*at).is_null() {
                paths.extend(CStr::from_ptr(*at).to_str().ok().map(str::to_owned));
                at = at.add(1);
            }
            lede_linux_free(list);
        }
    }
    paths
}

/// Writes a JSON list of paths, as on the Mac. 0: the person chose nothing.
pub fn dialog_open_files(
    filter_ext: &str,
    allow_multiple: bool,
    out: *mut c_char,
    out_len: usize,
    needed_out: *mut usize,
) -> i32 {
    if !needed_out.is_null() {
        unsafe { *needed_out = 0 };
    }
    if out.is_null() || out_len == 0 {
        return LEDE_ERR_INVALID_ARG;
    }
    let patterns = match file_patterns(filter_ext) {
        given if !given.is_empty() => given,
        _ => file_patterns(&supported_exts().join(",")),
    };
    if unsafe { lede_linux_gtk_ready() } != UI_READY {
        return LEDE_ERR_UNSUPPORTED;
    }
    let paths = take_paths(unsafe { lede_linux_choose_files(c_string(&patterns).as_ptr(), allow_multiple as i32) });
    if paths.is_empty() {
        return 0;
    }
    unsafe { write_c_string_with_needed(&json_list(&paths), out, out_len, needed_out) }
}

pub fn dialog_save_file(default_name: &str, out: *mut c_char, out_len: usize) -> i32 {
    if out.is_null() || out_len == 0 {
        return LEDE_ERR_INVALID_ARG;
    }
    if unsafe { lede_linux_gtk_ready() } != UI_READY {
        return LEDE_ERR_UNSUPPORTED;
    }
    let name = if default_name.is_empty() { "transcript.txt" } else { default_name };
    match take_paths(unsafe { lede_linux_choose_save(c_string(name).as_ptr()) }).first() {
        Some(path) => unsafe { write_c_string(path, out, out_len) },
        None => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// <tmp>/ui with index.html, js/app.js and "a b.js"; <tmp>/secret.txt and <tmp>/ui-other/x.js beside it
    fn a_ui_folder(tag: &str) -> Folder {
        let top = std::env::temp_dir().join(format!("bloodhush-ui-{tag}-{}", std::process::id()));
        for dir in ["ui/js", "ui-other"] {
            std::fs::create_dir_all(top.join(dir)).unwrap();
        }
        for file in ["ui/index.html", "ui/js/app.js", "ui/a b.js", "ui/~x.js", "secret.txt", "ui-other/x.js"] {
            std::fs::write(top.join(file), file).unwrap();
        }
        Folder(top)
    }

    #[test]
    fn the_pages_come_from_the_ui_folder() {
        let top = a_ui_folder("in");
        let ui = top.0.join("ui");
        let real = ui.canonicalize().unwrap();
        for (uri, file) in [
            ("bloodhush://app/index.html", "index.html"),
            ("bloodhush://app/", "index.html"),
            ("bloodhush://app/js/app.js", "js/app.js"),
            ("bloodhush://app/js/../index.html", "index.html"),
            ("bloodhush://app/js/app.js?v=1#top", "js/app.js"),
            ("bloodhush://app/a%20b.js", "a b.js"),
        ] {
            assert_eq!(ui_file(&ui, uri), Some(real.join(file)), "{uri}");
        }
    }

    #[test]
    fn nothing_outside_the_ui_folder_is_served() {
        let top = a_ui_folder("out");
        let ui = top.0.join("ui");
        std::os::unix::fs::symlink(top.0.join("secret.txt"), ui.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(&top.0, ui.join("up")).unwrap();
        for uri in [
            "bloodhush://app/../secret.txt",
            "bloodhush://app/%2e%2e/secret.txt",
            "bloodhush://app/..%2fsecret.txt",
            "bloodhush://app/js/../../secret.txt",
            "bloodhush://app/../ui-other/x.js", // the same first letters as the folder
            "bloodhush://app/link.txt",
            "bloodhush://app/up/secret.txt",
            "bloodhush://app//etc/passwd",
            "bloodhush://app/%2fetc/passwd",
            "bloodhush://app/~x.js",
            "bloodhush://app/js",
            "bloodhush://app/js/",
            "bloodhush://app/none.js",
            "bloodhush://app/index.html%00.js",
            "bloodhush://app/index.html%",
            "bloodhush://app/%ff",
            "bloodhush://other/index.html",
            "file:///etc/passwd",
            "",
        ] {
            assert_eq!(ui_file(&ui, uri), None, "{uri}");
        }
        assert_eq!(ui_file(Path::new(""), "bloodhush://app/index.html"), None);
    }

    #[test]
    fn files_have_the_same_types_as_on_the_mac() {
        for (name, mime) in [
            ("a.html", c"text/html; charset=utf-8"),
            ("a.CSS", c"text/css; charset=utf-8"),
            ("a.mjs", c"application/javascript; charset=utf-8"),
            ("a.svg", c"image/svg+xml"),
            ("a", c"application/octet-stream"),
        ] {
            assert_eq!(mime_for(Path::new(name)), mime, "{name}");
        }
    }

    #[test]
    fn a_drop_gives_the_paths_of_local_files() {
        let list = "# from the file manager\r\nfile:///home/me/My%20talk.WAV\r\nfile:///home/me/notes.txt\r\n\
                    https://example.org/a.wav\r\nfile://localhost/tmp/%D8%B3.wav\r\nfile:///tmp/%zz.wav\r\n";
        assert_eq!(dropped_files(list), ["/home/me/My talk.WAV", "/home/me/notes.txt", "/tmp/س.wav"]);
        let none = b"https://example.org/a.wav\r\n";
        assert!(unsafe { lede_internal_drop_script(none.as_ptr().cast(), none.len()) }.is_null());
        let tricky = b"file:///tmp/a'%22%5C%0A.wav";
        let script = unsafe { lede_internal_drop_script(tricky.as_ptr().cast(), tricky.len()) };
        let text = unsafe { CStr::from_ptr(script) }.to_str().unwrap().to_owned();
        unsafe { lede_internal_free(script) };
        assert!(text.ends_with(r#"{detail:{paths:["/tmp/a'\"\\\n.wav"]}}))"#), "{text}");
    }

    #[test]
    fn a_message_is_data_and_never_code() {
        let js = message_script("{\"t\":\"\\\"));alert(1);//\n\"}");
        assert_eq!(
            js,
            r#"window.__LEDE_ON_MESSAGE__&&window.__LEDE_ON_MESSAGE__(JSON.parse("{\"t\":\"\\\"));alert(1);//\n\"}"))"#
        );
    }

    #[test]
    fn the_dialog_shows_files_in_either_case() {
        assert_eq!(file_patterns(".wav, *.Mp3;;a/b *"), "*.wav\n*.WAV\n*.mp3\n*.MP3");
        assert_eq!(file_patterns(""), "");
    }

    #[test]
    fn a_missing_library_ends_in_the_command_that_installs_it() {
        let gone = "libwebkit2gtk-4.1.so.0: cannot open shared object file: No such file or directory";
        for (os, command) in [
            ("NAME=\"Ubuntu\"\nID=ubuntu\nID_LIKE=debian\n", "sudo apt install libwebkit2gtk-4.1-0"),
            ("ID=linuxmint\nID_LIKE=\"ubuntu debian\"\n", "sudo apt install libwebkit2gtk-4.1-0"),
            ("ID=fedora\n", "sudo dnf install webkit2gtk4.1"),
            ("ID=manjaro\nID_LIKE=arch\n", "sudo pacman -S webkit2gtk-4.1"),
            ("ID=\"opensuse-tumbleweed\"\nID_LIKE=\"opensuse suse\"\n", "sudo zypper install libwebkit2gtk-4_1-0"),
        ] {
            let text = no_window_reason(UI_NO_LIBRARY, gone, os);
            assert!(text.starts_with("Bloodhush needs WebKitGTK 4.1 to show its window.") && text.ends_with(command), "{text}");
        }
        let broken = no_window_reason(UI_NO_LIBRARY, "libicuuc.so.74: cannot open shared object file", "ID=ubuntu");
        assert!(broken.contains("libicuuc.so.74"), "{broken}");
        assert!(no_window_reason(3, "", "ID=ubuntu").contains("desktop session"));
    }
}
