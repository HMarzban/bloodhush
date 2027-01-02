//! Audited rustls/OS HTTPS model downloader with streaming SHA-256 verification and pollable progress.
//!
//! Security guarantees:
//! - Allows ONLY `https://<host>...` or exact localhost test URLs (`http://127.0.0.1:...` / `http://127.0.0.1/...`).
//! - Blocks host confusion like `http://127.0.0.1.evil.com/...`.
//! - Uses bounded `ureq::Agent` connect/read timeouts and explicit redirect loop forbidding `https:// -> http://` downgrade.
//! - Stages temp files uniquely via `OsString` (`<dest_path>.part.<job_id>`) and replaces destination safely on Windows.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::{
    LEDE_ERR_CORRUPT, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_ERR_NETWORK, LEDE_ERR_NO_SPACE, LEDE_OK,
};

pub const LEDE_DL_PENDING: u32 = 0;
pub const LEDE_DL_RUNNING: u32 = 1;
pub const LEDE_DL_VERIFYING: u32 = 2;
pub const LEDE_DL_DONE: u32 = 3;
pub const LEDE_DL_FAILED: u32 = 4;
pub const LEDE_DL_CANCELLED: u32 = 5;

const MAX_REDIRECTS: usize = 5;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct LedeDownloadStatus {
    pub state: u32,
    pub error_code: i32,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
}

fn is_valid_nonzero_port(port_tok: &str) -> bool {
    !port_tok.is_empty()
        && port_tok.bytes().all(|b| b.is_ascii_digit())
        && matches!(port_tok.parse::<u16>(), Ok(1..=65535))
}

/// Strictly validates download URLs: `https://<host>...` (no userinfo `@`, backslash `\`,
/// control/whitespace bytes `<= 0x20 || == 0x7F`, or port `0`) or exact localhost test URLs
/// (`http://127.0.0.1/<path>` or `http://127.0.0.1:<1..=65535>/...`).
/// Blocks RFC 3986 userinfo bypasses like `http://127.0.0.1:80@evil.com/model.gz`.
pub fn is_allowed_download_url(url: &str) -> bool {
    if url.is_empty() || url.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return false;
    }
    if let Some(rest) = url.strip_prefix("https://") {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        if authority.is_empty()
            || authority.contains('@')
            || authority.contains('\\')
            || authority.chars().any(char::is_whitespace)
        {
            return false;
        }
        if let Some(after_bracket) = authority.strip_prefix('[') {
            let Some((_, tail)) = after_bracket.split_once(']') else {
                return false;
            };
            if !tail.is_empty() {
                let Some(port_tok) = tail.strip_prefix(':') else {
                    return false;
                };
                return is_valid_nonzero_port(port_tok);
            }
            return true;
        }
        if let Some((host, port_tok)) = authority.split_once(':') {
            return !host.is_empty() && is_valid_nonzero_port(port_tok);
        }
        return true;
    }
    if let Some(rest) = url.strip_prefix("http://127.0.0.1") {
        let authority_tail = rest.split(['/', '?', '#']).next().unwrap_or("");
        if authority_tail.contains('@')
            || authority_tail.contains('\\')
            || authority_tail.chars().any(char::is_whitespace)
        {
            return false;
        }
        if rest.starts_with('/') {
            return true;
        }
        if let Some(after_colon) = rest.strip_prefix(':') {
            let port_tok = after_colon.split(['/', '?', '#']).next().unwrap_or("");
            if is_valid_nonzero_port(port_tok) {
                let after_port = &after_colon[port_tok.len()..];
                return after_port.is_empty()
                    || after_port.starts_with('/')
                    || after_port.starts_with('?')
                    || after_port.starts_with('#');
            }
        }
    }
    false
}

/// Resolves a redirect `Location` against `current_url`, enforcing no `https:// -> http://`
/// downgrade and rejecting protocol-relative (`//evil.com`) or userinfo/backslash locations.
pub fn resolve_safe_redirect(
    current_url: &str,
    location: &str,
    require_https: bool,
) -> Option<String> {
    let loc = location.trim();
    if loc.is_empty() || loc.starts_with("//") || loc.contains('\\') {
        return None;
    }
    let next = if loc.starts_with("https://") || loc.starts_with("http://") {
        loc.to_owned()
    } else if loc.starts_with('/') {
        let scheme_end = current_url.find("://")? + 3;
        let path_start = current_url[scheme_end..]
            .find('/')
            .map(|p| scheme_end + p)
            .unwrap_or(current_url.len());
        format!("{}{}", &current_url[..path_start], loc)
    } else {
        return None;
    };

    if require_https && !next.starts_with("https://") {
        return None;
    }
    if !is_allowed_download_url(&next) {
        return None;
    }
    Some(next)
}

