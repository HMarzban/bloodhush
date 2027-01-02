//! Localhost-only OpenAI / Ollama `/chat/completions` rewrite client.
//!
//! Security boundary:
//! - Strictly allows ONLY `http://` ASCII loopback endpoints (`127.0.0.1`, `localhost`, `[::1]`)
//!   matching `tests/contracts/loopback_url_vectors.txt` and `core_protocol.is_loopback_http_url`.
//! - Enforces a custom `ureq::AgentBuilder::resolver` verifying every resolved `SocketAddr` has
//!   `addr.ip().is_loopback()` (anti-DNS-rebinding) and disables environment proxies.
//! - Disables HTTP redirects (`redirects(0)`), enforces a 4s timeout for synchronous `rewrite_text`
//!   (`rewrite.test`) and 8s timeout for async `RewriteWorker`, and caps response bodies at 64 KiB.

use std::io::{self, Read};
use std::net::{SocketAddr, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use crate::{
    LEDE_ERR_CORRUPT, LEDE_ERR_INTERNAL, LEDE_ERR_INVALID_ARG, LEDE_ERR_IO, LEDE_ERR_NETWORK, push_json_str,
};

const SYNC_REWRITE_TIMEOUT_SECS: u64 = 4;
const ASYNC_REWRITE_TIMEOUT_SECS: u64 = 8;
const MAX_RESPONSE_BYTES: usize = 64 * 1024;
const MAX_JSON_DEPTH: usize = 64;
const MAX_IN_FLIGHT_THREADS: usize = 4;

/// Validates that `endpoint` strictly follows the `http://`-only ASCII loopback grammar
/// (`127.0.0.1`, `localhost`, or `[::1]`), rejecting `https://`, non-ASCII bytes,
/// control/whitespace chars (`<= 0x20` or `>= 0x7F`), userinfo (`@`), backslashes (`\`),
/// query/fragment (`?`/`#`), port `0`, leading-zero ports, out-of-range ports, trailing dots,
/// and all remote hosts. Returns the normalized POST URL ending in `/chat/completions`
/// without duplicating `/chat/completions`.
pub fn build_local_completions_url(endpoint: &str) -> Result<String, i32> {
    if endpoint.len() < 8 || endpoint.len() > 2048 {
        return Err(LEDE_ERR_INVALID_ARG);
    }
    let Some(rest) = endpoint.strip_prefix("http://") else {
        return Err(LEDE_ERR_INVALID_ARG);
    };
    if endpoint.bytes().any(|b| {
        b <= 0x20 || b >= 0x7f || b == b'\\' || b == b'?' || b == b'#' || b == b'@'
    }) {
        return Err(LEDE_ERR_INVALID_ARG);
    }

    let (authority, path_raw) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.is_empty() {
        return Err(LEDE_ERR_INVALID_ARG);
    }

    if let Some(after_ipv6) = authority.strip_prefix("[::1]") {
        if !after_ipv6.is_empty() {
            let Some(port_s) = after_ipv6.strip_prefix(':') else {
                return Err(LEDE_ERR_INVALID_ARG);
            };
            validate_port(port_s)?;
        }
    } else {
        let (host, port_opt) = match authority.split_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        };
        if !(host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost")) {
            return Err(LEDE_ERR_INVALID_ARG);
        }
        if let Some(port_s) = port_opt {
            validate_port(port_s)?;
        }
    }

    let trimmed_path = path_raw.trim_end_matches('/');
    let mut url = String::with_capacity("http://".len() + authority.len() + trimmed_path.len() + 20);
    url.push_str("http://");
    url.push_str(authority);
    url.push_str(trimmed_path);
    if !trimmed_path.ends_with("/chat/completions") {
        url.push_str("/chat/completions");
    }
    Ok(url)
}

fn validate_port(port_s: &str) -> Result<u16, i32> {
    if port_s.is_empty() || port_s.len() > 5 {
        return Err(LEDE_ERR_INVALID_ARG);
    }
    if port_s.as_bytes()[0] == b'0' || !port_s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(LEDE_ERR_INVALID_ARG);
    }
    let port = port_s.parse::<u16>().map_err(|_| LEDE_ERR_INVALID_ARG)?;
    if port == 0 {
        return Err(LEDE_ERR_INVALID_ARG);
    }
    Ok(port)
}

