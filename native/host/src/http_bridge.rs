//! Optional localhost-only (127.0.0.1:0) HTTP + SSE + synchronous POST /rpc + streaming
//! `POST /api/upload-audio` UI bridge.
//!
//! Security, Idle-Power & Concurrency guarantees:
//! - Blocking `TcpListener::accept()` (`0.0 Hz` idle wakeups); `stop()` unblocks via 50ms
//!   loopback self-connect, joins the accept thread, drains active uploads (<= 200ms),
//!   and removes all owned temporary upload files & the per-run upload directory.
//! - Strict `Host` validation (`127.0.0.1:<port>`, case-insensitive `localhost:<port>`,
//!   or `[::1]:<port>`), missing/duplicate `Host`/`Origin`/`Content-Length` -> `400`,
//!   `Transfer-Encoding` rejected with `501`, oversize bodies -> `413`.
//! - Bounded headers, Slowloris overall header deadline (5s), max 32 concurrent connections,
//!   max 16 SSE clients, CSP + `X-Content-Type-Options: nosniff` + `X-Frame-Options: DENY`.
//! - Streaming `POST /api/upload-audio`: exact `Origin` required, `Sec-Fetch-Site` in
//!   `{same-origin, none}`, `X-Bloodhush-Upload: 1`, percent-decoded sanitized `X-Filename`,
//!   `1..=256 MiB`, max 2 concurrent (`429`), streamed strictly from `BufReader`, magic-byte
//!   sniffed via `crate::media::detect_supported_media_ext` (`415`), `0700` non-symlink
//!   `<uploads>/run-<pid>-<seq>/`, `0600` `create_new` files, RAII temp cleanup guard,
//!   and ownership-fenced `cleanup_upload`.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};

const DEFAULT_RPC_WAIT_TIMEOUT: Duration = Duration::from_secs(30);
const HEADER_READ_DEADLINE: Duration = Duration::from_secs(5);
const RPC_BODY_READ_DEADLINE: Duration = Duration::from_secs(10);
const UPLOAD_DEADLINE: Duration = Duration::from_secs(120);
const UPLOAD_READ_SLICE_TIMEOUT: Duration = Duration::from_millis(50);
const STOP_POKE_TIMEOUT: Duration = Duration::from_millis(50);
const STOP_UPLOAD_DRAIN_TIMEOUT: Duration = Duration::from_millis(200);

const MAX_HEADER_LINE_BYTES: usize = 8 * 1024;
const MAX_TOTAL_HEADER_BYTES: usize = 16 * 1024;
const MAX_HEADERS: usize = 64;
const MAX_CONCURRENT_CONNS: usize = 32;
const MAX_SSE_CLIENTS: usize = 16;
const MAX_CONCURRENT_UPLOADS: usize = 2;
const MAX_RPC_BODY_BYTES: usize = 4 * 1024 * 1024;
const MAX_UPLOAD_BYTES: usize = 256 * 1024 * 1024;

const CSP_HEADER_VALUE: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const SECURITY_HEADERS: &str = "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\n";

static RUN_DIR_SEQ: AtomicU64 = AtomicU64::new(1);

type WaiterEntry = (u64, mpsc::SyncSender<String>);
type WaiterMap = Arc<Mutex<HashMap<String, VecDeque<WaiterEntry>>>>;

struct BridgeShared {
    port: u16,
    rpc_timeout: Duration,
    ui_dir: PathBuf,
    uploads_base_dir: PathBuf,
    run_uploads_dir: PathBuf,
    dir_init_mu: Mutex<()>,
    ipc_inbox: Arc<Mutex<VecDeque<String>>>,
    running: Arc<AtomicBool>,
    sse_clients: Arc<Mutex<Vec<TcpStream>>>,
    waiters: WaiterMap,
    next_waiter_id: Arc<AtomicU64>,
    next_upload_seq: AtomicU64,
    active_conns: AtomicUsize,
    active_uploads: AtomicUsize,
    owned_uploads: Mutex<HashSet<PathBuf>>,
}

pub struct HttpBridge {
    shared: Arc<BridgeShared>,
    accept_thread: Mutex<Option<JoinHandle<()>>>,
}

impl HttpBridge {
    pub fn start(
        ui_dir: PathBuf,
        port_hint: u16,
        ipc_inbox: Arc<Mutex<VecDeque<String>>>,
    ) -> Result<Self, String> {
        Self::start_with_timeout(ui_dir, port_hint, ipc_inbox, DEFAULT_RPC_WAIT_TIMEOUT)
    }

    pub fn start_with_timeout(
        ui_dir: PathBuf,
        port_hint: u16,
        ipc_inbox: Arc<Mutex<VecDeque<String>>>,
        rpc_timeout: Duration,
    ) -> Result<Self, String> {
        let default_uploads = std::env::temp_dir().join("bloodhush-uploads");
        Self::start_with_uploads_dir(ui_dir, port_hint, ipc_inbox, rpc_timeout, default_uploads)
    }

    pub fn start_with_uploads_dir(
        ui_dir: PathBuf,
        port_hint: u16,
        ipc_inbox: Arc<Mutex<VecDeque<String>>>,
        rpc_timeout: Duration,
        uploads_base_dir: PathBuf,
    ) -> Result<Self, String> {
        let listener = TcpListener::bind(("127.0.0.1", port_hint))
            .map_err(|e| format!("bind 127.0.0.1:{port_hint} failed: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("local_addr failed: {e}"))?
            .port();
        // Blocking accept(): 0.0 Hz idle CPU wakeups.
        listener
            .set_nonblocking(false)
            .map_err(|e| format!("set_nonblocking(false) failed: {e}"))?;

        let pid = std::process::id();
        let seq = RUN_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let run_uploads_dir = uploads_base_dir.join(format!("run-{pid}-{seq}"));

        let shared = Arc::new(BridgeShared {
            port,
            rpc_timeout,
            ui_dir,
            uploads_base_dir,
            run_uploads_dir,
            dir_init_mu: Mutex::new(()),
            ipc_inbox,
            running: Arc::new(AtomicBool::new(true)),
            sse_clients: Arc::new(Mutex::new(Vec::new())),
            waiters: Arc::new(Mutex::new(HashMap::new())),
            next_waiter_id: Arc::new(AtomicU64::new(1)),
            next_upload_seq: AtomicU64::new(1),
            active_conns: AtomicUsize::new(0),
            active_uploads: AtomicUsize::new(0),
            owned_uploads: Mutex::new(HashSet::new()),
        });

        let accept_shared = Arc::clone(&shared);
        let handle = thread::spawn(move || {
            while accept_shared.running.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _addr)) => {
                        if !accept_shared.running.load(Ordering::Acquire) {
                            let _ = stream.shutdown(Shutdown::Both);
                            break;
                        }
                        if !try_acquire_slot(&accept_shared.active_conns, MAX_CONCURRENT_CONNS) {
                            write_simple_response(
                                &mut stream,
                                "503 Service Unavailable",
                                "application/json; charset=utf-8",
                                "",
                                b"{\"error\":\"too many concurrent connections\"}",
                            );
                            continue;
                        }
                        let st = Arc::clone(&accept_shared);
                        thread::spawn(move || {
                            let _conn_guard = SlotGuard(&st.active_conns);
                            handle_client(stream, &st);
                        });
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
        });

        Ok(Self {
            shared,
            accept_thread: Mutex::new(Some(handle)),
        })
    }

    pub fn port(&self) -> u16 {
        self.shared.port
    }

    pub fn run_uploads_dir(&self) -> &Path {
        &self.shared.run_uploads_dir
    }

    /// Delete an uploaded temp file ONLY if this `HttpBridge` instance owns it.
    pub fn cleanup_upload(&self, path: &str) -> bool {
        if path.is_empty() {
            return false;
        }
        let target = PathBuf::from(path);
        let removed = if let Ok(mut set) = self.shared.owned_uploads.lock() {
            set.remove(&target)
        } else {
            false
        };
        if !removed {
            return false;
        }
        let _ = fs::remove_file(&target);
        true
    }

    /// Fulfill any pending synchronous `POST /rpc` waiter matching `req_id_opt` (or JSON `"id"`),
    /// returning `true` if a synchronous HTTP caller was waiting for this response.
    pub fn respond_json(&self, req_id_opt: Option<&str>, json: &str) -> bool {
        let key = req_id_opt
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                if looks_like_rpc_response(json) {
                    extract_json_id_token(json)
                } else {
                    None
                }
            });
        let Some(id_key) = key else {
            return false;
        };
        let sender_opt = if let Ok(mut map) = self.shared.waiters.lock() {
            let s = map.get_mut(&id_key).and_then(|q| q.pop_front().map(|(_, tx)| tx));
            if map.get(&id_key).is_some_and(|q| q.is_empty()) {
                map.remove(&id_key);
            }
            s
        } else {
            None
        };
        if let Some(tx) = sender_opt {
            let _ = tx.try_send(json.to_owned());
            return true;
        }
        false
    }

    /// Broadcast an async notification (or event) to all SSE `/events` clients.
    pub fn broadcast_sse(&self, json: &str) {
        let payload = format!("data: {}\n\n", json.replace('\n', " "));
        if let Ok(mut clients) = self.shared.sse_clients.lock() {
            clients.retain_mut(|stream| {
                stream.write_all(payload.as_bytes()).is_ok() && stream.flush().is_ok()
            });
        }
    }

    /// Called by `lede_shim_webview_send`: fulfills matching synchronous `POST /rpc` waiter first,
    /// and broadcasts to SSE clients for live event listeners.
    pub fn broadcast_json(&self, json: &str) {
        let _ = self.respond_json(None, json);
        self.broadcast_sse(json);
    }

    pub fn stop(&self) {
        let was_running = self.shared.running.swap(false, Ordering::AcqRel);

        if let Ok(mut clients) = self.shared.sse_clients.lock() {
            for s in clients.iter() {
                let _ = s.shutdown(Shutdown::Both);
            }
            clients.clear();
        }
        if let Ok(mut w) = self.shared.waiters.lock() {
            w.clear();
        }

        if was_running {
            let addr = SocketAddr::from(([127, 0, 0, 1], self.shared.port));
            let _ = TcpStream::connect_timeout(&addr, STOP_POKE_TIMEOUT);
        }

        if let Ok(mut guard) = self.accept_thread.lock()
            && let Some(h) = guard.take()
        {
            let _ = h.join();
        }

        // Wait up to 200ms for active uploads to observe running == false and clean up RAII temps.
        let drain_deadline = Instant::now() + STOP_UPLOAD_DRAIN_TIMEOUT;
        while self.shared.active_uploads.load(Ordering::Acquire) > 0
            && Instant::now() < drain_deadline
        {
            thread::sleep(Duration::from_millis(5));
        }

        // Clean up any remaining owned uploads and remove our per-run uploads directory.
        if let Ok(mut owned) = self.shared.owned_uploads.lock() {
            for p in owned.drain() {
                let _ = fs::remove_file(&p);
            }
        }
        if self.shared.run_uploads_dir.exists() {
            let _ = fs::remove_dir_all(&self.shared.run_uploads_dir);
        }
    }
}

