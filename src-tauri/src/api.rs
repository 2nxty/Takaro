//! Local control API: a tiny HTTP server (127.0.0.1 only, no dependencies) for apps and scripts on
//! this computer, such as Takaro for Stream (song requests from Twitch chat, with its own OBS overlay).
//!   GET /now-playing      — JSON with the current track (position extrapolated while playing)
//!   POST /control         — {"action": "next"} …, and the queue:
//!                           {"action": "queue" | "playNext" | "play" | "remove", "videoId": "…"}
//!   GET /search?q=&limit= — YouTube Music song search
//!   GET /track?v=         — one song's title / artist / length / cover
//!   GET /queue            — Takaro's queue and the index playing
//! Off by default; turned on from Takaro settings (General → External control, where the port can
//! be changed too).
//!
//! Every route but /now-playing only takes requests a web page can't send: a custom
//! `X-Takaro-Control: 1` header (a browser would have to ask first with a CORS preflight, which this
//! server never allows) and a `Host` that is this machine (blocks DNS rebinding). Actions come from
//! a fixed list. Search / track / queue are answered by the main page (YouTube Music's own search
//! and queue, the user's session): `ask` runs `Takaro.bridge` there and waits for its `control_reply`.
//! While an app uses these routes, Takaro shows it (the page's `Takaro.apiActivity`).

use serde::Serialize;
use serde_json::json;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

pub const DEFAULT_PORT: u16 = 13091;

/// External control on (the server answers only then).
static CONTROL: AtomicBool = AtomicBool::new(false);
static APP: OnceLock<AppHandle> = OnceLock::new();
/// The player's toggles (shuffle, repeat, volume, muted), sent by the page while control is on.
static STATE: Mutex<Option<serde_json::Value>> = Mutex::new(None);
/// Same list as `T.CONTROL_ACTIONS` in core.js.
pub const ACTIONS: [&str; 7] = ["toggle", "next", "previous", "seek", "shuffle", "repeat", "volume"];
/// Queue actions (POST /control with a videoId), answered by the page (`Takaro.bridge`).
pub const QUEUE_ACTIONS: [&str; 4] = ["queue", "playNext", "play", "remove"];
/// Requests waiting for the page's answer (id → where to send it).
static PENDING: Mutex<Option<HashMap<u32, mpsc::Sender<serde_json::Value>>>> = Mutex::new(None);
static NEXT_ID: AtomicU32 = AtomicU32::new(1);
/// Port the server listens on (0 = not started) and a generation number: when the port changes a
/// new listener starts and the old one stops at its next connection.
static BOUND: AtomicU16 = AtomicU16::new(0);
static GENERATION: AtomicU32 = AtomicU32::new(0);
static NOW: Mutex<Option<NowPlaying>> = Mutex::new(None);

#[derive(Clone, Serialize)]
pub struct NowPlaying {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork: Option<String>,
    pub position: f64,
    pub duration: f64,
    pub paused: bool,
    #[serde(rename = "videoId", skip_serializing_if = "String::is_empty")]
    pub video_id: String,
    #[serde(skip)]
    pub at_ms: u128,
}

/// Called once at startup: the control route runs actions in the main window.
pub fn init(app: AppHandle) {
    let _ = APP.set(app);
}

/// Something is playing (not paused), for the taskbar's play/pause button.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn is_playing() -> bool {
    NOW.lock().ok().and_then(|t| t.as_ref().map(|t| !t.paused)).unwrap_or(false)
}

/// The page's answer to an `ask`: `{ ok: true, data }` or `{ ok: false, error }`.
#[tauri::command]
pub fn control_reply(id: u32, reply: serde_json::Value) {
    if let Some(tx) = PENDING.lock().unwrap().as_mut().and_then(|p| p.remove(&id)) {
        let _ = tx.send(reply);
    }
}