/// Anti-DNS-rebinding resolver verifying every resolved socket address is strictly loopback.
fn resolve_loopback_only(netloc: &str) -> io::Result<Vec<SocketAddr>> {
    let addrs: Vec<SocketAddr> = netloc.to_socket_addrs()?.collect();
    if addrs.is_empty() || !addrs.iter().all(|addr| addr.ip().is_loopback()) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "non-loopback address rejected",
        ));
    }
    Ok(addrs)
}

fn build_loopback_agent(timeout_secs: u64) -> ureq::Agent {
    let dur = Duration::from_secs(timeout_secs);
    ureq::AgentBuilder::new()
        .try_proxy_from_env(false)
        .timeout_connect(dur)
        .timeout_read(dur)
        .timeout_write(dur)
        .timeout(dur)
        .redirects(0)
        .resolver(resolve_loopback_only)
        .build()
}

fn build_request_body(model: &str, system_prompt: &str, text: &str) -> String {
    let mut body = String::with_capacity(model.len() + system_prompt.len() + text.len() + 128);
    body.push_str("{\"model\":");
    push_json_str(&mut body, model);
    body.push_str(",\"stream\":false,\"temperature\":0.2,\"messages\":[");
    if !system_prompt.is_empty() {
        body.push_str("{\"role\":\"system\",\"content\":");
        push_json_str(&mut body, system_prompt);
        body.push_str("},");
    }
    body.push_str("{\"role\":\"user\",\"content\":");
    push_json_str(&mut body, text);
    body.push_str("}]}");
    body
}

fn execute_rewrite(
    url: &str,
    req_body: &str,
    timeout_secs: u64,
    cancelled: Option<&AtomicBool>,
) -> Result<String, i32> {
    if cancelled.is_some_and(|c| c.load(Ordering::Acquire)) {
        return Err(LEDE_ERR_IO);
    }

    let agent = build_loopback_agent(timeout_secs);
    let resp = match agent
        .post(url)
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .send_string(req_body)
    {
        Ok(r) => r,
        // Nobody listens there: the text went nowhere. After any other error the program may have it
        Err(ureq::Error::Transport(t)) if matches!(t.kind(), ureq::ErrorKind::ConnectionFailed | ureq::ErrorKind::Dns) => return Err(LEDE_ERR_NETWORK),
        Err(_) => return Err(LEDE_ERR_IO),
    };

    if cancelled.is_some_and(|c| c.load(Ordering::Acquire)) {
        return Err(LEDE_ERR_IO);
    }

    let status = resp.status();
    if !(200..300).contains(&status) {
        return Err(LEDE_ERR_IO);
    }

    let mut raw = Vec::new();
    let mut reader = resp.into_reader().take((MAX_RESPONSE_BYTES as u64) + 1);
    let mut chunk = [0u8; 4096];
    loop {
        if cancelled.is_some_and(|c| c.load(Ordering::Acquire)) {
            return Err(LEDE_ERR_IO);
        }
        match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&chunk[..n]);
                if raw.len() > MAX_RESPONSE_BYTES {
                    return Err(LEDE_ERR_IO);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(LEDE_ERR_IO),
        }
    }

    let json_text = String::from_utf8(raw).map_err(|_| LEDE_ERR_CORRUPT)?;
    let content = extract_first_choice_content(&json_text).ok_or(LEDE_ERR_CORRUPT)?;
    if content.is_empty() {
        return Err(LEDE_ERR_CORRUPT);
    }
    Ok(content)
}

enum RewriteJobState {
    Pending,
    Ready(String),
    Failed(i32),
}

struct RewriteSlot {
    id: u64,
    cancelled: Arc<AtomicBool>,
    state: RewriteJobState,
}

struct ThreadSlotGuard(Arc<AtomicUsize>);