impl Drop for HttpBridge {
    fn drop(&mut self) {
        self.stop();
    }
}

struct SlotGuard<'a>(&'a AtomicUsize);
impl Drop for SlotGuard<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

fn try_acquire_slot(counter: &AtomicUsize, limit: usize) -> bool {
    let mut cur = counter.load(Ordering::Acquire);
    loop {
        if cur >= limit {
            return false;
        }
        match counter.compare_exchange_weak(cur, cur + 1, Ordering::AcqRel, Ordering::Acquire) {
            Ok(_) => return true,
            Err(next) => cur = next,
        }
    }
}

struct TempFileGuard {
    path: Option<PathBuf>,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path: Some(path) }
    }

    fn defuse(&mut self) -> Option<PathBuf> {
        self.path.take()
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if let Some(p) = self.path.take() {
            let _ = fs::remove_file(&p);
        }
    }
}

pub fn is_allowed_host(host: &str, port: u16) -> bool {
    let h = host.trim();
    let port_str = port.to_string();
    if let Some(rest) = h.strip_prefix("127.0.0.1:") {
        return rest == port_str;
    }
    if let Some(rest) = h.strip_prefix("[::1]:") {
        return rest == port_str;
    }
    if let Some((name, p)) = h.split_once(':') {
        return name.eq_ignore_ascii_case("localhost") && p == port_str;
    }
    false
}

fn is_exact_allowed_origin(orig: &str, port: u16) -> bool {
    let o = orig.trim();
    let Some(authority) = o.strip_prefix("http://") else {
        return false;
    };
    is_allowed_host(authority, port)
}

pub fn is_allowed_origin(origin: Option<&str>, port: u16) -> bool {
    let Some(orig) = origin else {
        return true; // No Origin header (same-origin GET or native/CLI client)
    };
    is_exact_allowed_origin(orig, port)
}

fn cors_headers_for_origin(origin: Option<&str>) -> String {
    match origin {
        Some(orig) => format!("Access-Control-Allow-Origin: {}\r\nVary: Origin\r\n", orig.trim()),
        None => String::new(),
    }
}

/// False once the reader of an event stream has gone. Writing finds that out too, but an idle app writes nothing.
fn is_still_open(stream: &TcpStream) -> bool {
    let _ = stream.set_nonblocking(true);
    let gone = match stream.peek(&mut [0u8; 1]) {
        Ok(n) => n == 0,
        Err(e) => e.kind() != std::io::ErrorKind::WouldBlock,
    };
    let _ = stream.set_nonblocking(false);
    !gone
}

/// The uid of the socket `local` -> `remote` in a table such as `/proc/net/tcp`.
#[cfg(any(target_os = "linux", test))]
fn socket_owner(table: &str, local: SocketAddr, remote: SocketAddr) -> Option<u32> {
    // Addresses are printed as numbers in the byte order of the machine; tcp6 puts 96 bits before an IPv4 one.
    let hex = |a: SocketAddr| match a {
        SocketAddr::V4(v4) => format!("{:08X}:{:04X}", u32::from_ne_bytes(v4.ip().octets()), v4.port()),
        SocketAddr::V6(_) => String::new(),
    };
    let (local, remote) = (hex(local), hex(remote));
    if local.is_empty() || remote.is_empty() {
        return None;
    }
    table.lines().find_map(|line| {
        let mut f = line.split_whitespace().skip(1);
        let here = f.next()?.ends_with(&local) && f.next()?.ends_with(&remote) && f.next()? == "01";
        if here { f.nth(3)?.parse().ok() } else { None }
    })
}

/// Linux: a local port is open to every user of the computer, and only a browser sends `Origin`. The kernel knows whose
/// socket is at the other end, so nobody else gets an answer. No token is needed, which others could read in the
/// arguments of the browser. Only a connected socket (state 01) counts: one that its owner has already closed is listed as
/// root's, which would be the owner of the app when root runs it.
#[cfg(target_os = "linux")]
fn is_other_user(stream: &TcpStream) -> bool {
    use std::os::unix::fs::MetadataExt;
    let (Ok(here), Ok(peer), Ok(me)) = (stream.local_addr(), stream.peer_addr(), fs::metadata("/proc/self")) else {
        return true;
    };
    // A socket can be missing from one reading while others come and go
    for _ in 0..3 {
        let tables: Vec<String> = ["/proc/net/tcp", "/proc/net/tcp6"].iter().filter_map(|p| fs::read_to_string(p).ok()).collect();
        if tables.is_empty() {
            return false; // no such table here: the checks of Host and Origin remain
        }
        if let Some(uid) = tables.iter().find_map(|t| socket_owner(t, peer, here)) {
            return uid != me.uid();
        }
    }
    true
}

#[cfg(not(target_os = "linux"))]
fn is_other_user(_stream: &TcpStream) -> bool {
    false
}

fn looks_like_rpc_response(json: &str) -> bool {
    json.contains("\"result\"") || json.contains("\"error\"")
}

/// Extract top-level `"id"` JSON value token (e.g. `1`, `"abc"`, `42`) with zero external JSON deps.
pub fn extract_json_id_token(json: &str) -> Option<String> {
    let bytes = json.as_bytes();
    let mut i = 0usize;
    let mut depth = 0i32;
    let mut in_str = false;
    let mut esc = false;

    while i < bytes.len() {
        let b = bytes[i];
        if in_str {
            if esc {
                esc = false;
            } else if b == b'\\' {
                esc = true;
            } else if b == b'"' {
                in_str = false;
            }
            i += 1;
            continue;
        }
        match b {
            b'{' => depth += 1,
            b'}' => depth -= 1,
            b'"' => {
                if depth == 1 && bytes[i..].starts_with(b"\"id\"") {
                    let mut j = i + 4;
                    while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    if j < bytes.len() && bytes[j] == b':' {
                        j += 1;
                        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                            j += 1;
                        }
                        if j >= bytes.len() {
                            return None;
                        }
                        let start = j;
                        if bytes[j] == b'"' {
                            j += 1;
                            let mut s_esc = false;
                            while j < bytes.len() {
                                if s_esc {
                                    s_esc = false;
                                } else if bytes[j] == b'\\' {
                                    s_esc = true;
                                } else if bytes[j] == b'"' {
                                    j += 1;
                                    break;
                                }
                                j += 1;
                            }
                            let tok = &json[start..j];
                            return Some(tok.to_owned());
                        } else {
                            while j < bytes.len()
                                && !matches!(bytes[j], b',' | b'}' | b' ' | b'\t' | b'\r' | b'\n')
                            {
                                j += 1;
                            }
                            let tok = json[start..j].trim();
                            if tok.is_empty() || tok == "null" {
                                return None;
                            }
                            return Some(tok.to_owned());
                        }
                    }
                }
                in_str = true;
            }
            _ => {}
        }
        i += 1;
    }
    None
}