struct DownloadJob {
    state: AtomicU32,
    error_code: AtomicI32,
    bytes_downloaded: AtomicU64,
    total_bytes: AtomicU64,
    cancelled: AtomicBool,
    /// Every server that was asked, in order
    servers: Mutex<Vec<String>>,
}

impl DownloadJob {
    fn new() -> Self {
        Self {
            state: AtomicU32::new(LEDE_DL_PENDING),
            error_code: AtomicI32::new(LEDE_OK),
            bytes_downloaded: AtomicU64::new(0),
            total_bytes: AtomicU64::new(0),
            cancelled: AtomicBool::new(false),
            servers: Mutex::new(Vec::new()),
        }
    }

    fn snapshot(&self) -> LedeDownloadStatus {
        LedeDownloadStatus {
            state: self.state.load(Ordering::Acquire),
            error_code: self.error_code.load(Ordering::Acquire),
            bytes_downloaded: self.bytes_downloaded.load(Ordering::Acquire),
            total_bytes: self.total_bytes.load(Ordering::Acquire),
        }
    }
}

pub struct DownloadManager {
    next_id: AtomicU64,
    jobs: Mutex<HashMap<u64, Arc<DownloadJob>>>,
}

impl DownloadManager {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            jobs: Mutex::new(HashMap::new()),
        }
    }

    pub fn start(
        &self,
        url: String,
        dest_path: PathBuf,
        expected_sha256: Option<String>,
    ) -> Result<u64, i32> {
        if !is_allowed_download_url(&url) {
            return Err(LEDE_ERR_INVALID_ARG);
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let job = Arc::new(DownloadJob::new());
        if let Ok(mut guard) = self.jobs.lock() {
            guard.insert(id, job.clone());
        }
        thread::spawn(move || {
            run_download_job(id, &job, &url, &dest_path, expected_sha256.as_deref());
        });
        Ok(id)
    }

    pub fn poll(&self, id: u64) -> Option<LedeDownloadStatus> {
        self.jobs
            .lock()
            .ok()
            .and_then(|g| g.get(&id).map(|j| j.snapshot()))
    }

    /// Every server that was asked for this file, also those it was passed on to, separated by commas.
    pub fn servers(&self, id: u64) -> Option<String> {
        let job = self.jobs.lock().ok()?.get(&id)?.clone();
        let asked = job.servers.lock().ok()?;
        Some(asked.join(","))
    }

    pub fn cancel(&self, id: u64) -> bool {
        if let Ok(g) = self.jobs.lock()
            && let Some(job) = g.get(&id)
        {
            job.cancelled.store(true, Ordering::Release);
            return true;
        }
        false
    }

    pub fn cancel_all(&self) {
        if let Ok(g) = self.jobs.lock() {
            for job in g.values() {
                job.cancelled.store(true, Ordering::Release);
            }
        }
    }
}

/// The server in a web address that was accepted for a download: without the port, in small letters.
fn server_of(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let name = if host.starts_with('[') { host.split_inclusive(']').next() } else { host.split(':').next() };
    name.unwrap_or("").to_ascii_lowercase()
}

/// `ask` is told of each server before it is asked.
fn fetch_with_safe_redirects(initial_url: &str, mut ask: impl FnMut(String)) -> Result<ureq::Response, i32> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(60))
        .redirects(0)
        .build();

    let require_https = initial_url.starts_with("https://");
    let mut current = initial_url.to_owned();

    for _hop in 0..=MAX_REDIRECTS {
        ask(server_of(&current));
        let resp = match agent.get(&current).call() {
            Ok(r) => r,
            Err(ureq::Error::Status(code, r)) if matches!(code, 301 | 302 | 303 | 307 | 308) => r,
            Err(ureq::Error::Transport(_)) => return Err(LEDE_ERR_NETWORK),
            Err(_) => return Err(LEDE_ERR_IO),
        };
        let status = resp.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let Some(loc) = resp.header("Location") else {
                return Err(LEDE_ERR_IO);
            };
            let Some(next) = resolve_safe_redirect(&current, loc, require_https) else {
                return Err(LEDE_ERR_INVALID_ARG);
            };
            current = next;
            continue;
        }
        if (200..300).contains(&status) {
            return Ok(resp);
        }
        return Err(LEDE_ERR_IO);
    }
    Err(LEDE_ERR_IO)
}

