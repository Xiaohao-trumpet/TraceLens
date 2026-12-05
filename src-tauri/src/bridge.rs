use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

pub const DEFAULT_BRIDGE_PORT: u16 = 21999;
pub const DEFAULT_VSCODE_BRIDGE_PORT: u16 = 21998;

pub fn bridge_addr() -> String {
    let port = std::env::var("TRACELENS_BRIDGE_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(DEFAULT_BRIDGE_PORT);
    format!("127.0.0.1:{port}")
}

pub fn vscode_bridge_addr() -> String {
    let port = std::env::var("TRACELENS_VSCODE_BRIDGE_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(DEFAULT_VSCODE_BRIDGE_PORT);
    format!("127.0.0.1:{port}")
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveFocusState {
    pub active_file: Option<String>,
    pub file_name: Option<String>,
    /// 1-based record/segment index currently open
    pub record_index: Option<usize>,
    pub record_count: usize,
    pub view_mode: String,
    pub selected_json_path: Option<String>,
    /// 1-based turn index clicked in Trajectory view (if any)
    pub selected_turn_index: Option<usize>,
    pub open_files: Vec<String>,
    pub folders: Vec<String>,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NavigateRequest {
    pub path: Option<String>,
    /// 1-based record/segment index
    pub record_index: Option<usize>,
    pub view_mode: Option<String>,
    /// 1-based turn index
    pub turn_index: Option<usize>,
    pub json_path: Option<String>,
    pub annotation: Option<String>,
}

pub struct SharedFocusState(pub Arc<RwLock<LiveFocusState>>);

impl Default for SharedFocusState {
    fn default() -> Self {
        Self(Arc::new(RwLock::new(LiveFocusState::default())))
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn start_bridge_server(focus: Arc<RwLock<LiveFocusState>>, app_handle: AppHandle) {
    let addr = bridge_addr();
    std::thread::Builder::new()
        .name("tracelens-bridge".to_string())
        .spawn(move || {
            let listener = match TcpListener::bind(&addr) {
                Ok(l) => l,
                Err(err) => {
                    eprintln!("[tracelens-bridge] Failed to bind {addr}: {err}");
                    return;
                }
            };
            for stream in listener.incoming() {
                match stream {
                    Ok(stream) => {
                        let focus_ref = Arc::clone(&focus);
                        let handle_ref = app_handle.clone();
                        std::thread::spawn(move || {
                            handle_http_client(stream, &focus_ref, &handle_ref);
                        });
                    }
                    Err(err) => {
                        eprintln!("[tracelens-bridge] Accept error: {err}");
                    }
                }
            }
        })
        .ok();
}

fn write_http_response(mut stream: TcpStream, status: &str, body: &str) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

fn handle_http_client(
    stream: TcpStream,
    focus: &Arc<RwLock<LiveFocusState>>,
    app_handle: &AppHandle,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));

    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() || request_line.is_empty() {
        return;
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    let mut content_length = 0usize;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        content_length = v.trim().parse::<usize>().unwrap_or(0);
                    }
                }
            }
        }
    }

    let mut body = Vec::new();
    if content_length > 0 && content_length <= 2 * 1024 * 1024 {
        body.resize(content_length, 0);
        if reader.read_exact(&mut body).is_err() {
            write_http_response(stream, "400 Bad Request", r#"{"error":"incomplete body"}"#);
            return;
        }
    }

    match (method, path) {
        ("GET", "/health") => {
            write_http_response(stream, "200 OK", r#"{"ok":true}"#);
        }
        ("GET", "/focus") => {
            let guard = focus.read();
            let json = serde_json::to_string(&*guard).unwrap_or_else(|_| "{}".to_string());
            write_http_response(stream, "200 OK", &json);
        }
        ("POST", "/navigate") => {
            match serde_json::from_slice::<NavigateRequest>(&body) {
                Ok(req) => {
                    let _ = app_handle.emit("mcp-navigate", req);
                    write_http_response(stream, "200 OK", r#"{"ok":true}"#);
                }
                Err(err) => {
                    let err_json = serde_json::json!({ "error": format!("Invalid JSON: {err}") });
                    write_http_response(stream, "400 Bad Request", &err_json.to_string());
                }
            }
        }
        _ => {
            write_http_response(stream, "404 Not Found", r#"{"error":"not found"}"#);
        }
    }
}

fn fetch_focus_from_addr(addr_str: &str) -> Option<LiveFocusState> {
    let addr: SocketAddr = addr_str.parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(150)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(200)));

    let req = format!(
        "GET /focus HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(req.as_bytes()).ok()?;

    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    let (_, body) = raw.split_once("\r\n\r\n")?;
    serde_json::from_str::<LiveFocusState>(body.trim()).ok()
}

fn send_navigate_to_addr(addr_str: &str, req_payload: &NavigateRequest) -> Result<(), String> {
    let addr: SocketAddr = addr_str
        .parse()
        .map_err(|e| format!("Invalid bridge address: {e}"))?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(250))
        .map_err(|e| format!("Viewer unavailable at {addr}: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));

    let body = serde_json::to_string(req_payload).map_err(|e| e.to_string())?;
    let http = format!(
        "POST /navigate HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream
        .write_all(http.as_bytes())
        .map_err(|e| format!("Bridge write failed: {e}"))?;

    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    if !resp.starts_with("HTTP/1.1 200") {
        return Err(format!(
            "Bridge returned unexpected response: {}",
            resp.lines().next().unwrap_or("")
        ));
    }
    Ok(())
}

/// Client helper used by `tracelens-mcp` to read active focus from `TraceLens.app` (21999) or Cursor extension (21998).
pub fn fetch_live_focus() -> Option<LiveFocusState> {
    let candidates = [bridge_addr(), vscode_bridge_addr()];
    let mut best: Option<LiveFocusState> = None;
    for addr in candidates {
        if let Some(st) = fetch_focus_from_addr(&addr) {
            let replace = match &best {
                None => true,
                Some(prev) => {
                    let st_has = st.active_file.is_some();
                    let prev_has = prev.active_file.is_some();
                    (st_has && !prev_has)
                        || (st_has == prev_has && st.updated_at_ms >= prev.updated_at_ms)
                }
            };
            if replace {
                best = Some(st);
            }
        }
    }
    best
}

/// Client helper used by `tracelens-mcp` to send navigation & AI annotation to the most recently active viewer.
pub fn send_navigate_request(req_payload: &NavigateRequest) -> Result<(), String> {
    let app_addr = bridge_addr();
    let vscode_addr = vscode_bridge_addr();
    let mut ordered = match (
        fetch_focus_from_addr(&app_addr),
        fetch_focus_from_addr(&vscode_addr),
    ) {
        (Some(a), Some(b)) if b.updated_at_ms > a.updated_at_ms => vec![vscode_addr, app_addr],
        (None, Some(_)) => vec![vscode_addr, app_addr],
        _ => vec![app_addr, vscode_addr],
    };

    let mut errors = Vec::new();
    for addr in ordered.drain(..) {
        match send_navigate_to_addr(&addr, req_payload) {
            Ok(()) => return Ok(()),
            Err(err) => errors.push(err),
        }
    }
    Err(format!(
        "Neither TraceLens.app nor TraceLens Cursor extension is reachable: {}",
        errors.join(" | ")
    ))
}