enum LineReadError {
    Eof,
    Timeout,
    TooLong,
    Io,
}

fn read_bounded_line(
    reader: &mut BufReader<TcpStream>,
    deadline: Instant,
    max_len: usize,
) -> Result<String, LineReadError> {
    let mut buf = Vec::new();
    loop {
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem.is_zero() {
            return Err(LineReadError::Timeout);
        }
        let _ = reader.get_ref().set_read_timeout(Some(rem));
        let avail = match reader.fill_buf() {
            Ok(slice) => slice,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                return Err(LineReadError::Timeout);
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(LineReadError::Io),
        };
        if avail.is_empty() {
            if buf.is_empty() {
                return Err(LineReadError::Eof);
            }
            break;
        }
        if let Some(nl) = avail.iter().position(|&b| b == b'\n') {
            let take = nl + 1;
            if buf.len() + take > max_len {
                return Err(LineReadError::TooLong);
            }
            buf.extend_from_slice(&avail[..take]);
            reader.consume(take);
            break;
        } else {
            let take = avail.len();
            if buf.len() + take > max_len {
                return Err(LineReadError::TooLong);
            }
            buf.extend_from_slice(avail);
            reader.consume(take);
        }
    }
    String::from_utf8(buf).map_err(|_| LineReadError::Io)
}

fn write_simple_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    extra_headers: &str,
    body: &[u8],
) {
    let hdr = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nCache-Control: no-cache\r\n{SECURITY_HEADERS}{extra_headers}Connection: close\r\nContent-Length: {}\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(hdr.as_bytes());
    if !body.is_empty() {
        let _ = stream.write_all(body);
    }
    let _ = stream.flush();
}

/// Says no and lets the sender finish. Closing while its body is still under way makes the system
/// reset the connection, and the answer is lost with it. Reads at most 1 MiB and for 250 ms.
fn refuse(stream: &mut TcpStream, reader: &mut BufReader<TcpStream>, status: &str, extra: &str, body: &[u8]) {
    write_simple_response(stream, status, "application/json; charset=utf-8", extra, body);
    let _ = stream.shutdown(Shutdown::Write);
    let until = Instant::now() + Duration::from_millis(250);
    let mut left = 1024 * 1024usize;
    let mut scrap = [0u8; 4096];
    while left > 0 {
        let wait = until.saturating_duration_since(Instant::now());
        if wait.is_zero() || stream.set_read_timeout(Some(wait)).is_err() {
            return;
        }
        match reader.read(&mut scrap) {
            Ok(n) if n > 0 => left = left.saturating_sub(n),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            _ => return,
        }
    }
}

fn send_100_continue(stream: &mut TcpStream) -> bool {
    stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").is_ok() && stream.flush().is_ok()
}

fn percent_decode_utf8(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

fn truncate_utf8_str(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut cut = max_bytes;
    while cut > 0 && !s.is_char_boundary(cut) {
        cut -= 1;
    }
    &s[..cut]
}

fn sanitize_upload_filename(raw_header: Option<&str>, fallback_ext: &str) -> (String, String) {
    let decoded = raw_header.map(percent_decode_utf8).unwrap_or_default();
    let leaf = decoded
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();

    let mut clean = String::new();
    for ch in leaf.chars() {
        if ch == '\0' || ch.is_control() {
            continue;
        }
        if matches!(ch, ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            clean.push('_');
        } else {
            clean.push(ch);
        }
    }
    let clean = clean.trim_start_matches('.').trim();
    let display_name = if clean.is_empty() || clean == "." || clean == ".." {
        format!("upload.{fallback_ext}")
    } else {
        truncate_utf8_str(clean, 120).to_owned()
    };

    let stem_raw = match display_name.rfind('.') {
        Some(idx) if idx > 0 => &display_name[..idx],
        _ => display_name.as_str(),
    };
    let stem_trimmed = stem_raw.trim_matches('.').trim();
    let stem = if stem_trimmed.is_empty() {
        "upload".to_owned()
    } else {
        truncate_utf8_str(stem_trimmed, 64).to_owned()
    };
    (display_name, stem)
}

fn verify_private_dir(path: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("symlink_metadata({}) failed: {e}", path.display()))?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(format!("upload dir is symlink or non-directory: {}", path.display()));
    }
    #[cfg(unix)]
    {
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
            .map_err(|e| format!("set_permissions(0700, {}) failed: {e}", path.display()))?;
        let verified = fs::symlink_metadata(path)
            .map_err(|e| format!("symlink_metadata({}) failed: {e}", path.display()))?;
        if verified.file_type().is_symlink() || !verified.is_dir() {
            return Err(format!("upload dir is symlink or non-directory: {}", path.display()));
        }
        let mode = verified.permissions().mode() & 0o777;
        if mode != 0o700 {
            return Err(format!(
                "upload dir mode is {mode:o}, expected 700: {}",
                path.display()
            ));
        }
    }
    Ok(())
}

fn ensure_private_run_dir(shared: &BridgeShared) -> Result<PathBuf, String> {
    let _guard = shared
        .dir_init_mu
        .lock()
        .map_err(|_| "dir_init_mu poisoned".to_owned())?;

    if !shared.uploads_base_dir.exists() {
        let mut b = DirBuilder::new();
        b.recursive(true);
        #[cfg(unix)]
        b.mode(0o700);
        b.create(&shared.uploads_base_dir)
            .map_err(|e| format!("create uploads base dir failed: {e}"))?;
    }
    verify_private_dir(&shared.uploads_base_dir)?;

    if !shared.run_uploads_dir.exists() {
        let mut b = DirBuilder::new();
        #[cfg(unix)]
        b.mode(0o700);
        b.create(&shared.run_uploads_dir)
            .map_err(|e| format!("create run uploads dir failed: {e}"))?;
    }
    verify_private_dir(&shared.run_uploads_dir)?;

    Ok(shared.run_uploads_dir.clone())
}

fn create_private_upload_file(path: &Path) -> Result<fs::File, std::io::Error> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    opts.mode(0o600);
    opts.open(path)
}

fn read_exact_with_deadline(
    reader: &mut BufReader<TcpStream>,
    buf: &mut [u8],
    deadline: Instant,
    running: &AtomicBool,
) -> Result<(), &'static str> {
    let mut off = 0usize;
    while off < buf.len() {
        if !running.load(Ordering::Acquire) {
            return Err("stopped");
        }
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem.is_zero() {
            return Err("timeout");
        }
        let slice_to = rem.min(UPLOAD_READ_SLICE_TIMEOUT);
        let _ = reader.get_ref().set_read_timeout(Some(slice_to));
        match reader.read(&mut buf[off..]) {
            Ok(0) => return Err("eof"),
            Ok(n) => off += n,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                continue;
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err("io"),
        }
    }
    Ok(())
}

