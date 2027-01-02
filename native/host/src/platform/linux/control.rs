//! One running copy per user: a second start, `--toggle` and `--quit` hand their wish to the first over a Unix socket.
//!
//! The lock file in the data folder decides who runs (`acquire_instance_lock`), so the socket is named after that folder
//! and its owner may replace whatever file a crash left behind. One line goes each way: `<command> <activation token>`,
//! answered with `ok`. Only the same uid is served, and only a server of the same uid is asked.

use core::ffi::c_void;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::fd::{AsRawFd, RawFd};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use super::LinuxPlatform;
use super::input::desktop_key_pressed;
use crate::platform::PlatformOps;
use crate::shim::{ShimQueues, lede_internal_push_tray_cmd};
use crate::{LEDE_ERR_DEVICE_UNAVAIL, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_OK, LEDE_TRAY_CMD_TOGGLE_DICTATION};

const APP_ID: &str = "app.bloodhush.desktop";
const LAST_COMMAND: u32 = 6; // LEDE_TRAY_CMD_DICTATE_UP
const MAX_LINE: u64 = 4096;
/// The server answers from its own thread, also while the app loads a model: longer than this means stopped.
const PATIENCE: Duration = Duration::from_secs(1);

/// A client sends its line at once. One that does not must not keep the next one waiting past its patience.
const SERVER_PATIENCE: Duration = Duration::from_millis(200);

static SERVER: Mutex<Option<Server>> = Mutex::new(None);
static ACTIVATION_TOKEN: Mutex<Option<String>> = Mutex::new(None);

/// Hands `cmd_id` to the running app. Needs no display, and nothing of this process has to be set up.
pub fn control_send(cmd_id: u32) -> i32 {
    if !(1..=LAST_COMMAND).contains(&cmd_id) {
        return LEDE_ERR_INVALID_ARG;
    }
    let token = ["XDG_ACTIVATION_TOKEN", "DESKTOP_STARTUP_ID"]
        .into_iter()
        .find_map(|name| std::env::var(name).ok().filter(|v| !v.is_empty()))
        .unwrap_or_default();
    let mut result = LEDE_ERR_DEVICE_UNAVAIL;
    for folder in folders() {
        match send(&folder, &socket_name(), cmd_id, &token) {
            LEDE_OK => return LEDE_OK,
            LEDE_ERR_DEVICE_UNAVAIL => {}
            rc => result = rc,
        }
    }
    result
}

/// Listens for other starts. Call it as soon as this process is the one that runs; a second call does nothing.
/// Without a socket the app works all the same, so a failure is only told to the terminal.
pub fn start(queues: *mut c_void) {
    let Ok(mut server) = SERVER.lock() else { return };
    if queues.is_null() || server.is_some() {
        return;
    }
    // SAFETY: `lede_shim_init` made this pointer with `Arc::into_raw`, and it holds that count until after shutdown.
    let queues = unsafe {
        Arc::increment_strong_count(queues as *const ShimQueues);
        Arc::from_raw(queues as *const ShimQueues)
    };
    let mut last = None;
    for folder in folders() {
        match Server::open(&folder, &socket_name(), Arc::clone(&queues)) {
            Ok(s) => {
                *server = Some(s);
                return;
            }
            Err(e) => last = Some((folder, e)),
        }
    }
    if let Some((folder, e)) = last {
        eprintln!("bloodhush: a second start cannot reach this one, no socket in {}: {e}", folder.display());
    }
}

/// Ends the thread and removes the socket. Call it while the instance lock is still held.
pub fn stop() {
    let server = SERVER.lock().ok().and_then(|mut s| s.take());
    drop(server);
}

/// The proof of the last second start or tray click that the person wants the window in front (an `xdg-activation`
/// token or an X11 startup id). Good for one use.
pub fn take_activation_token() -> Option<String> {
    ACTIVATION_TOKEN.lock().ok()?.take()
}

