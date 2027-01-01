//! Start with the session: an entry in the autostart folder, which every desktop reads. As on the Mac, the app then opens
//! its window like on any other start.

use std::fs;
use std::path::Path;

use super::*;
use crate::LEDE_LOGIN_ENABLED;

/// The same name as the launcher in the menu: the desktop takes the identity of the app from it, and with it the
/// permissions that the person gave.
const ENTRY: &str = "app.bloodhush.desktop.desktop";

pub fn login_item_status() -> i32 {
    let on = entry_path().and_then(|p| fs::read_to_string(p).ok()).is_some_and(|text| is_on(&text));
    if on { LEDE_LOGIN_ENABLED } else { LEDE_LOGIN_NOT_REGISTERED }
}

pub fn login_item_set(enabled: bool) -> i32 {
    let Some(entry) = entry_path() else { return LEDE_ERR_IO };
    let done = if enabled {
        program().and_then(|program| write_entry(&entry, &program))
    } else {
        match fs::remove_file(&entry) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            other => other,
        }
    };
    if done.is_ok() { login_item_status() } else { LEDE_ERR_IO }
}

/// The app was moved or installed another way: the entry names a program that is gone. Called when the desktop app starts.
pub fn repair() {
    if let (Some(entry), Ok(program)) = (entry_path(), program()) {
        let _ = repair_entry(&entry, &program);
    }
}

fn repair_entry(entry: &Path, program: &Path) -> std::io::Result<()> {
    let text = fs::read_to_string(entry)?;
    let gone = value(&text, "TryExec").is_some_and(|old| !Path::new(&unescape(old)).exists());
    if is_on(&text) && gone { write_entry(entry, program) } else { Ok(()) }
}

fn entry_path() -> Option<PathBuf> {
    let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|p| p.is_absolute());
    let config = config.or_else(|| Some(PathBuf::from(std::env::var_os("HOME")?).join(".config")))?;
    Some(config.join("autostart").join(ENTRY))
}

fn program() -> std::io::Result<PathBuf> {
    let exe = std::env::current_exe()?;
    // An update put a new file in place of the running one
    let name = exe.to_str().and_then(|s| s.strip_suffix(" (deleted)")).map(PathBuf::from);
    Ok(name.filter(|p| p.exists()).unwrap_or(exe))
}

fn write_entry(entry: &Path, program: &Path) -> std::io::Result<()> {
    let program = program.to_str().filter(|p| !p.contains('\n')).ok_or(std::io::ErrorKind::InvalidInput)?;
    if let Some(folder) = entry.parent() {
        fs::create_dir_all(folder)?;
    }
    let text = format!(
        "[Desktop Entry]\nType=Application\nName=Bloodhush\nComment=Private voice dictation\nExec={}\nTryExec={}\n\
         Icon=app.bloodhush.desktop\nTerminal=false\nStartupWMClass=app.bloodhush.desktop\nX-GNOME-Autostart-enabled=true\n",
        escape(&quote(program)),
        escape(program),
    );
    let fresh = entry.with_extension("new");
    fs::write(&fresh, text)?;
    fs::rename(&fresh, entry)
}

/// Desktops switch an entry off by writing one of these into it.
fn is_on(text: &str) -> bool {
    value(text, "Hidden") != Some("true") && value(text, "X-GNOME-Autostart-enabled") != Some("false")
}

fn value<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    text.lines().find_map(|line| line.strip_prefix(key)?.trim_start().strip_prefix('=').map(str::trim))
}

/// An argument of `Exec`: in quotes, with the four characters escaped that still mean something there.
fn quote(path: &str) -> String {
    let mut out = String::from("\"");
    for c in path.chars() {
        match c {
            '"' | '`' | '$' | '\\' => out.extend(['\\', c]),
            '%' => out.push_str("%%"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Every value of a desktop entry, on top of that.
fn escape(value: &str) -> String {
    value.replace('\\', "\\\\")
}

fn unescape(value: &str) -> String {
    value.replace("\\\\", "\\")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bloodhush-login-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn an_entry_names_the_program_with_its_whole_path() {
        let dir = folder("entry");
        let entry = dir.join("autostart").join(ENTRY); // the folder is not there yet
        write_entry(&entry, Path::new("/opt/my apps/$5 100%/bloodhush")).unwrap();
        let text = fs::read_to_string(&entry).unwrap();
        assert_eq!(value(&text, "Exec"), Some(r#""/opt/my apps/\\$5 100%%/bloodhush""#));
        assert_eq!(value(&text, "TryExec"), Some("/opt/my apps/$5 100%/bloodhush"));
        assert!(is_on(&text));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_moved_app_repairs_its_entry_and_leaves_any_other() {
        let dir = folder("moved");
        let (entry, old, new) = (dir.join(ENTRY), dir.join("old"), dir.join("new"));
        fs::write(&new, "").unwrap();
        fs::write(&old, "").unwrap();
        write_entry(&entry, &old).unwrap();
        let named = |path: &Path| value(&fs::read_to_string(&entry).unwrap(), "TryExec") == path.to_str();
        repair_entry(&entry, &new).unwrap();
        assert!(named(&old), "the other copy is still there");

        fs::remove_file(&old).unwrap();
        let off = fs::read_to_string(&entry).unwrap().replace("enabled=true", "enabled=false");
        fs::write(&entry, &off).unwrap();
        repair_entry(&entry, &new).unwrap();
        assert_eq!(fs::read_to_string(&entry).unwrap(), off, "switched off by the person");

        write_entry(&entry, &old).unwrap();
        repair_entry(&entry, &new).unwrap();
        assert!(named(&new));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_desktop_can_switch_it_off() {
        assert!(is_on("[Desktop Entry]\nExec=x\n"));
        assert!(!is_on("Hidden = true\n"));
        assert!(!is_on("X-GNOME-Autostart-enabled=false\n"));
    }
}