fn handle_client(mut stream: TcpStream, shared: &BridgeShared) {
    let _ = stream.set_nonblocking(false);
    let header_deadline = Instant::now() + HEADER_READ_DEADLINE;

    let mut reader = match stream.try_clone() {
        Ok(s) => BufReader::new(s),
        Err(_) => return,
    };

    let req_line = match read_bounded_line(&mut reader, header_deadline, MAX_HEADER_LINE_BYTES) {
        Ok(l) => l,
        Err(LineReadError::Timeout) => {
            write_simple_response(
                &mut stream,
                "408 Request Timeout",
                "application/json; charset=utf-8",
                "",
                b"{\"error\":\"request header timeout\"}",
            );
            return;
        }
        Err(LineReadError::TooLong) => {
            write_simple_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json; charset=utf-8",
                "",
                b"{\"error\":\"request line too long\"}",
            );
            return;
        }
        Err(_) => return,
    };

    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        write_simple_response(
            &mut stream,
            "400 Bad Request",
            "application/json; charset=utf-8",
            "",
            b"{\"error\":\"malformed request line\"}",
        );
        return;
    }
    let method = parts[0];
    let raw_target = parts[1];
    let path_only = raw_target.split('?').next().unwrap_or("/");

    let mut total_hdr_bytes = req_line.len();
    let mut header_count = 0usize;
    let mut host_header: Option<String> = None;
    let mut origin_header: Option<String> = None;
    let mut content_length_opt: Option<usize> = None;
    let mut sec_fetch_site: Option<String> = None;
    let mut x_lede_upload: Option<String> = None;
    let mut x_filename: Option<String> = None;
    let mut expect_continue = false;
    let mut has_transfer_encoding = false;

    loop {
        let line = match read_bounded_line(&mut reader, header_deadline, MAX_HEADER_LINE_BYTES) {
            Ok(l) => l,
            Err(LineReadError::Timeout) => {
                write_simple_response(
                    &mut stream,
                    "408 Request Timeout",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"header read deadline exceeded\"}",
                );
                return;
            }
            Err(LineReadError::TooLong) => {
                write_simple_response(
                    &mut stream,
                    "431 Request Header Fields Too Large",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"header line too large\"}",
                );
                return;
            }
            Err(LineReadError::Eof) => break,
            Err(LineReadError::Io) => return,
        };
        total_hdr_bytes += line.len();
        if total_hdr_bytes > MAX_TOTAL_HEADER_BYTES {
            write_simple_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json; charset=utf-8",
                "",
                b"{\"error\":\"headers exceed 16 KiB limit\"}",
            );
            return;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        header_count += 1;
        if header_count > MAX_HEADERS {
            write_simple_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json; charset=utf-8",
                "",
                b"{\"error\":\"too many headers\"}",
            );
            return;
        }
        let Some((k, v)) = trimmed.split_once(':') else {
            write_simple_response(
                &mut stream,
                "400 Bad Request",
                "application/json; charset=utf-8",
                "",
                b"{\"error\":\"malformed header\"}",
            );
            return;
        };
        let k_trim = k.trim();
        let v_trim = v.trim();
        if k_trim.eq_ignore_ascii_case("host") {
            if host_header.is_some() {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"duplicate Host header\"}",
                );
                return;
            }
            host_header = Some(v_trim.to_owned());
        } else if k_trim.eq_ignore_ascii_case("origin") {
            if origin_header.is_some() {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"duplicate Origin header\"}",
                );
                return;
            }
            origin_header = Some(v_trim.to_owned());
        } else if k_trim.eq_ignore_ascii_case("content-length") {
            if content_length_opt.is_some() {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"duplicate Content-Length header\"}",
                );
                return;
            }
            if v_trim.is_empty() || !v_trim.bytes().all(|b| b.is_ascii_digit()) {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"invalid Content-Length\"}",
                );
                return;
            }
            let Ok(parsed) = v_trim.parse::<usize>() else {
                refuse(&mut stream, &mut reader, "413 Payload Too Large", "", b"{\"error\":\"Content-Length overflow\"}");
                return;
            };
            content_length_opt = Some(parsed);
        } else if k_trim.eq_ignore_ascii_case("transfer-encoding") {
            has_transfer_encoding = true;
        } else if k_trim.eq_ignore_ascii_case("sec-fetch-site") {
            if sec_fetch_site.is_some() {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"duplicate Sec-Fetch-Site header\"}",
                );
                return;
            }
            sec_fetch_site = Some(v_trim.to_owned());
        } else if k_trim.eq_ignore_ascii_case("x-bloodhush-upload") {
            if x_lede_upload.is_some() {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"duplicate X-Bloodhush-Upload header\"}",
                );
                return;
            }
            x_lede_upload = Some(v_trim.to_owned());
        } else if k_trim.eq_ignore_ascii_case("x-filename") {
            if x_filename.is_some() {
                write_simple_response(
                    &mut stream,
                    "400 Bad Request",
                    "application/json; charset=utf-8",
                    "",
                    b"{\"error\":\"duplicate X-Filename header\"}",
                );
                return;
            }
            x_filename = Some(v_trim.to_owned());
        } else if k_trim.eq_ignore_ascii_case("expect") {
            if v_trim.eq_ignore_ascii_case("100-continue") {
                expect_continue = true;
            }
        }
    }

    // Strict Host enforcement (DNS-rebinding defense)
    let Some(ref host_val) = host_header else {
        refuse(&mut stream, &mut reader, "400 Bad Request", "", b"{\"error\":\"missing Host header\"}");
        return;
    };
    if !is_allowed_host(host_val, shared.port) {
        refuse(&mut stream, &mut reader, "403 Forbidden", "", b"{\"error\":\"invalid Host header\"}");
        return;
    }

    if is_other_user(&stream) {
        refuse(&mut stream, &mut reader, "403 Forbidden", "", b"{\"error\":\"this app belongs to another user\"}");
        return;
    }

    // Reject Transfer-Encoding (chunked smuggling defense)
    if has_transfer_encoding {
        refuse(&mut stream, &mut reader, "501 Not Implemented", "", b"{\"error\":\"Transfer-Encoding is not supported\"}");
        return;
    }

    // Strict same-origin check on /rpc, /events, /api/upload-audio, and OPTIONS
    if (method == "OPTIONS"
        || path_only == "/rpc"
        || path_only == "/events"
        || path_only == "/api/upload-audio")
        && !is_allowed_origin(origin_header.as_deref(), shared.port)
    {
        refuse(&mut stream, &mut reader, "403 Forbidden", "", b"{\"error\":\"cross-origin request forbidden\"}");
        return;
    }

    let cors = cors_headers_for_origin(origin_header.as_deref());

    if method == "OPTIONS" {
        let extra = format!(
            "{cors}Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, X-Bloodhush-Upload, X-Filename\r\n"
        );
        let full = format!(
            "HTTP/1.1 204 No Content\r\n{SECURITY_HEADERS}{extra}Connection: close\r\nContent-Length: 0\r\n\r\n"
        );
        let _ = stream.write_all(full.as_bytes());
        let _ = stream.flush();
        return;
    }

    if method == "GET" && path_only == "/events" {
        if let Ok(mut clients) = shared.sse_clients.lock()
            && clients.len() >= MAX_SSE_CLIENTS
            && {
                clients.retain(is_still_open);
                clients.len() >= MAX_SSE_CLIENTS
            }
        {
            write_simple_response(
                &mut stream,
                "503 Service Unavailable",
                "application/json; charset=utf-8",
                &cors,
                b"{\"error\":\"too many SSE clients\"}",
            );
            return;
        }
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n{SECURITY_HEADERS}Connection: keep-alive\r\n{cors}\r\n: connected\n\n"
        );
        if stream.write_all(header.as_bytes()).is_ok() && stream.flush().is_ok() {
            let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
            if let Ok(mut clients) = shared.sse_clients.lock() {
                if clients.len() < MAX_SSE_CLIENTS {
                    clients.push(stream);
                } else {
                    let _ = stream.shutdown(Shutdown::Both);
                }
            }
        }
        return;
    }

    if method == "POST" && path_only == "/api/upload-audio" {
        handle_upload_audio(
            &mut stream,
            &mut reader,
            shared,
            origin_header.as_deref(),
            sec_fetch_site.as_deref(),
            x_lede_upload.as_deref(),
            x_filename.as_deref(),
            content_length_opt,
            expect_continue,
            &cors,
        );
        return;
    }

    if method == "POST" && path_only == "/rpc" {
        let content_length = content_length_opt.unwrap_or(0);
        if content_length > MAX_RPC_BODY_BYTES {
            refuse(&mut stream, &mut reader, "413 Payload Too Large", &cors, b"{\"error\":\"RPC payload exceeds 4 MiB limit\"}");
            return;
        }
        if expect_continue && !send_100_continue(&mut stream) {
            return;
        }
        let mut body = vec![0u8; content_length];
        if content_length > 0 {
            let body_deadline = Instant::now() + RPC_BODY_READ_DEADLINE;
            if let Err(kind) =
                read_exact_with_deadline(&mut reader, &mut body, body_deadline, &shared.running)
            {
                let status = if kind == "timeout" {
                    "408 Request Timeout"
                } else {
                    "400 Bad Request"
                };
                write_simple_response(
                    &mut stream,
                    status,
                    "application/json; charset=utf-8",
                    &cors,
                    b"{\"error\":\"incomplete RPC body\"}",
                );
                return;
            }
        }
        let Ok(text) = String::from_utf8(body) else {
            write_simple_response(
                &mut stream,
                "400 Bad Request",
                "application/json; charset=utf-8",
                &cors,
                b"{\"error\":\"invalid UTF-8 RPC body\"}",
            );
            return;
        };

        let id_opt = extract_json_id_token(&text);
        let rx_opt = if let Some(ref id_key) = id_opt {
            let wid = shared.next_waiter_id.fetch_add(1, Ordering::Relaxed);
            let (tx, rx) = mpsc::sync_channel::<String>(1);
            if let Ok(mut map) = shared.waiters.lock() {
                map.entry(id_key.clone()).or_default().push_back((wid, tx));
            }
            Some((id_key.clone(), wid, rx))
        } else {
            None
        };

        if let Ok(mut q) = shared.ipc_inbox.lock() {
            q.push_back(text);
        }
        crate::platform::wake_main_loop();

        if let Some((id_key, my_wid, rx)) = rx_opt {
            match rx.recv_timeout(shared.rpc_timeout) {
                Ok(resp_json) => {
                    write_simple_response(
                        &mut stream,
                        "200 OK",
                        "application/json; charset=utf-8",
                        &cors,
                        resp_json.as_bytes(),
                    );
                }
                Err(_) => {
                    if let Ok(mut map) = shared.waiters.lock()
                        && let Some(q) = map.get_mut(&id_key)
                    {
                        q.retain(|(wid, _)| *wid != my_wid);
                        if q.is_empty() {
                            map.remove(&id_key);
                        }
                    }
                    let err_body = format!(
                        "{{\"jsonrpc\":\"2.0\",\"id\":{},\"error\":{{\"code\":-32000,\"message\":\"RPC request timed out\"}}}}",
                        id_key
                    );
                    write_simple_response(
                        &mut stream,
                        "504 Gateway Timeout",
                        "application/json; charset=utf-8",
                        &cors,
                        err_body.as_bytes(),
                    );
                }
            }
        } else {
            write_simple_response(
                &mut stream,
                "202 Accepted",
                "application/json; charset=utf-8",
                &cors,
                b"{\"ok\":true}",
            );
        }
        return;
    }

    if method == "GET" {
        serve_static(&mut stream, &shared.ui_dir, path_only);
        return;
    }

    refuse(&mut stream, &mut reader, "405 Method Not Allowed", "", b"");
}