pub fn set_activation_token(token: &str) {
    if let Ok(mut slot) = ACTIVATION_TOKEN.lock() {
        *slot = (!token.is_empty()).then(|| token.to_owned());
    }
}

struct Server {
    path: PathBuf,
    listener: Arc<UnixListener>,
    closing: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Server {
    fn open(folder: &Path, name: &str, queues: Arc<ShimQueues>) -> std::io::Result<Self> {
        fs::create_dir_all(folder)?;
        let dir = File::open(folder)?;
        let short = short_path(&dir, name);
        // Only the holder of the instance lock comes here: what is in the way was left by a crash.
        match fs::remove_file(&short) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        let listener = Arc::new(UnixListener::bind(&short)?);
        fs::set_permissions(&short, fs::Permissions::from_mode(0o600))?;
        let closing = Arc::new(AtomicBool::new(false));
        let thread = thread::Builder::new().name("bloodhush-control".into()).stack_size(128 * 1024).spawn({
            let (listener, closing) = (Arc::clone(&listener), Arc::clone(&closing));
            move || serve(&listener, &closing, &queues)
        })?;
        Ok(Self { path: folder.join(name), listener, closing, thread: Some(thread) })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::Release);
        unsafe { shutdown(self.listener.as_raw_fd(), SHUT_RDWR) }; // on Linux this ends a waiting accept()
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        if let (Some(folder), Some(name)) = (self.path.parent(), self.path.file_name().and_then(|n| n.to_str()))
            && let Ok(dir) = File::open(folder)
        {
            let _ = fs::remove_file(short_path(&dir, name));
        }
    }
}

fn serve(listener: &UnixListener, closing: &AtomicBool, queues: &Arc<ShimQueues>) {
    loop {
        let accepted = listener.accept();
        if closing.load(Ordering::Acquire) {
            return;
        }
        match accepted {
            Ok((stream, _)) => {
                if let Some((cmd, token)) = hear(&stream) {
                    if !token.is_empty() {
                        set_activation_token(&token);
                    }
                    if cmd == LEDE_TRAY_CMD_TOGGLE_DICTATION {
                        // A held shortcut runs `--toggle` again and again: the key's side makes one press of it
                        desktop_key_pressed(queues);
                    } else {
                        unsafe { lede_internal_push_tray_cmd(Arc::as_ptr(queues) as *mut c_void, cmd) };
                        LinuxPlatform::wake_main_loop();
                    }
                    let _ = (&stream).write_all(b"ok\n");
                }
            }
            // No file descriptors left, for example: try again, but not in a hot loop
            Err(_) => thread::sleep(Duration::from_millis(200)),
        }
    }
}

fn hear(stream: &UnixStream) -> Option<(u32, String)> {
    if peer_uid(stream.as_raw_fd())? != uid() {
        return None;
    }
    stream.set_read_timeout(Some(SERVER_PATIENCE)).ok()?;
    stream.set_write_timeout(Some(SERVER_PATIENCE)).ok()?;
    let mut line = String::new();
    BufReader::new(stream.take(MAX_LINE)).read_line(&mut line).ok()?;
    parse(&line)
}

fn parse(line: &str) -> Option<(u32, String)> {
    let (cmd, token) = line.strip_suffix('\n')?.split_once(' ')?;
    let cmd = cmd.parse().ok().filter(|c| (1..=LAST_COMMAND).contains(c))?;
    Some((cmd, clean_token(token).to_owned()))
}

/// A token is opaque, but it is one printable word-like line; anything else is dropped rather than passed on.
fn clean_token(token: &str) -> &str {
    if token.len() <= 1024 && !token.chars().any(char::is_control) { token } else { "" }
}