impl Drop for ThreadSlotGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Non-blocking single-slot asynchronous rewrite worker.
///
/// - `start` validates inputs synchronously, cancels any previous job, spawns a bounded worker
///   thread, and calls `platform::wake_main_loop()` upon completion.
/// - `poll` returns `Ok(None)` while pending, `Ok(Some(text))` while keeping `text` cached in the
///   slot so `LEDE_ERR_BUF_TOO_SMALL` retries in `lede_shim_rewrite_poll` succeed without issuing
///   a second HTTP POST, or `Err(code)` on failure/cancellation/stale job ID.
/// - `cancel_all` flips the active job's `AtomicBool` and clears the slot immediately.
pub struct RewriteWorker {
    next_id: AtomicU64,
    active_threads: Arc<AtomicUsize>,
    slot: Arc<Mutex<Option<RewriteSlot>>>,
}

impl Default for RewriteWorker {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for RewriteWorker {
    fn drop(&mut self) {
        self.cancel_all();
    }
}

impl RewriteWorker {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(1),
            active_threads: Arc::new(AtomicUsize::new(0)),
            slot: Arc::new(Mutex::new(None)),
        }
    }

    pub fn start(
        &self,
        endpoint: &str,
        model: &str,
        system_prompt: &str,
        text: &str,
    ) -> Result<u64, i32> {
        let model_trimmed = model.trim();
        if model_trimmed.is_empty() {
            return Err(LEDE_ERR_INVALID_ARG);
        }
        let url = build_local_completions_url(endpoint)?;
        let req_body = build_request_body(model_trimmed, system_prompt, text);

        // Enforce a small bound on in-flight background worker threads (warning-free on rustc 1.85+).
        let mut cur = self.active_threads.load(Ordering::Acquire);
        loop {
            if cur >= MAX_IN_FLIGHT_THREADS {
                return Err(LEDE_ERR_IO);
            }
            match self.active_threads.compare_exchange_weak(
                cur,
                cur + 1,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => break,
                Err(next) => cur = next,
            }
        }
        let thread_guard = ThreadSlotGuard(self.active_threads.clone());

        let job_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let cancelled = Arc::new(AtomicBool::new(false));
        {
            let Ok(mut guard) = self.slot.lock() else {
                return Err(LEDE_ERR_INTERNAL);
            };
            if let Some(prev) = guard.as_ref() {
                prev.cancelled.store(true, Ordering::Release);
            }
            *guard = Some(RewriteSlot {
                id: job_id,
                cancelled: cancelled.clone(),
                state: RewriteJobState::Pending,
            });
        }

        let slot_arc = self.slot.clone();
        let spawn_res = thread::Builder::new()
            .name(format!("bloodhush-rewrite-{job_id}"))
            .spawn(move || {
                let _guard = thread_guard;
                let outcome = execute_rewrite(
                    &url,
                    &req_body,
                    ASYNC_REWRITE_TIMEOUT_SECS,
                    Some(cancelled.as_ref()),
                );
                if cancelled.load(Ordering::Acquire) {
                    return;
                }
                let should_wake = if let Ok(mut guard) = slot_arc.lock() {
                    if let Some(slot) = guard.as_mut()
                        && slot.id == job_id
                        && !slot.cancelled.load(Ordering::Acquire)
                    {
                        slot.state = match outcome {
                            Ok(rewritten) => RewriteJobState::Ready(rewritten),
                            Err(code) => RewriteJobState::Failed(code),
                        };
                        true
                    } else {
                        false
                    }
                } else {
                    false
                };
                if should_wake {
                    crate::platform::wake_main_loop();
                }
            });

        if spawn_res.is_err() {
            if let Ok(mut guard) = self.slot.lock()
                && guard.as_ref().is_some_and(|s| s.id == job_id)
            {
                *guard = None;
            }
            return Err(LEDE_ERR_INTERNAL);
        }

        Ok(job_id)
    }

    pub fn poll(&self, job_id: u64) -> Result<Option<String>, i32> {
        let Ok(guard) = self.slot.lock() else {
            return Err(LEDE_ERR_INTERNAL);
        };
        let Some(slot) = guard.as_ref() else {
            return Err(LEDE_ERR_INVALID_ARG);
        };
        if slot.id != job_id {
            return Err(LEDE_ERR_INVALID_ARG);
        }
        if slot.cancelled.load(Ordering::Acquire) {
            return Err(LEDE_ERR_IO);
        }
        match &slot.state {
            RewriteJobState::Pending => Ok(None),
            // Clone rather than evict so `LEDE_ERR_BUF_TOO_SMALL` retries are lossless.
            RewriteJobState::Ready(text) => Ok(Some(text.clone())),
            RewriteJobState::Failed(code) => Err(*code),
        }
    }

    pub fn cancel_all(&self) {
        if let Ok(mut guard) = self.slot.lock()
            && let Some(slot) = guard.take()
        {
            slot.cancelled.store(true, Ordering::Release);
        }
    }
}