/// Runs `op` in the main page (Takaro.bridge) and waits for its answer (10 s at most).
/// Err: (HTTP status, message).
fn ask(op: &str, args: serde_json::Value) -> Result<serde_json::Value, (&'static str, String)> {
    let page = APP.get().and_then(crate::window::ytm).ok_or(("503 Service Unavailable", "player not ready".to_string()))?;
    let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    PENDING.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, tx);
    let js = format!("window.Takaro?.bridge?.({id}, {}, {})", json!(op), args);
    let answer = if page.eval(js).is_ok() { rx.recv_timeout(Duration::from_secs(10)).ok() } else { None };
    if let Some(p) = PENDING.lock().unwrap().as_mut() {
        p.remove(&id);
    }
    let Some(reply) = answer else {
        return Err(("504 Gateway Timeout", "player did not answer".to_string()));
    };
    if reply["ok"].as_bool() == Some(true) {
        return Ok(reply["data"].clone());
    }
    let error = reply["error"].as_str().unwrap_or("failed").to_string();
    let status = match error.as_str() {
        "video not found" | "not in queue" => "404 Not Found",
        "bad videoId" | "missing q" => "400 Bad Request",
        "player not ready" => "503 Service Unavailable",
        _ => "502 Bad Gateway",
    };
    Err((status, error))
}