/// Tells a full disk from every other failure to write, so that the app can say what to do.
fn write_error_code(e: &std::io::Error) -> i32 {
    match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => LEDE_ERR_NO_SPACE,
        _ => LEDE_ERR_IO,
    }
}

fn unique_part_path(dest_path: &Path, job_id: u64) -> PathBuf {
    let mut os = OsString::from(dest_path.as_os_str());
    os.push(format!(".part.{job_id}"));
    PathBuf::from(os)
}

fn replace_file_atomic(src: &Path, dst: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "windows")]
    {
        if dst.exists() {
            let _ = fs::remove_file(dst);
        }
    }
    fs::rename(src, dst)
}

fn run_download_job(
    job_id: u64,
    job: &DownloadJob,
    url: &str,
    dest_path: &Path,
    expected_sha256: Option<&str>,
) {
    job.state.store(LEDE_DL_RUNNING, Ordering::Release);

    if let Some(parent) = dest_path.parent()
        && let Err(e) = fs::create_dir_all(parent)
    {
        job.error_code.store(write_error_code(&e), Ordering::Release);
        job.state.store(LEDE_DL_FAILED, Ordering::Release);
        return;
    }

    let part_path = unique_part_path(dest_path, job_id);
    let note = |server: String| {
        if let Ok(mut asked) = job.servers.lock()
            && !asked.contains(&server)
        {
            asked.push(server);
        }
    };
    let resp = match fetch_with_safe_redirects(url, note) {
        Ok(r) => r,
        Err(code) => {
            job.error_code.store(code, Ordering::Release);
            job.state.store(LEDE_DL_FAILED, Ordering::Release);
            return;
        }
    };

    if let Some(cl) = resp.header("Content-Length").and_then(|s| s.parse::<u64>().ok()) {
        job.total_bytes.store(cl, Ordering::Release);
    }

    let mut file = match File::create(&part_path) {
        Ok(f) => f,
        Err(e) => {
            job.error_code.store(write_error_code(&e), Ordering::Release);
            job.state.store(LEDE_DL_FAILED, Ordering::Release);
            return;
        }
    };

    let mut reader = resp.into_reader();
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total_written = 0u64;

    loop {
        if job.cancelled.load(Ordering::Acquire) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            job.state.store(LEDE_DL_CANCELLED, Ordering::Release);
            return;
        }
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if let Err(e) = file.write_all(&buf[..n]) {
                    drop(file);
                    let _ = fs::remove_file(&part_path);
                    job.error_code.store(write_error_code(&e), Ordering::Release);
                    job.state.store(LEDE_DL_FAILED, Ordering::Release);
                    return;
                }
                hasher.update(&buf[..n]);
                total_written += n as u64;
                job.bytes_downloaded.store(total_written, Ordering::Release);
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => {
                drop(file);
                let _ = fs::remove_file(&part_path);
                job.error_code.store(LEDE_ERR_NETWORK, Ordering::Release);
                job.state.store(LEDE_DL_FAILED, Ordering::Release);
                return;
            }
        }
    }

    if let Err(e) = file.flush() {
        drop(file);
        let _ = fs::remove_file(&part_path);
        job.error_code.store(write_error_code(&e), Ordering::Release);
        job.state.store(LEDE_DL_FAILED, Ordering::Release);
        return;
    }
    drop(file);

    job.state.store(LEDE_DL_VERIFYING, Ordering::Release);
    let actual_hex = bytes_to_hex(&hasher.finalize());
    if let Some(expected) = expected_sha256 {
        let want = expected.trim();
        if !want.is_empty() && !actual_hex.eq_ignore_ascii_case(want) {
            let _ = fs::remove_file(&part_path);
            job.error_code.store(LEDE_ERR_CORRUPT, Ordering::Release);
            job.state.store(LEDE_DL_FAILED, Ordering::Release);
            return;
        }
    }

    if let Err(e) = replace_file_atomic(&part_path, dest_path) {
        let _ = fs::remove_file(&part_path);
        job.error_code.store(write_error_code(&e), Ordering::Release);
        job.state.store(LEDE_DL_FAILED, Ordering::Release);
        return;
    }

    job.error_code.store(LEDE_OK, Ordering::Release);
    job.state.store(LEDE_DL_DONE, Ordering::Release);
}