/// Synchronously calls a strictly local OpenAI/Ollama-compatible `/chat/completions` endpoint
/// (4s timeout, intended for `rewrite.test`) and returns `choices[0].message.content`.
pub fn rewrite_text(
    endpoint: &str,
    model: &str,
    system_prompt: &str,
    text: &str,
) -> Result<String, i32> {
    let model_trimmed = model.trim();
    if model_trimmed.is_empty() {
        return Err(LEDE_ERR_INVALID_ARG);
    }
    let url = build_local_completions_url(endpoint)?;
    let req_body = build_request_body(model_trimmed, system_prompt, text);
    execute_rewrite(&url, &req_body, SYNC_REWRITE_TIMEOUT_SECS, None)
}

/* ---- Minimal RFC 8259 JSON parser for `choices[0].message.content` ---- */

enum JsonVal {
    Null,
    Bool,
    Number,
    Str(String),
    Array(Vec<JsonVal>),
    Object(Vec<(String, JsonVal)>),
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
}

impl<'a> JsonParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            bytes: input.as_bytes(),
            pos: 0,
            depth: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\r' | b'\n' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn parse_value(&mut self) -> Option<JsonVal> {
        self.skip_ws();
        let b = self.peek()?;
        match b {
            b'"' => self.parse_string().map(JsonVal::Str),
            b'{' => self.parse_object(),
            b'[' => self.parse_array(),
            b't' => self.expect_lit(b"true").map(|()| JsonVal::Bool),
            b'f' => self.expect_lit(b"false").map(|()| JsonVal::Bool),
            b'n' => self.expect_lit(b"null").map(|()| JsonVal::Null),
            b'-' | b'0'..=b'9' => self.parse_number().map(|()| JsonVal::Number),
            _ => None,
        }
    }

    fn expect_lit(&mut self, lit: &[u8]) -> Option<()> {
        if self.bytes[self.pos..].starts_with(lit) {
            self.pos += lit.len();
            Some(())
        } else {
            None
        }
    }

    fn parse_number(&mut self) -> Option<()> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek()? {
            b'0' => self.pos += 1,
            b'1'..=b'9' => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return None,
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return None;
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return None;
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        (self.pos > start).then_some(())
    }

    fn parse_hex4(&mut self) -> Option<u16> {
        if self.pos + 4 > self.bytes.len() {
            return None;
        }
        let mut val: u16 = 0;
        for _ in 0..4 {
            let b = self.bytes[self.pos];
            self.pos += 1;
            let d = match b {
                b'0'..=b'9' => (b - b'0') as u16,
                b'a'..=b'f' => (b - b'a' + 10) as u16,
                b'A'..=b'F' => (b - b'A' + 10) as u16,
                _ => return None,
            };
            val = (val << 4) | d;
        }
        Some(val)
    }

    fn parse_string(&mut self) -> Option<String> {
        if self.peek() != Some(b'"') {
            return None;
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Some(out);
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = *self.bytes.get(self.pos)?;
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{0008}'),
                    b'f' => out.push('\u{000C}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let u1 = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&u1) {
                            if self.bytes.get(self.pos..self.pos + 2) != Some(b"\\u") {
                                return None;
                            }
                            self.pos += 2;
                            let u2 = self.parse_hex4()?;
                            if !(0xDC00..=0xDFFF).contains(&u2) {
                                return None;
                            }
                            let cp = 0x10000
                                + (((u1 as u32 - 0xD800) << 10) | (u2 as u32 - 0xDC00));
                            out.push(char::from_u32(cp)?);
                        } else if (0xDC00..=0xDFFF).contains(&u1) {
                            return None;
                        } else {
                            out.push(char::from_u32(u1 as u32)?);
                        }
                    }
                    _ => return None,
                }
            } else if b < 0x20 {
                return None;
            } else {
                let start = self.pos;
                while self.pos < self.bytes.len()
                    && self.bytes[self.pos] != b'"'
                    && self.bytes[self.pos] != b'\\'
                    && self.bytes[self.pos] >= 0x20
                {
                    self.pos += 1;
                }
                let s = core::str::from_utf8(&self.bytes[start..self.pos]).ok()?;
                out.push_str(s);
            }
        }
        None
    }

    fn parse_array(&mut self) -> Option<JsonVal> {
        if self.depth >= MAX_JSON_DEPTH {
            return None;
        }
        self.depth += 1;
        self.pos += 1; // '['
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            self.depth -= 1;
            return Some(JsonVal::Array(items));
        }
        loop {
            items.push(self.parse_value()?);
            self.skip_ws();
            match self.peek()? {
                b',' => self.pos += 1,
                b']' => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Some(JsonVal::Array(items));
                }
                _ => return None,
            }
        }
    }

    fn parse_object(&mut self) -> Option<JsonVal> {
        if self.depth >= MAX_JSON_DEPTH {
            return None;
        }
        self.depth += 1;
        self.pos += 1; // '{'
        let mut fields = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            self.depth -= 1;
            return Some(JsonVal::Object(fields));
        }
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            self.skip_ws();
            if self.peek() != Some(b':') {
                return None;
            }
            self.pos += 1;
            let val = self.parse_value()?;
            fields.push((key, val));
            self.skip_ws();
            match self.peek()? {
                b',' => self.pos += 1,
                b'}' => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Some(JsonVal::Object(fields));
                }
                _ => return None,
            }
        }
    }
}