fn send(folder: &Path, name: &str, cmd_id: u32, token: &str) -> i32 {
    let Ok(dir) = File::open(folder) else { return LEDE_ERR_DEVICE_UNAVAIL };
    // Refused: the file of a crashed app. Not found: no app.
    let Ok(mut stream) = UnixStream::connect(short_path(&dir, name)) else { return LEDE_ERR_DEVICE_UNAVAIL };
    if peer_uid(stream.as_raw_fd()) != Some(uid()) {
        return LEDE_ERR_DEVICE_UNAVAIL;
    }
    let _ = stream.set_read_timeout(Some(PATIENCE));
    let _ = stream.set_write_timeout(Some(PATIENCE));
    let mut answer = String::new();
    let asked = stream.write_all(format!("{cmd_id} {}\n", clean_token(token)).as_bytes());
    if asked.is_ok() && BufReader::new(stream.take(16)).read_line(&mut answer).is_ok() && answer == "ok\n" {
        LEDE_OK
    } else {
        LEDE_ERR_IO
    }
}

/// Where the socket may be, best first. A start over SSH or from cron lacks `XDG_RUNTIME_DIR` but means the same app.
fn folders() -> Vec<PathBuf> {
    let own = |p: &PathBuf| p.is_absolute() && fs::metadata(p).is_ok_and(|m| m.is_dir() && m.uid() == uid());
    let named = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from);
    let usual = PathBuf::from(format!("/run/user/{}", uid()));
    let mut all: Vec<PathBuf> = named.into_iter().chain([usual]).filter(own).collect();
    all.push(LinuxPlatform::app_data_dir(APP_ID));
    all.dedup();
    all
}

fn socket_name() -> String {
    name_for(&LinuxPlatform::app_data_dir(APP_ID))
}

/// Two data folders are two apps with a lock each. FNV-1a: it has to be the same in every version, and `DefaultHasher`
/// promises nothing.
fn name_for(data_dir: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    let hash = data_dir.as_os_str().as_bytes().iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("bloodhush-{hash:016x}.sock")
}

/// A socket address holds 107 bytes, a home folder can be longer. Through the open folder it is always short.
fn short_path(dir: &File, name: &str) -> PathBuf {
    PathBuf::from(format!("/proc/self/fd/{}/{name}", dir.as_raw_fd()))
}

const SHUT_RDWR: i32 = 2;
const SOL_SOCKET: i32 = 1;
const SO_PEERCRED: i32 = 17;

unsafe extern "C" {
    fn getuid() -> u32;
    fn shutdown(fd: RawFd, how: i32) -> i32;
    fn getsockopt(fd: RawFd, level: i32, name: i32, value: *mut c_void, len: *mut u32) -> i32;
}

pub(super) fn uid() -> u32 {
    unsafe { getuid() }
}