pub fn sha256_file_hex(path: &Path) -> Result<String, i32> {
    let mut f = File::open(path).map_err(|_| LEDE_ERR_IO)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|_| LEDE_ERR_IO)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(bytes_to_hex(&hasher.finalize()))
}

pub fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0x0f) as usize] as char);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_url_rejects_port_zero_and_control_bytes() {
        assert!(is_allowed_download_url(
            "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/en-ru-uk.tzf.gz"
        ));
        assert!(is_allowed_download_url("https://huggingface.co:443/model.gz"));
        assert!(is_allowed_download_url("http://127.0.0.1:8080/model.gz"));
        assert!(is_allowed_download_url("http://127.0.0.1/model.gz"));

        // Port 0 rejected on both localhost HTTP and HTTPS
        assert!(!is_allowed_download_url("http://127.0.0.1:0/model.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:0000/model.gz"));
        assert!(!is_allowed_download_url("https://huggingface.co:0/model.gz"));
        assert!(!is_allowed_download_url("https://[::1]:0/model.gz"));
        assert!(!is_allowed_download_url("https://huggingface.co:/model.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:65536/model.gz"));

        // Control bytes (<= 0x20 and 0x7F) rejected anywhere in URL
        assert!(!is_allowed_download_url("https://huggingface.co/model .gz"));
        assert!(!is_allowed_download_url("https://huggingface.co/model\r\n.gz"));
        assert!(!is_allowed_download_url("https://huggingface.co/model\t.gz"));
        assert!(!is_allowed_download_url("https://huggingface.co/model\x00.gz"));
        assert!(!is_allowed_download_url("https://huggingface.co/model\x1f.gz"));
        assert!(!is_allowed_download_url("https://huggingface.co/model\x7f.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:8080/model\n.gz"));
        assert!(!is_allowed_download_url("http://127.0.0.1:8080/model\x7f.gz"));

        // Redirect hardening preserves port-0 and control-byte rejection
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "https://huggingface.co:0/b", true),
            None
        );
        assert_eq!(
            resolve_safe_redirect("https://huggingface.co/a", "/cdn/file\x7f.gz", true),
            None
        );
    }

    #[test]
    fn a_failed_download_says_why() {
        assert_eq!(write_error_code(&ErrorKind::StorageFull.into()), LEDE_ERR_NO_SPACE);
        assert_eq!(write_error_code(&ErrorKind::PermissionDenied.into()), LEDE_ERR_IO);

        // Nobody listens on a port that was just given back.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut asked = Vec::new();
        let got = fetch_with_safe_redirects(&format!("http://127.0.0.1:{port}/a.gz"), |s| asked.push(s));
        assert_eq!(got.err(), Some(LEDE_ERR_NETWORK));
        // Asked, although it did not answer
        assert_eq!(asked, ["127.0.0.1"]);
    }

    #[test]
    fn every_server_that_was_asked_is_named() {
        use std::net::TcpListener;
        assert_eq!(server_of("https://HuggingFace.co/a/b.gz?x=1"), "huggingface.co");
        assert_eq!(server_of("https://cdn.example.org:443/a"), "cdn.example.org");
        assert_eq!(server_of("https://[::1]:8080/a"), "[::1]");

        // One server passes it on to another, which fails: it does not speak TLS
        let answer = |reply: String| {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = l.local_addr().unwrap().port();
            thread::spawn(move || {
                let (mut s, _) = l.accept().unwrap();
                let _ = s.read(&mut [0u8; 2048]);
                let _ = s.write_all(reply.as_bytes());
            });
            port
        };
        let second = answer("HTTP/1.1 500 No\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into());
        let first = answer(format!("HTTP/1.1 302 Found\r\nLocation: https://localhost:{second}/b\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
        let m = DownloadManager::new();
        let id = m.start(format!("http://127.0.0.1:{first}/a"), std::env::temp_dir().join("bloodhush-servers-test"), None).unwrap();
        while m.poll(id).unwrap().state != LEDE_DL_FAILED {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(m.servers(id).as_deref(), Some("127.0.0.1,localhost"));
        assert_eq!(m.servers(id + 1), None);
    }
}