#[allow(clippy::too_many_arguments)]
fn handle_upload_audio(
    stream: &mut TcpStream,
    reader: &mut BufReader<TcpStream>,
    shared: &BridgeShared,
    origin_header: Option<&str>,
    sec_fetch_site: Option<&str>,
    x_lede_upload: Option<&str>,
    x_filename: Option<&str>,
    content_length_opt: Option<usize>,
    expect_continue: bool,
    cors: &str,
) {
    // 1. Exact Origin header is REQUIRED (rejects missing, null, empty, cross-origin)
    match origin_header {
        Some(orig) if is_exact_allowed_origin(orig, shared.port) => {}
        _ => {
            refuse(stream, reader, "403 Forbidden", "", b"{\"error\":\"exact same-origin Origin header required\"}");
            return;
        }
    }

    // 2. Sec-Fetch-Site must be in {same-origin, none} (when present)
    if let Some(sfs) = sec_fetch_site {
        if !sfs.eq_ignore_ascii_case("same-origin") && !sfs.eq_ignore_ascii_case("none") {
            refuse(stream, reader, "403 Forbidden", cors, b"{\"error\":\"Sec-Fetch-Site must be same-origin or none\"}");
            return;
        }
    }

    // 3. Explicit custom header X-Bloodhush-Upload: 1 required (blocks simple CSRF forms)
    if x_lede_upload != Some("1") {
        refuse(stream, reader, "403 Forbidden", cors, b"{\"error\":\"X-Bloodhush-Upload: 1 header required\"}");
        return;
    }

    // 4. Content-Length strictly in 1..=256 MiB
    let Some(content_length) = content_length_opt else {
        refuse(stream, reader, "400 Bad Request", cors, b"{\"error\":\"Content-Length required for upload\"}");
        return;
    };
    if content_length == 0 {
        refuse(stream, reader, "400 Bad Request", cors, b"{\"error\":\"empty upload body\"}");
        return;
    }
    if content_length > MAX_UPLOAD_BYTES {
        refuse(stream, reader, "413 Payload Too Large", cors, b"{\"error\":\"upload exceeds 256 MiB limit\"}");
        return;
    }

    // 5. Concurrency limit: max 2 simultaneous uploads -> 429
    if !try_acquire_slot(&shared.active_uploads, MAX_CONCURRENT_UPLOADS) {
        refuse(stream, reader, "429 Too Many Requests", cors, b"{\"error\":\"too many concurrent uploads\"}");
        return;
    }
    let _upload_slot = SlotGuard(&shared.active_uploads);

    if expect_continue && !send_100_continue(stream) {
        return;
    }

    let upload_deadline = Instant::now() + UPLOAD_DEADLINE;

    // 6. Stream header bytes strictly from `reader` and sniff magic bytes BEFORE creating file
    let head_len = content_length.min(64);
    let mut head_buf = [0u8; 64];
    if let Err(kind) = read_exact_with_deadline(
        reader,
        &mut head_buf[..head_len],
        upload_deadline,
        &shared.running,
    ) {
        let status = match kind {
            "timeout" => "408 Request Timeout",
            "stopped" => "503 Service Unavailable",
            _ => "400 Bad Request",
        };
        refuse(stream, reader, status, cors, b"{\"error\":\"upload interrupted while reading header\"}");
        return;
    }

    let Some(detected_ext) = crate::media::detect_supported_media_ext(&head_buf[..head_len]) else {
        refuse(stream, reader, "415 Unsupported Media Type", cors, b"{\"error\":\"unsupported media format (magic bytes rejected)\"}");
        return;
    };

    // 7. Create 0700 non-symlink run dir and 0600 create_new upload file guarded by RAII TempFileGuard
    let run_dir = match ensure_private_run_dir(shared) {
        Ok(d) => d,
        Err(_) => {
            write_simple_response(
                stream,
                "500 Internal Server Error",
                "application/json; charset=utf-8",
                cors,
                b"{\"error\":\"failed to prepare private upload directory\"}",
            );
            return;
        }
    };

    let (display_filename, stem) = sanitize_upload_filename(x_filename, detected_ext);
    let seq = shared.next_upload_seq.fetch_add(1, Ordering::Relaxed);
    let file_path = run_dir.join(format!("u-{seq}-{stem}.{detected_ext}"));

    let mut file = match create_private_upload_file(&file_path) {
        Ok(f) => f,
        Err(_) => {
            write_simple_response(
                stream,
                "500 Internal Server Error",
                "application/json; charset=utf-8",
                cors,
                b"{\"error\":\"failed to create upload file\"}",
            );
            return;
        }
    };
    let mut temp_guard = TempFileGuard::new(file_path.clone());

    if file.write_all(&head_buf[..head_len]).is_err() {
        write_simple_response(
            stream,
            "500 Internal Server Error",
            "application/json; charset=utf-8",
            cors,
            b"{\"error\":\"failed to write upload header\"}",
        );
        return;
    }

    let mut remaining = content_length - head_len;
    let mut chunk = [0u8; 32 * 1024];
    while remaining > 0 {
        if !shared.running.load(Ordering::Acquire) {
            write_simple_response(
                stream,
                "503 Service Unavailable",
                "application/json; charset=utf-8",
                cors,
                b"{\"error\":\"server shutting down\"}",
            );
            return;
        }
        let time_left = upload_deadline.saturating_duration_since(Instant::now());
        if time_left.is_zero() {
            write_simple_response(
                stream,
                "408 Request Timeout",
                "application/json; charset=utf-8",
                cors,
                b"{\"error\":\"upload timed out\"}",
            );
            return;
        }
        let to_read = remaining.min(chunk.len());
        let slice_to = time_left.min(UPLOAD_READ_SLICE_TIMEOUT);
        let _ = reader.get_ref().set_read_timeout(Some(slice_to));
        match reader.read(&mut chunk[..to_read]) {
            Ok(0) => {
                // Client disconnected mid-upload; TempFileGuard removes partial file on drop.
                return;
            }
            Ok(n) => {
                if file.write_all(&chunk[..n]).is_err() {
                    write_simple_response(
                        stream,
                        "500 Internal Server Error",
                        "application/json; charset=utf-8",
                        cors,
                        b"{\"error\":\"disk write failed during upload\"}",
                    );
                    return;
                }
                remaining -= n;
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                continue;
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => {
                // Connection reset / I/O error; TempFileGuard deletes partial file on drop.
                return;
            }
        }
    }

    if file.flush().is_err() {
        write_simple_response(
            stream,
            "500 Internal Server Error",
            "application/json; charset=utf-8",
            cors,
            b"{\"error\":\"failed to flush uploaded file\"}",
        );
        return;
    }
    drop(file);

    if !shared.running.load(Ordering::Acquire) {
        return;
    }

    // Register ownership BEFORE defusing TempFileGuard
    if let Ok(mut owned) = shared.owned_uploads.lock() {
        owned.insert(file_path.clone());
    } else {
        return;
    }
    let _ = temp_guard.defuse();

    let mut json = String::with_capacity(256);
    json.push_str("{\"path\":");
    crate::push_json_str(&mut json, &file_path.to_string_lossy());
    json.push_str(",\"filename\":");
    crate::push_json_str(&mut json, &display_filename);
    json.push_str(",\"bytes\":");
    json.push_str(&content_length.to_string());
    json.push_str(",\"ext\":");
    crate::push_json_str(&mut json, detected_ext);
    json.push('}');

    write_simple_response(
        stream,
        "200 OK",
        "application/json; charset=utf-8",
        cors,
        json.as_bytes(),
    );
}

fn serve_static(stream: &mut TcpStream, ui_dir: &Path, path_only: &str) {
    let rel = if path_only == "/" || path_only.is_empty() {
        "index.html"
    } else {
        path_only.trim_start_matches('/')
    };
    let Ok(root_canon) = fs::canonicalize(ui_dir) else {
        write_simple_response(stream, "404 Not Found", "text/plain; charset=utf-8", "", b"");
        return;
    };
    let candidate = root_canon.join(rel);
    let Ok(full_canon) = fs::canonicalize(&candidate) else {
        write_simple_response(stream, "404 Not Found", "text/plain; charset=utf-8", "", b"");
        return;
    };
    if !full_canon.starts_with(&root_canon) || !full_canon.is_file() {
        write_simple_response(stream, "403 Forbidden", "text/plain; charset=utf-8", "", b"");
        return;
    }
    let Ok(bytes) = fs::read(&full_canon) else {
        write_simple_response(stream, "404 Not Found", "text/plain; charset=utf-8", "", b"");
        return;
    };
    let mime = match full_canon.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    };
    let hdr = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nCache-Control: no-cache\r\nContent-Security-Policy: {CSP_HEADER_VALUE}\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
        bytes.len()
    );
    let _ = stream.write_all(hdr.as_bytes());
    let _ = stream.write_all(&bytes);
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_valid_wav(payload_len: usize) -> Vec<u8> {
        let mut wav = Vec::with_capacity(44 + payload_len);
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + payload_len) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"fmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&16_000u32.to_le_bytes());
        wav.extend_from_slice(&32_000u32.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(payload_len as u32).to_le_bytes());
        wav.resize(44 + payload_len, 0u8);
        wav
    }

    #[test]
    fn a_refusal_arrives_even_when_the_body_comes_late() {
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start(PathBuf::from("."), 0, inbox).expect("start bridge");
        let port = bridge.port();
        for head in ["Host: 127.0.0.1:PORT\r\nOrigin: https://evil.example", "Host: evil.example"] {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let head = head.replace("PORT", &port.to_string());
            write!(s, "POST /rpc HTTP/1.1\r\n{head}\r\nContent-Length: 4096\r\n\r\n").unwrap();
            // The answer is out before the body is: closing right away would reset the connection.
            thread::sleep(Duration::from_millis(60));
            for _ in 0..4 {
                s.write_all(&[b'x'; 1024]).expect("the server still takes the body");
                thread::sleep(Duration::from_millis(5));
            }
            let mut answer = String::new();
            s.read_to_string(&mut answer).expect("the refusal can be read");
            assert!(answer.starts_with("HTTP/1.1 403 Forbidden"), "got: {answer}");
        }
        bridge.stop();
    }

    #[test]
    fn the_owner_of_a_connection_is_read_from_the_socket_table() {
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:B2FD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 7001 1 0 100 0 0 10 0\n\
   1: 0100007F:B2FD 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 7002 1 0 20 4 30 10 -1\n\
   2: 0100007F:9C40 0100007F:B2FD 01 00000000:00000000 00:00000000 00000000  1001        0 7003 1 0 20 4 30 10 -1\n\
   3: 0100007F:9C41 0100007F:B2FD 06 00000000:00000000 03:00000A28 00000000     0        0 0 3 0\n";
        let table6 = "   0: 0000000000000000FFFF00000100007F:9C42 0000000000000000FFFF00000100007F:B2FD 01 0:0 00:0 0  1002        0 7004\n";
        let at = |port: u16| SocketAddr::from(([127, 0, 0, 1], port));
        let app = at(0xB2FD);
        assert_eq!(socket_owner(table, at(0x9C40), app), Some(1001), "the client's end, not ours");
        assert_eq!(socket_owner(table, at(0x9C41), app), None, "closed by its owner, and not root's");
        assert_eq!(socket_owner(table6, at(0x9C42), app), Some(1002), "a browser may use an IPv6 socket");
        assert_eq!(socket_owner(table, at(0x9C43), app), None);
    }

    /// A page takes a new event stream whenever someone comes back to it; the old ones must not use up the places.
    #[test]
    fn closed_event_streams_free_their_places() {
        let bridge = HttpBridge::start(PathBuf::from("."), 0, Arc::new(Mutex::new(VecDeque::new()))).expect("start bridge");
        let port = bridge.port();
        let listen = || {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET /events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").unwrap();
            let mut head = [0u8; 12];
            s.read_exact(&mut head).unwrap();
            (s, String::from_utf8_lossy(&head).into_owned())
        };
        let kept = listen().0;
        for i in 0..MAX_SSE_CLIENTS * 2 {
            let (s, head) = listen();
            assert_eq!(head, "HTTP/1.1 200", "stream {i} after others were closed");
            drop(s);
            thread::sleep(Duration::from_millis(5));
        }
        assert!(is_still_open(&kept));
        let open: Vec<_> = (0..MAX_SSE_CLIENTS).map(|_| { thread::sleep(Duration::from_millis(5)); listen() }).collect();
        assert!(open.last().is_some_and(|(_, head)| head == "HTTP/1.1 503"), "streams in use still count");
        bridge.stop();
    }

    fn send_raw(port: u16, req: &[u8]) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
        s.write_all(req).expect("write req");
        let _ = s.flush();
        let mut resp = String::new();
        let _ = s.read_to_string(&mut resp);
        resp
    }

    fn extract_json_str_field(json: &str, key: &str) -> Option<String> {
        let needle = format!("\"{key}\":\"");
        let start = json.find(&needle)? + needle.len();
        let bytes = json.as_bytes();
        let mut out = String::new();
        let mut i = start;
        while i < bytes.len() {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                match bytes[i + 1] {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'n' => out.push('\n'),
                    other => out.push(other as char),
                }
                i += 2;
            } else if bytes[i] == b'"' {
                return Some(out);
            } else {
                let ch = json[i..].chars().next()?;
                out.push(ch);
                i += ch.len_utf8();
            }
        }
        None
    }

    fn unique_test_dir(tag: &str) -> PathBuf {
        let pid = std::process::id();
        let seq = RUN_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("lede_http_test_{tag}_{pid}_{seq}"))
    }

    #[test]
    fn http_bridge_enforces_host_duplicate_headers_transfer_encoding_and_security_headers() {
        let base = unique_test_dir("host");
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_uploads_dir(
            PathBuf::from("."),
            0,
            inbox,
            Duration::from_secs(2),
            base.clone(),
        )
        .expect("start");
        let port = bridge.port();

        // Missing Host -> 400
        let r_missing = send_raw(port, b"GET / HTTP/1.1\r\n\r\n");
        assert!(r_missing.starts_with("HTTP/1.1 400 Bad Request"), "got: {r_missing}");

        // Duplicate Host -> 400
        let req_dup_host = format!(
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nHost: 127.0.0.1:{port}\r\n\r\n"
        );
        let r_dup_host = send_raw(port, req_dup_host.as_bytes());
        assert!(r_dup_host.starts_with("HTTP/1.1 400 Bad Request"), "got: {r_dup_host}");

        // Evil Host -> 403
        for evil_host in [
            format!("evil.example:{port}"),
            format!("127.0.0.1.evil.com:{port}"),
            "127.0.0.1:9999".to_owned(),
            "localhost".to_owned(),
        ] {
            let req = format!("GET / HTTP/1.1\r\nHost: {evil_host}\r\n\r\n");
            let resp = send_raw(port, req.as_bytes());
            assert!(
                resp.starts_with("HTTP/1.1 403 Forbidden"),
                "evil host {evil_host} must return 403, got: {resp}"
            );
        }

        // Duplicate Origin -> 400
        let req_dup_orig = format!(
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nContent-Length: 2\r\n\r\n{{}}"
        );
        assert!(send_raw(port, req_dup_orig.as_bytes()).starts_with("HTTP/1.1 400 Bad Request"));

        // Duplicate Content-Length -> 400
        let req_dup_cl = format!(
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 2\r\nContent-Length: 2\r\n\r\n{{}}"
        );
        assert!(send_raw(port, req_dup_cl.as_bytes()).starts_with("HTTP/1.1 400 Bad Request"));

        // Transfer-Encoding rejected with 501
        let req_te = format!(
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n"
        );
        let r_te = send_raw(port, req_te.as_bytes());
        assert!(r_te.starts_with("HTTP/1.1 501 Not Implemented"), "got: {r_te}");

        // Case-insensitive localhost:<port> and [::1]:<port> allowed + security headers present
        let body = r#"{"jsonrpc":"2.0","method":"ui.ping"}"#;
        for ok_host in [format!("LOCALHOST:{port}"), format!("[::1]:{port}")] {
            let req = format!(
                "POST /rpc HTTP/1.1\r\nHost: {ok_host}\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            let resp = send_raw(port, req.as_bytes());
            assert!(resp.starts_with("HTTP/1.1 202 Accepted"), "host {ok_host} got: {resp}");
            assert!(resp.contains("Content-Security-Policy: default-src 'self'"));
            assert!(resp.contains("X-Content-Type-Options: nosniff"));
            assert!(resp.contains("X-Frame-Options: DENY"));
        }

        // OPTIONS allows X-Bloodhush-Upload and X-Filename
        let req_opt = format!(
            "OPTIONS /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\n\r\n"
        );
        let r_opt = send_raw(port, req_opt.as_bytes());
        assert!(r_opt.starts_with("HTTP/1.1 204 No Content"), "got: {r_opt}");
        assert!(r_opt.contains("X-Bloodhush-Upload"));
        assert!(r_opt.contains("X-Filename"));

        bridge.stop();
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn http_bridge_upload_rejects_null_origin_bad_sec_fetch_site_and_missing_upload_header() {
        let base = unique_test_dir("sec");
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_uploads_dir(
            PathBuf::from("."),
            0,
            inbox,
            Duration::from_secs(2),
            base.clone(),
        )
        .expect("start");
        let port = bridge.port();
        let wav = make_valid_wav(32);

        // Missing Origin -> 403
        let mut req = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Bloodhush-Upload: 1\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req.extend_from_slice(&wav);
        assert!(send_raw(port, &req).starts_with("HTTP/1.1 403 Forbidden"));

        // Origin: null -> 403
        let mut req_null = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: null\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_null.extend_from_slice(&wav);
        assert!(send_raw(port, &req_null).starts_with("HTTP/1.1 403 Forbidden"));

        // Sec-Fetch-Site: cross-site -> 403
        let mut req_cross = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: cross-site\r\nX-Bloodhush-Upload: 1\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_cross.extend_from_slice(&wav);
        assert!(send_raw(port, &req_cross).starts_with("HTTP/1.1 403 Forbidden"));

        // Missing X-Bloodhush-Upload: 1 -> 403
        let mut req_no_hdr = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_no_hdr.extend_from_slice(&wav);
        assert!(send_raw(port, &req_no_hdr).starts_with("HTTP/1.1 403 Forbidden"));

        // Sec-Fetch-Site: none + exact Origin + X-Bloodhush-Upload: 1 -> 200 OK
        let mut req_ok = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: none\r\nX-Bloodhush-Upload: 1\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_ok.extend_from_slice(&wav);
        let resp_ok = send_raw(port, &req_ok);
        assert!(resp_ok.starts_with("HTTP/1.1 200 OK"), "got: {resp_ok}");

        bridge.stop();
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn http_bridge_upload_enforces_413_415_429_persian_filename_and_0600_perms() {
        let base = unique_test_dir("limits");
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_uploads_dir(
            PathBuf::from("."),
            0,
            inbox,
            Duration::from_secs(2),
            base.clone(),
        )
        .expect("start");
        let port = bridge.port();

        // 1. Oversize (> 256 MiB) with Expect: 100-continue -> immediate 413 (no 100 Continue)
        let req_413 = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nExpect: 100-continue\r\nContent-Length: {}\r\n\r\n",
            MAX_UPLOAD_BYTES + 1
        );
        let r_413 = send_raw(port, req_413.as_bytes());
        assert!(r_413.starts_with("HTTP/1.1 413 Payload Too Large"), "got: {r_413}");
        assert!(!r_413.contains("100 Continue"));

        // 2. Non-media magic bytes -> 415 Unsupported Media Type
        let html = b"<!DOCTYPE html><html><script>alert(1)</script></html>";
        let mut req_415 = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nContent-Length: {}\r\n\r\n",
            html.len()
        )
        .into_bytes();
        req_415.extend_from_slice(html);
        let r_415 = send_raw(port, &req_415);
        assert!(r_415.starts_with("HTTP/1.1 415 Unsupported Media Type"), "got: {r_415}");

        // 3. Valid WAV + Expect: 100-continue + percent-decoded Persian X-Filename + 0600 perms
        let wav = make_valid_wav(128);
        let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
        let hdr = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nX-Filename: %D8%AA%D8%B3%D8%AA-audio.wav\r\nExpect: 100-continue\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        );
        s.write_all(hdr.as_bytes()).unwrap();
        s.flush().unwrap();
        let mut cont_buf = [0u8; 64];
        let n = s.read(&mut cont_buf).unwrap();
        let cont_str = core::str::from_utf8(&cont_buf[..n]).unwrap();
        assert!(cont_str.starts_with("HTTP/1.1 100 Continue"), "got: {cont_str}");

        s.write_all(&wav).unwrap();
        s.flush().unwrap();
        let mut resp = String::new();
        s.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200 OK"), "got: {resp}");
        let body_json = resp.split("\r\n\r\n").nth(1).unwrap_or("");
        assert_eq!(
            extract_json_str_field(body_json, "filename").as_deref(),
            Some("تست-audio.wav")
        );
        let saved_path = PathBuf::from(
            extract_json_str_field(body_json, "path").expect("path field in response"),
        );
        assert!(saved_path.exists());
        assert_eq!(fs::read(&saved_path).unwrap(), wav);
        #[cfg(unix)]
        {
            let file_mode = fs::metadata(&saved_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(file_mode, 0o600, "upload file mode must be 0600, got {file_mode:o}");
            let dir_mode = fs::metadata(saved_path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(dir_mode, 0o700, "run upload dir mode must be 0700, got {dir_mode:o}");
        }

        // 4. Max 2 concurrent uploads -> 3rd returns 429 Too Many Requests
        let partial_wav = make_valid_wav(256);
        let hold_upload = |p: u16| -> TcpStream {
            let mut st = TcpStream::connect(("127.0.0.1", p)).unwrap();
            let h = format!(
                "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nOrigin: http://127.0.0.1:{p}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nContent-Length: 4096\r\n\r\n"
            );
            st.write_all(h.as_bytes()).unwrap();
            st.write_all(&partial_wav[..64]).unwrap();
            st.flush().unwrap();
            st
        };
        let _u1 = hold_upload(port);
        let _u2 = hold_upload(port);
        for _ in 0..50 {
            if bridge.shared.active_uploads.load(Ordering::Acquire) == 2 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(bridge.shared.active_uploads.load(Ordering::Acquire), 2);

        let mut req_3 = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_3.extend_from_slice(&wav);
        let r_429 = send_raw(port, &req_3);
        assert!(r_429.starts_with("HTTP/1.1 429 Too Many Requests"), "got: {r_429}");

        drop(_u1);
        drop(_u2);
        bridge.stop();
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn http_bridge_upload_partial_disconnect_leaves_zero_temp_files() {
        let base = unique_test_dir("disconnect");
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_uploads_dir(
            PathBuf::from("."),
            0,
            inbox,
            Duration::from_secs(2),
            base.clone(),
        )
        .expect("start");
        let port = bridge.port();
        let wav = make_valid_wav(256);

        {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let h = format!(
                "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nX-Filename: cut-short.wav\r\nContent-Length: 8192\r\n\r\n"
            );
            s.write_all(h.as_bytes()).unwrap();
            s.write_all(&wav[..64]).unwrap();
            s.flush().unwrap();
            // Drop socket abruptly mid-upload
        }

        // Wait for upload handler to observe EOF and release slot
        for _ in 0..100 {
            if bridge.shared.active_uploads.load(Ordering::Acquire) == 0 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(bridge.shared.active_uploads.load(Ordering::Acquire), 0);

        let run_dir = bridge.run_uploads_dir();
        if run_dir.exists() {
            let count = fs::read_dir(run_dir).unwrap().count();
            assert_eq!(count, 0, "partial disconnect must leave 0 temp files");
        }

        bridge.stop();
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn http_bridge_stop_mid_upload_drains_cleanly_and_cleanup_upload_only_deletes_owned() {
        let base = unique_test_dir("stop_cleanup");
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_uploads_dir(
            PathBuf::from("."),
            0,
            inbox,
            Duration::from_secs(2),
            base.clone(),
        )
        .expect("start");
        let port = bridge.port();
        let wav = make_valid_wav(64);

        // 1. Complete one valid upload
        let mut req_ok = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nX-Filename: owned.wav\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_ok.extend_from_slice(&wav);
        let resp_ok = send_raw(port, &req_ok);
        assert!(resp_ok.starts_with("HTTP/1.1 200 OK"), "got: {resp_ok}");
        let body_json = resp_ok.split("\r\n\r\n").nth(1).unwrap_or("");
        let owned_path_str = extract_json_str_field(body_json, "path").expect("owned path");
        let owned_path = PathBuf::from(&owned_path_str);
        assert!(owned_path.exists());

        // 2. Foreign file outside owned_uploads must NOT be deleted by cleanup_upload
        let foreign_path = base.join("foreign_do_not_delete.txt");
        fs::write(&foreign_path, b"keep me").unwrap();
        assert!(!bridge.cleanup_upload(&foreign_path.to_string_lossy()));
        assert!(foreign_path.exists(), "foreign file must remain untouched");

        // 3. Owned upload IS deleted once, and second call returns false
        assert!(bridge.cleanup_upload(&owned_path_str));
        assert!(!owned_path.exists(), "owned upload must be deleted");
        assert!(!bridge.cleanup_upload(&owned_path_str));

        // 4. Hold an active upload open mid-stream and call stop(): must drain cleanly & fast
        let mut slow = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let h = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nX-Filename: in-flight.wav\r\nContent-Length: 16384\r\n\r\n"
        );
        slow.write_all(h.as_bytes()).unwrap();
        slow.write_all(&wav[..64]).unwrap();
        slow.flush().unwrap();

        for _ in 0..50 {
            if bridge.shared.active_uploads.load(Ordering::Acquire) == 1 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(bridge.shared.active_uploads.load(Ordering::Acquire), 1);

        let t0 = Instant::now();
        bridge.stop();
        let elapsed = t0.elapsed();
        assert!(
            elapsed < Duration::from_millis(500),
            "stop() mid-upload took too long: {elapsed:?}"
        );
        assert_eq!(bridge.shared.active_uploads.load(Ordering::Acquire), 0);
        assert!(
            !bridge.run_uploads_dir().exists(),
            "run uploads directory must be cleaned up on stop()"
        );
        assert!(foreign_path.exists(), "foreign file must survive bridge.stop()");

        drop(slow);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn http_bridge_rpc_oversize_413_and_upload_filename_traversal_sanitization() {
        let base = unique_test_dir("sanit");
        let inbox = Arc::new(Mutex::new(VecDeque::new()));
        let bridge = HttpBridge::start_with_uploads_dir(
            PathBuf::from("."),
            0,
            inbox,
            Duration::from_secs(2),
            base.clone(),
        )
        .expect("start");
        let port = bridge.port();

        // Oversize POST /rpc -> 413 Payload Too Large
        let req_rpc_413 = format!(
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: {}\r\n\r\n",
            MAX_RPC_BODY_BYTES + 1
        );
        let r_rpc_413 = send_raw(port, req_rpc_413.as_bytes());
        assert!(
            r_rpc_413.starts_with("HTTP/1.1 413 Payload Too Large"),
            "got: {r_rpc_413}"
        );

        // Percent-encoded path traversal in X-Filename must stay strictly inside run_uploads_dir
        let wav = make_valid_wav(32);
        let mut req_trav = format!(
            "POST /api/upload-audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nSec-Fetch-Site: same-origin\r\nX-Bloodhush-Upload: 1\r\nX-Filename: %2e%2e%2f%2e%2e%2fetc%2fpasswd.wav\r\nContent-Length: {}\r\n\r\n",
            wav.len()
        )
        .into_bytes();
        req_trav.extend_from_slice(&wav);
        let resp_trav = send_raw(port, &req_trav);
        assert!(resp_trav.starts_with("HTTP/1.1 200 OK"), "got: {resp_trav}");
        let body_json = resp_trav.split("\r\n\r\n").nth(1).unwrap_or("");
        let saved = PathBuf::from(extract_json_str_field(body_json, "path").expect("path"));
        assert!(saved.starts_with(bridge.run_uploads_dir()));
        assert_eq!(
            extract_json_str_field(body_json, "filename").as_deref(),
            Some("passwd.wav")
        );

        bridge.stop();
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn verify_private_dir_rejects_symlink_and_enforces_0700_mode() {
        let base = unique_test_dir("private_dir");
        fs::create_dir_all(&base).expect("create base");

        let loose_dir = base.join("loose");
        fs::create_dir(&loose_dir).expect("create loose dir");
        #[cfg(unix)]
        fs::set_permissions(&loose_dir, fs::Permissions::from_mode(0o755))
            .expect("set loose mode 0755");

        verify_private_dir(&loose_dir).expect("verify_private_dir must tighten 0755 to 0700");
        #[cfg(unix)]
        {
            let mode = fs::symlink_metadata(&loose_dir)
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o700, "directory mode must be enforced to 0700, got {mode:o}");
        }

        let reg_file = base.join("not_a_dir");
        fs::write(&reg_file, b"nope").expect("write regular file");
        assert!(
            verify_private_dir(&reg_file).is_err(),
            "regular file must be rejected by verify_private_dir"
        );

        #[cfg(unix)]
        {
            let symlink_dir = base.join("symlink_dir");
            std::os::unix::fs::symlink(&loose_dir, &symlink_dir).expect("create symlink");
            assert!(
                verify_private_dir(&symlink_dir).is_err(),
                "symlink must be rejected by verify_private_dir"
            );
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_codesign_login_item_and_active_app_json_include_secure_input() {
        use core::ffi::c_char;
        use std::ffi::CString;

        let cs = crate::shim::lede_shim_codesign_status();
        assert_eq!(
            cs,
            crate::LEDE_CODESIGN_ADHOC,
            "ad-hoc cargo test binary must report LEDE_CODESIGN_ADHOC (not DEVELOPER_ID), got {cs}"
        );

        let login_st = unsafe { crate::shim::lede_shim_login_item_status(core::ptr::null_mut()) };
        assert!(
            matches!(
                login_st,
                crate::LEDE_LOGIN_NOT_REGISTERED
                    | crate::LEDE_LOGIN_ENABLED
                    | crate::LEDE_LOGIN_REQUIRES_APPROVAL
            ),
            "unexpected login item status: {login_st}"
        );

        let app = CString::new("app.bloodhush.desktop").unwrap();
        let ui = CString::new(".").unwrap();
        let ctx = unsafe { crate::shim::lede_shim_init(app.as_ptr(), ui.as_ptr()) };
        assert!(!ctx.is_null());

        let mut buf = [0 as c_char; 2048];
        let n = unsafe { crate::shim::lede_shim_active_app_json(ctx, 1, buf.as_mut_ptr(), buf.len()) };
        assert!(n > 0, "active_app_json failed: {n}");
        let json = unsafe { core::ffi::CStr::from_ptr(buf.as_ptr()) }
            .to_str()
            .unwrap();
        assert!(json.contains("\"secure_input\":"), "missing secure_input in {json}");
        assert!(json.contains("\"window_title\":"), "missing window_title in {json}");

        crate::platform::set_app_nap_active(true);
        crate::platform::set_app_nap_active(false);
        crate::platform::wake_main_loop();

        unsafe { crate::shim::lede_shim_shutdown(ctx) };
    }
}