fn peer_uid(fd: RawFd) -> Option<u32> {
    let mut cred = [u32::MAX; 3]; // struct ucred: pid, uid, gid
    let mut len = size_of_val(&cred) as u32;
    let rc = unsafe { getsockopt(fd, SOL_SOCKET, SO_PEERCRED, cred.as_mut_ptr().cast(), &mut len) };
    (rc == 0 && len as usize == size_of_val(&cred)).then_some(cred[1])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::time::Instant;

    fn queues() -> Arc<ShimQueues> {
        Arc::new(ShimQueues {
            ipc_inbox: Arc::new(Mutex::new(VecDeque::new())),
            tray_cmds: Mutex::new(VecDeque::new()),
            key_events: Mutex::new(VecDeque::new()),
        })
    }

    fn heard(q: &ShimQueues) -> Vec<u32> {
        q.tray_cmds.lock().unwrap().drain(..).map(|(cmd, _)| cmd).collect()
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bloodhush-control-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_command_arrives_and_the_socket_is_gone_afterwards() {
        let dir = folder("arrives");
        assert_eq!(send(&dir, "s", 1, ""), LEDE_ERR_DEVICE_UNAVAIL, "nobody listens yet");
        let q = queues();
        let server = Server::open(&dir, "s", Arc::clone(&q)).unwrap();
        assert_eq!(fs::metadata(dir.join("s")).unwrap().mode() & 0o777, 0o600);
        let began = Instant::now();
        assert_eq!(send(&dir, "s", 3, ""), LEDE_OK);
        assert!(began.elapsed() < Duration::from_millis(50), "{:?}", began.elapsed());
        assert_eq!(send(&dir, "s", 4, ""), LEDE_OK);
        assert_eq!(heard(&q), [3, 4]);
        drop(server);
        assert!(!dir.join("s").exists());
        assert_eq!(send(&dir, "s", 1, ""), LEDE_ERR_DEVICE_UNAVAIL);
        assert_eq!(Arc::strong_count(&q), 1, "the thread let go of the queues");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_file_of_a_crashed_app_is_no_app_and_is_replaced() {
        let dir = folder("crash");
        drop(UnixListener::bind(dir.join("s")).unwrap()); // std leaves the file, like kill -9
        assert!(dir.join("s").exists());
        while UnixStream::connect(dir.join("s")).is_ok() {
            thread::yield_now(); // a program that another test just starts still has a copy of the socket
        }
        assert_eq!(send(&dir, "s", 1, ""), LEDE_ERR_DEVICE_UNAVAIL);
        let q = queues();
        let _server = Server::open(&dir, "s", Arc::clone(&q)).unwrap();
        assert_eq!(send(&dir, "s", 1, ""), LEDE_OK);
        assert_eq!(heard(&q), [1]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_folder_longer_than_a_socket_address_works() {
        let base = folder("long");
        let dir = base.join("x".repeat(120)).join("y".repeat(120));
        assert!(UnixListener::bind(dir.join("s")).is_err());
        let q = queues();
        let server = Server::open(&dir, "s", Arc::clone(&q)).unwrap();
        assert_eq!(send(&dir, "s", 3, ""), LEDE_OK);
        assert_eq!(heard(&q), [3]);
        drop(server);
        assert!(!dir.join("s").exists());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn many_at_once_are_all_heard() {
        let dir = folder("many");
        let q = queues();
        let _server = Server::open(&dir, "s", Arc::clone(&q)).unwrap();
        thread::scope(|s| {
            for _ in 0..32 {
                s.spawn(|| assert_eq!(send(&dir, "s", 1, ""), LEDE_OK));
            }
        });
        assert_eq!(heard(&q).len(), 32);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_silent_or_rude_client_does_not_end_the_server() {
        let dir = folder("rude");
        let q = queues();
        let _server = Server::open(&dir, "s", Arc::clone(&q)).unwrap();
        drop(UnixStream::connect(dir.join("s")).unwrap());
        let _silent = UnixStream::connect(dir.join("s")).unwrap();
        UnixStream::connect(dir.join("s")).unwrap().write_all(&[0xff; 9000]).ok();
        UnixStream::connect(dir.join("s")).unwrap().write_all(b"99 \n").unwrap();
        assert_eq!(send(&dir, "s", 1, ""), LEDE_OK);
        assert_eq!(heard(&q), [1]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_line_is_a_known_command_and_a_printable_token() {
        assert_eq!(parse("1 gnome-shell/Bloodhush/1-2_TIME3\n"), Some((1, "gnome-shell/Bloodhush/1-2_TIME3".into())));
        assert_eq!(parse("2 \n"), Some((2, String::new())));
        assert_eq!(parse("1 a\u{7}b\n"), Some((1, String::new())));
        for bad in ["", "1", "1 token without an end", "0 \n", "7 \n", "-1 \n", "x y\n"] {
            assert_eq!(parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_peer_is_known_by_its_uid() {
        let (a, _b) = UnixStream::pair().unwrap();
        assert_eq!(peer_uid(a.as_raw_fd()), Some(uid()));
        assert_eq!(peer_uid(-1), None);
    }

    #[test]
    fn two_data_folders_are_two_apps() {
        assert_eq!(name_for(Path::new("/a")), name_for(Path::new("/a")));
        assert_ne!(name_for(Path::new("/a")), name_for(Path::new("/b")));
        assert_eq!(name_for(Path::new("")), "bloodhush-cbf29ce484222325.sock");
    }
}