pub fn extract_first_choice_content(json_str: &str) -> Option<String> {
    let mut parser = JsonParser::new(json_str);
    let root = parser.parse_value()?;
    parser.skip_ws();
    if parser.pos != parser.bytes.len() {
        return None;
    }
    let JsonVal::Object(root_fields) = root else {
        return None;
    };
    let choices = root_fields
        .into_iter()
        .find(|(k, _)| k == "choices")
        .map(|(_, v)| v)?;
    let JsonVal::Array(mut choice_list) = choices else {
        return None;
    };
    if choice_list.is_empty() {
        return None;
    }
    let JsonVal::Object(first_choice) = choice_list.swap_remove(0) else {
        return None;
    };
    let message = first_choice
        .into_iter()
        .find(|(k, _)| k == "message")
        .map(|(_, v)| v)?;
    let JsonVal::Object(msg_fields) = message else {
        return None;
    };
    let content = msg_fields
        .into_iter()
        .find(|(k, _)| k == "content")
        .map(|(_, v)| v)?;
    match content {
        JsonVal::Str(s) => Some(s),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shim::lede_shim_rewrite_text;
    use crate::{LEDE_ERR_BUF_TOO_SMALL, write_c_string_with_needed};
    use core::ffi::{CStr, c_char};
    use std::ffi::CString;
    use std::io::{Read, Write};
    use std::net::{Shutdown, TcpListener, TcpStream};
    use std::time::Instant;

    const LOOPBACK_VECTORS: &str = include_str!("../../../tests/contracts/loopback_url_vectors.txt");

    fn drain_http_request(s: &mut TcpStream) -> String {
        let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
        let mut raw = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let n = match s.read(&mut chunk) {
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                r => r.unwrap_or(0),
            };
            if n == 0 {
                break;
            }
            raw.extend_from_slice(&chunk[..n]);
            if let Some(hdr_end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                let hdrs = String::from_utf8_lossy(&raw[..hdr_end]);
                let cl: usize = hdrs
                    .lines()
                    .find_map(|l| {
                        let (k, v) = l.split_once(':')?;
                        k.eq_ignore_ascii_case("content-length")
                            .then(|| v.trim().parse().ok())
                            .flatten()
                    })
                    .unwrap_or(0);
                if raw.len() >= hdr_end + 4 + cl {
                    break;
                }
            }
        }
        String::from_utf8_lossy(&raw).into_owned()
    }

    fn send_http_response(s: &mut TcpStream, resp: &[u8]) {
        let _ = s.write_all(resp);
        let _ = s.flush();
        let _ = s.shutdown(Shutdown::Write);
    }

    #[test]
    fn url_validation_matches_shared_34_vector_contract() {
        let mut total = 0usize;
        let mut allow_count = 0usize;
        let mut deny_count = 0usize;

        for raw_line in LOOPBACK_VECTORS.lines() {
            let line = raw_line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let (verb, url) = line
                .split_once(' ')
                .expect("contract vector line must be `ALLOW <url>` or `DENY <url>`");
            total += 1;
            match verb {
                "ALLOW" => {
                    allow_count += 1;
                    let built = build_local_completions_url(url)
                        .unwrap_or_else(|e| panic!("expected ALLOW for `{url}`, got err {e}"));
                    assert!(built.starts_with("http://"));
                    assert!(built.ends_with("/chat/completions"));
                    assert!(!built.ends_with("/chat/completions/chat/completions"));
                }
                "DENY" => {
                    deny_count += 1;
                    assert_eq!(
                        build_local_completions_url(url),
                        Err(LEDE_ERR_INVALID_ARG),
                        "expected DENY for `{url}`"
                    );
                }
                other => panic!("unexpected vector verb `{other}` in line `{line}`"),
            }
        }

        assert_eq!(total, 34, "expected exactly 34 vectors in loopback_url_vectors.txt");
        assert_eq!(allow_count, 10);
        assert_eq!(deny_count, 24);

        // Additional edge cases matching core_protocol.is_loopback_http_url
        assert_eq!(
            build_local_completions_url("http://127.0.0.1:11434/v1/chat/completions/").unwrap(),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        for extra_bad in [
            "",
            "http://127.0.0.1:08080/v1",
            "http://localhost./v1",
            "http://127.0.0.1:11434/v1\r\n",
            "http://127.0.0.1:11434/v1\x7f",
            "http://127.0.0.1:11434/سلام",
        ] {
            assert_eq!(
                build_local_completions_url(extra_bad),
                Err(LEDE_ERR_INVALID_ARG),
                "expected rejection for `{extra_bad:?}`"
            );
        }

        // Anti-DNS-rebinding resolver accepts loopback and rejects non-loopback literal IPs.
        assert!(resolve_loopback_only("127.0.0.1:11434").is_ok());
        assert!(resolve_loopback_only("[::1]:11434").is_ok());
        let non_loopback = resolve_loopback_only("192.0.2.1:80");
        assert!(non_loopback.is_err());
        assert_eq!(non_loopback.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    }

    #[test]
    fn rewrite_worker_async_nonblocking_cancel_and_lossless_buf_too_small_retry() {
        // 1. Delayed response proves start/poll are non-blocking and BUF_TOO_SMALL retry issues
        //    strictly 1 HTTP POST total.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let post_count = Arc::new(AtomicUsize::new(0));
        let post_count_srv = post_count.clone();
        let srv = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            post_count_srv.fetch_add(1, Ordering::SeqCst);
            let _ = drain_http_request(&mut s);
            // Delay response so the caller observes Pending (Ok(None)) immediately.
            thread::sleep(Duration::from_millis(160));
            let body = r#"{"choices":[{"message":{"content":"سلام دنیا"}}]}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            send_http_response(&mut s, resp.as_bytes());
        });

        let worker = RewriteWorker::new();
        let ep = format!("http://127.0.0.1:{port}/v1");
        let t0 = Instant::now();
        let job_id = worker
            .start(&ep, "qwen2.5:3b", "Clean up.", "raw hello")
            .unwrap();
        let first_poll = worker.poll(job_id).unwrap();
        assert!(
            t0.elapsed() < Duration::from_millis(100),
            "start + first poll must be non-blocking"
        );
        assert_eq!(first_poll, None);

        // Wait for worker completion.
        let deadline = Instant::now() + Duration::from_secs(3);
        let completed = loop {
            match worker.poll(job_id).unwrap() {
                Some(text) => break text,
                None => {
                    assert!(Instant::now() < deadline, "timed out waiting for rewrite worker");
                    thread::sleep(Duration::from_millis(10));
                }
            }
        };
        assert_eq!(completed, "سلام دنیا");

        // Simulate `lede_shim_rewrite_poll` BUF_TOO_SMALL followed by exact-sized retry:
        // must reuse cached result without making a second HTTP POST.
        let mut tiny = [0 as c_char; 4];
        let mut needed: usize = 0;
        let text1 = worker.poll(job_id).unwrap().unwrap();
        let rc_small =
            unsafe { write_c_string_with_needed(&text1, tiny.as_mut_ptr(), tiny.len(), &mut needed) };
        assert_eq!(rc_small, LEDE_ERR_BUF_TOO_SMALL);
        assert_eq!(needed, "سلام دنیا".len() + 1);

        let mut exact = vec![0 as c_char; needed];
        let text2 = worker.poll(job_id).unwrap().unwrap();
        let rc_ok = unsafe {
            write_c_string_with_needed(&text2, exact.as_mut_ptr(), exact.len(), &mut needed)
        };
        assert_eq!(rc_ok, "سلام دنیا".len() as i32);
        let out_str = unsafe { CStr::from_ptr(exact.as_ptr()) }.to_str().unwrap();
        assert_eq!(out_str, "سلام دنیا");

        srv.join().unwrap();
        assert_eq!(
            post_count.load(Ordering::SeqCst),
            1,
            "BUF_TOO_SMALL retry must issue exactly 1 HTTP POST"
        );

        // 2. Cancellation test: slow server holding an active HTTP request open; cancel_all
        //    returns immediately and poll fails immediately without waiting for the server.
        let slow_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let slow_port = slow_listener.local_addr().unwrap().port();
        let accepted = Arc::new(AtomicBool::new(false));
        let accepted_bg = accepted.clone();
        let release_srv = Arc::new(AtomicBool::new(false));
        let release_srv_bg = release_srv.clone();
        let slow_srv = thread::spawn(move || {
            if let Ok((mut s, _)) = slow_listener.accept() {
                let _ = drain_http_request(&mut s);
                accepted_bg.store(true, Ordering::Release);
                let until = Instant::now() + Duration::from_secs(2);
                while !release_srv_bg.load(Ordering::Acquire) && Instant::now() < until {
                    thread::sleep(Duration::from_millis(10));
                }
            }
        });

        let slow_ep = format!("http://127.0.0.1:{slow_port}/v1");
        let slow_id = worker
            .start(&slow_ep, "llama3.2:3b", "Clean", "slow text")
            .unwrap();
        let wait_accept = Instant::now() + Duration::from_secs(2);
        while !accepted.load(Ordering::Acquire) {
            assert!(Instant::now() < wait_accept, "slow server never received POST");
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(worker.poll(slow_id), Ok(None));

        let cancel_t0 = Instant::now();
        worker.cancel_all();
        let after_cancel = worker.poll(slow_id);
        assert!(
            cancel_t0.elapsed() < Duration::from_millis(50),
            "cancel_all + poll must return immediately"
        );
        assert!(after_cancel.is_err());

        release_srv.store(true, Ordering::Release);
        let _ = slow_srv.join();
    }

    #[test]
    fn rewrite_text_succeeds_with_escaped_utf8_persian_and_rejects_remote_and_errors() {
        // 1. Remote host rejected before any network attempt
        assert_eq!(
            rewrite_text("https://api.openai.com/v1", "gpt-4o", "clean", "hi"),
            Err(LEDE_ERR_INVALID_ARG)
        );

        // 2. Local TcpListener mock returning escaped UTF-8 + Persian (\u06xx + raw UTF-8) + emoji surrogate
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let req = drain_http_request(&mut s);
            let body = r#"{"id":"cmpl-1","choices":[{"index":0,"message":{"role":"assistant","content":"Line 1 \"quoted\" \\ \u0633\u0644\u0627\u0645 دنیا\nOK \uD83D\uDE00"}}]}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            send_http_response(&mut s, resp.as_bytes());
            req
        });

        let endpoint = format!("http://127.0.0.1:{port}/v1");
        let got = rewrite_text(&endpoint, "qwen2.5:3b", "Fix grammar.", "hello world").unwrap();
        let req_seen = srv.join().unwrap();
        assert!(req_seen.starts_with("POST /v1/chat/completions HTTP/1.1"));
        assert!(req_seen.contains(r#""model":"qwen2.5:3b""#));
        assert_eq!(got, "Line 1 \"quoted\" \\ سلام دنیا\nOK 😀");

        // 3. C ABI test including buffer-too-small and success
        let listener2 = TcpListener::bind("127.0.0.1:0").unwrap();
        let port2 = listener2.local_addr().unwrap().port();
        let srv2 = thread::spawn(move || {
            for _ in 0..2 {
                let (mut s, _) = listener2.accept().unwrap();
                let _ = drain_http_request(&mut s);
                let body = r#"{"choices":[{"message":{"content":"سلام"}}]}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                send_http_response(&mut s, resp.as_bytes());
            }
        });
        let ep_c = CString::new(format!("http://127.0.0.1:{port2}/v1/chat/completions")).unwrap();
        let model_c = CString::new("llama3.2").unwrap();
        let sys_c = CString::new("Clean up").unwrap();
        let txt_c = CString::new("raw text").unwrap();

        let mut tiny = [0 as c_char; 4];
        let rc_small = unsafe {
            lede_shim_rewrite_text(
                ep_c.as_ptr(),
                model_c.as_ptr(),
                sys_c.as_ptr(),
                txt_c.as_ptr(),
                tiny.as_mut_ptr(),
                tiny.len(),
            )
        };
        assert_eq!(rc_small, LEDE_ERR_BUF_TOO_SMALL);

        let mut out = [0 as c_char; 64];
        let rc_ok = unsafe {
            lede_shim_rewrite_text(
                ep_c.as_ptr(),
                model_c.as_ptr(),
                sys_c.as_ptr(),
                txt_c.as_ptr(),
                out.as_mut_ptr(),
                out.len(),
            )
        };
        let _ = srv2.join();
        assert_eq!(rc_ok, "سلام".len() as i32);
        let s_out = unsafe { CStr::from_ptr(out.as_ptr()) }.to_str().unwrap();
        assert_eq!(s_out, "سلام");

        // 4. Non-200 HTTP error returns negative error
        let listener3 = TcpListener::bind("127.0.0.1:0").unwrap();
        let port3 = listener3.local_addr().unwrap().port();
        let srv3 = thread::spawn(move || {
            let (mut s, _) = listener3.accept().unwrap();
            let _ = drain_http_request(&mut s);
            send_http_response(
                &mut s,
                b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 5\r\nConnection: close\r\n\r\nerror",
            );
        });
        let err_rc = rewrite_text(
            &format!("http://127.0.0.1:{port3}/v1"),
            "llama3.2",
            "",
            "hello",
        );
        let _ = srv3.join();
        assert_eq!(err_rc, Err(LEDE_ERR_IO));

        // 5. Redirect (302) is NOT followed
        let listener4 = TcpListener::bind("127.0.0.1:0").unwrap();
        let port4 = listener4.local_addr().unwrap().port();
        let srv4 = thread::spawn(move || {
            let (mut s, _) = listener4.accept().unwrap();
            let _ = drain_http_request(&mut s);
            send_http_response(
                &mut s,
                b"HTTP/1.1 302 Found\r\nLocation: https://evil.example/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
        });
        let redir_rc = rewrite_text(
            &format!("http://127.0.0.1:{port4}/v1"),
            "llama3.2",
            "",
            "hello",
        );
        let _ = srv4.join();
        assert_eq!(redir_rc, Err(LEDE_ERR_IO));
    }
}