/// From the page while control is on.
#[tauri::command]
pub fn player_state(state: serde_json::Value) {
    *STATE.lock().unwrap() = Some(state);
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

/// Called by the presence commands.
pub fn set(track: Option<NowPlaying>) {
    *NOW.lock().unwrap() = track.map(|mut t| {
        t.at_ms = now_ms();
        t
    });
}

fn snapshot() -> serde_json::Value {
    let mut out = match NOW.lock().unwrap().clone() {
        None => json!({ "playing": false }),
        Some(mut t) => {
            if !t.paused {
                t.position = (t.position + (now_ms() - t.at_ms) as f64 / 1000.0).min(if t.duration > 0.0 { t.duration } else { f64::MAX });
            }
            json!({ "playing": true, "track": t })
        }
    };
    out["controls"] = json!(ACTIONS.iter().chain(QUEUE_ACTIONS.iter()).collect::<Vec<_>>());
    if let Some(state) = STATE.lock().unwrap().clone() {
        out["state"] = state;
    }
    out
}

fn respond(mut stream: TcpStream, status: &str, kind: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
}

/// The request: method, path, headers (names lowercased) and body (small bodies only).
struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

fn read_request(stream: &TcpStream) -> Option<Request> {
    use std::io::Read;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next().unwrap_or("/").to_string();
    let mut headers = Vec::new();
    for _ in 0..64 {
        let mut h = String::new();
        if reader.read_line(&mut h).ok()? == 0 || h.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    let len: usize = headers.iter().find(|(k, _)| k == "content-length").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
    if len > 4096 {
        return None;
    }
    let mut body = vec![0; len];
    reader.read_exact(&mut body).ok()?;
    Some(Request { method, path, headers, body })
}

/// The control routes' checks: the custom header, and a Host that is this machine.
fn allowed(req: &Request) -> bool {
    let port = BOUND.load(Ordering::SeqCst);
    let host_ok = req.header("host").is_some_and(|h| h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"));
    req.header("x-takaro-control") == Some("1") && host_ok
}

/// Tells the page an app is using the API (it shows a notice). The app may name itself with an
/// `X-Takaro-Client` header (plain text, 40 characters at most).
fn activity(req: &Request, what: &str) {
    let client: String = req.header("x-takaro-client").unwrap_or("").chars().filter(|c| !c.is_control()).take(40).collect();
    if let Some(page) = APP.get().and_then(crate::window::ytm) {
        let _ = page.eval(format!("window.Takaro?.apiActivity?.({})", json!({ "client": client.trim(), "what": what })));
    }
}

fn respond_json(stream: TcpStream, result: Result<serde_json::Value, (&'static str, String)>) {
    match result {
        Ok(data) => respond(stream, "200 OK", "application/json", data.to_string().as_bytes()),
        Err((status, error)) => respond(stream, status, "application/json", json!({ "error": error }).to_string().as_bytes()),
    }
}

/// `?a=1&b=x%20y` → value of `key`, percent-decoded (`+` is a space).
fn query(path: &str, key: &str) -> Option<String> {
    let q = path.split_once('?')?.1;
    let raw = q.split('&').find_map(|kv| kv.split_once('=').filter(|(k, _)| *k == key).map(|(_, v)| v).or((kv == key).then_some("")))?;
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                match u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("zz"), 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 2;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    Some(String::from_utf8_lossy(&out).into_owned())
}

fn valid_video_id(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// GET /search, /track, /queue (external control on).
fn read_route(stream: TcpStream, req: &Request, route: &str) {
    if !allowed(req) {
        return respond(stream, "403 Forbidden", "text/plain", b"forbidden");
    }
    activity(req, route.trim_start_matches('/'));
    let result = match route {
        "/search" => {
            let q = query(&req.path, "q").unwrap_or_default();
            if q.trim().is_empty() {
                Err(("400 Bad Request", "missing q".to_string()))
            } else {
                let limit = query(&req.path, "limit").and_then(|l| l.parse::<u32>().ok()).unwrap_or(5).clamp(1, 20);
                ask("search", json!({ "q": q.chars().take(200).collect::<String>(), "limit": limit }))
            }
        }
        "/track" => match query(&req.path, "v").filter(|v| valid_video_id(v)) {
            Some(v) => ask("track", json!({ "v": v })),
            None => Err(("400 Bad Request", "bad videoId".to_string())),
        },
        _ => ask("queue", json!({})),
    };
    respond_json(stream, result);
}

/// POST /control: runs one action from the fixed list in the main window.
fn control(stream: TcpStream, req: &Request) {
    if !allowed(req) {
        return respond(stream, "403 Forbidden", "text/plain", b"forbidden");
    }
    let cmd: serde_json::Value = serde_json::from_slice(&req.body).unwrap_or_default();
    let action = cmd["action"].as_str().unwrap_or("");
    if QUEUE_ACTIONS.contains(&action) {
        let video_id = cmd["videoId"].as_str().unwrap_or("");
        if !valid_video_id(video_id) {
            return respond_json(stream, Err(("400 Bad Request", "bad videoId".to_string())));
        }
        activity(req, action);
        let op = if action == "queue" { "enqueue" } else { action };
        return respond_json(stream, ask(op, json!({ "videoId": video_id })).map(|track| json!({ "ok": true, "track": track })));
    }
    if !ACTIONS.contains(&action) {
        return respond(stream, "400 Bad Request", "text/plain", b"unknown action");
    }
    activity(req, action);
    // Only numbers go through as values (seek seconds, volume 0-100).
    let value = cmd["value"].as_f64().map(|v| json!(v)).unwrap_or(serde_json::Value::Null);
    let js = format!("window.Takaro?.control?.run({})", json!({ "action": action, "value": value }));
    match APP.get().and_then(crate::window::ytm) {
        Some(page) if page.eval(js).is_ok() => respond(stream, "200 OK", "application/json", b"{\"ok\":true}"),
        _ => respond(stream, "503 Service Unavailable", "text/plain", b"player not ready"),
    }
}

fn handle(stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let Some(req) = read_request(&stream) else { return };
    let route = req.path.split('?').next().unwrap_or("/").to_string();
    let control_on = CONTROL.load(Ordering::SeqCst);
    match (req.method.as_str(), route.as_str()) {
        ("GET", "/now-playing") if control_on => {
            respond(stream, "200 OK", "application/json", snapshot().to_string().as_bytes())
        }
        ("POST", "/control") if control_on => control(stream, &req),
        ("GET", "/search" | "/track" | "/queue") if control_on => read_route(stream, &req, &route),
        _ => respond(stream, "404 Not Found", "text/plain", b"not found"),
    }
}

/// Turns the external control on/off on `port`. The listener starts the first time it's enabled,
/// and moves when the port changes (while off, it answers 404 to everything).
#[tauri::command]
pub fn set_control(enabled: bool, port: Option<u16>) -> Result<String, String> {
    let port = port.filter(|p| *p >= 1024).unwrap_or(DEFAULT_PORT);
    CONTROL.store(enabled, Ordering::SeqCst);
    if !enabled {
        *STATE.lock().unwrap() = None;
    }
    let old = BOUND.load(Ordering::SeqCst);
    if enabled && old != port {
        let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| format!("port {port} unavailable: {e}"))?;
        let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
        BOUND.store(port, Ordering::SeqCst);
        if old != 0 {
            let _ = TcpStream::connect(("127.0.0.1", old)); // wake the old listener so it stops
        }
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                if GENERATION.load(Ordering::SeqCst) != generation {
                    break; // replaced by a listener on another port
                }
                std::thread::spawn(move || handle(stream));
            }
        });
    }
    Ok(format!("http://127.0.0.1:{port}"))
}
