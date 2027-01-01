//! The dictation key, the clipboard, the paste at the cursor and the app in front.

use super::*;

pub fn hotkey_start(_handle: &mut PlatformHandle) -> i32 {
    // XInput2 / XDG GlobalShortcuts portal integration target; never silently probes /dev/input.
    LEDE_ERR_UNSUPPORTED
}

pub fn hotkey_stop(_handle: &mut PlatformHandle) -> i32 {
    LEDE_OK
}

pub fn key_mode(_handle: &mut PlatformHandle) -> i32 {
    crate::LEDE_KEYS_NONE
}

pub fn key_setup(_handle: &mut PlatformHandle) -> i32 {
    crate::LEDE_ERR_UNSUPPORTED
}

pub fn key_label(_handle: &mut PlatformHandle) -> String {
    String::new()
}

pub fn clipboard_set(utf8_text: &str) -> i32 {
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

/// Copies and leaves the text on the clipboard. The app lives in a browser page and has no global key here,
/// so the browser is in front when a dictation ends: a pressed Ctrl+V would land in it, and restoring the
/// old clipboard afterwards would lose the text.
pub fn inject_text(utf8_text: &str, _restore_delay_ms: u32, _flags: u32) -> i32 {
    if clipboard_set(utf8_text) != LEDE_OK {
        LEDE_ERR_IO
    } else if is_wayland() {
        LEDE_INJECT_COPIED_WAYLAND
    } else {
        LEDE_INJECT_CLIPBOARD_ONLY
    }
}

pub fn active_app_json(out: *mut c_char, out_len: usize) -> i32 {
    let mut wm_class = String::new();
    let mut title = String::new();
    if !is_wayland()
        && let Ok(root) = Command::new("xprop")
            .args(["-root", "_NET_ACTIVE_WINDOW"])
            .output()
        && root.status.success()
    {
        let s = String::from_utf8_lossy(&root.stdout);
        if let Some(wid) = s.split_whitespace().last()
            && wid.starts_with("0x")
            && let Ok(props) = Command::new("xprop")
                .args(["-id", wid, "WM_CLASS", "_NET_WM_NAME"])
                .output()
            && props.status.success()
        {
            for line in String::from_utf8_lossy(&props.stdout).lines() {
                if line.starts_with("WM_CLASS")
                    && let Some((_, rhs)) = line.split_once('=')
                {
                    wm_class = rhs.trim().trim_matches('"').to_owned();
                } else if line.starts_with("_NET_WM_NAME")
                    && let Some((_, rhs)) = line.split_once('=')
                {
                    title = rhs.trim().trim_matches('"').to_owned();
                }
            }
        }
    }
    let mut json = String::from("{\"bundle_id\":");
    push_json_str(&mut json, &wm_class);
    json.push_str(",\"app_name\":");
    push_json_str(&mut json, &wm_class);
    json.push_str(",\"pid\":0,\"window_title\":");
    push_json_str(&mut json, &title);
    json.push('}');
    unsafe { write_c_string(&json, out, out_len) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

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
}
