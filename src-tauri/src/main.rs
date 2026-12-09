#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod pg_tls;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::time::Instant;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn resolve_ca_pem(provided: Option<&str>) -> Option<String> {
    if let Some(p) = provided.filter(|s| !s.trim().is_empty()) {
        return Some(p.to_string());
    }
    let default_ca = user_home_dir().join(".withhuman").join("ca.pem");
    fs::read_to_string(default_ca).ok().filter(|s| !s.trim().is_empty())
}

/// The Python that runs `configure.py` and the hooks: `py -3` (the Windows launcher), then
/// `python`, then `python3` on Windows; `python3`, then `python` elsewhere. Each is asked for
/// Python 3.8 or later, so the Microsoft Store stub (`python.exe` that only opens the Store) and
/// Python 2 are passed over. A found Python is kept for the rest of the run.
#[derive(Clone)]
struct Python {
    program: String,
    args: Vec<String>,
}

impl Python {
    fn command(&self) -> std::process::Command {
        let mut cmd = silent_command(&self.program);
        cmd.args(&self.args);
        cmd
    }

    fn label(&self) -> String {
        std::iter::once(self.program.as_str())
            .chain(self.args.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" ")
    }
}

static PYTHON: std::sync::Mutex<Option<Python>> = std::sync::Mutex::new(None);

fn find_python() -> Option<Python> {
    if let Some(found) = PYTHON.lock().ok().and_then(|g| g.clone()) {
        return Some(found);
    }
    let candidates: &[(&str, &[&str])] = if cfg!(target_os = "windows") {
        &[("py", &["-3"]), ("python", &[]), ("python3", &[])]
    } else {
        &[("python3", &[]), ("python", &[])]
    };
    let found = candidates.iter().find_map(|(program, args)| {
        let python = Python {
            program: (*program).to_string(),
            args: args.iter().map(|a| (*a).to_string()).collect(),
        };
        let ok = python
            .command()
            .args(["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|st| st.success())
            .unwrap_or(false);
        ok.then_some(python)
    })?;
    if let Ok(mut guard) = PYTHON.lock() {
        *guard = Some(found.clone());
    }
    Some(found)
}

const NO_PYTHON: &str = "Python 3.8 이상을 찾지 못했습니다. python.org에서 설치한 뒤(Windows는 'Add python.exe to PATH' 선택) 다시 시도하세요.";

fn silent_command(program: &str) -> std::process::Command {
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(target_os = "linux")]
    if let Some(appdir) = std::env::var_os("APPDIR") {
        let appdir = PathBuf::from(appdir);
        for name in ["LD_LIBRARY_PATH", "PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"] {
            if let Some(val) = std::env::var_os(name) {
                let kept: Vec<PathBuf> = std::env::split_paths(&val)
                    .filter(|p| !p.starts_with(&appdir))
                    .collect();
                if kept.is_empty() {
                    cmd.env_remove(name);
                } else if let Ok(joined) = std::env::join_paths(kept) {
                    cmd.env(name, joined);
                }
            }
        }
        for name in ["PYTHONHOME", "PYTHONPATH"] {
            cmd.env_remove(name);
        }
    }
    cmd
}

#[derive(Serialize)]
struct LocalWazuhIdentity {
    client_id: Option<String>,
    agent_name: Option<String>,
    os: &'static str,
    keys_path: String,
}

#[derive(Deserialize)]
struct HttpProxyRequest {
    url: String,
    method: Option<String>,
    bearer_token: Option<String>,
    body: Option<String>,
    ca_pem: Option<String>,
}

#[derive(Serialize)]
struct HttpProxyResponse {
    status: u16,
    ok: bool,
    body: String,
    latency_ms: u64,
    error: Option<String>,
    /// The engine's enforcement mode (`x-withhuman-mode`), on the routes that carry it.
    mode: Option<String>,
}

#[derive(Deserialize)]
struct PgConnectParams {
    db_url: String,
    db_password: Option<String>,
    ca_pem: Option<String>,
}

#[derive(Serialize)]
struct PgTestResponse {
    ok: bool,
    latency_ms: u64,
    message: String,
    server_version: Option<String>,
    sessions_found: Option<i64>,
}

#[derive(Serialize)]
struct PgSessionRow {
    session_id: String,
    client_id: String,
    host: String,
    employee_name: String,
    department: String,
    agent: String,
    title: String,
    folder: String,
    engine_mode: String,
    created_at: i64,
    last_seen_at: i64,
}

#[derive(Serialize)]
struct PgCallRow {
    id: String,
    session_id: String,
    client_id: String,
    host: String,
    employee_name: String,
    seq: i64,
    at: i64,
    tool: String,
    action: String,
    target: String,
    verdict: String,
    engine_mode: String,
    rule: String,
    ran: bool,
}

#[derive(Serialize)]
struct PgSnapshotResponse {
    ok: bool,
    error: Option<String>,
    sessions: Vec<PgSessionRow>,
    calls: Vec<PgCallRow>,
}

#[derive(Serialize)]
struct PgDeviceRow {
    id: String,
    employee_name: String,
    department: String,
    email: String,
    host: String,
    os: String,
    serial: String,
    wazuh_agent_id: String,
    wazuh_status: String,
    wazuh_last_seen: i64,
    agent: Option<String>,
    hook_version: Option<String>,
    registered: bool,
    registered_at: Option<i64>,
    last_seen: Option<i64>,
    stopped_at: Option<i64>,
    stopped_by: Option<String>,
    stop_reason: Option<String>,
    stop_denied: i64,
    sessions_count: i64,
    calls_count: i64,
    deny_count: i64,
    review_count: i64,
}

#[derive(Serialize)]
struct PgDevicesResponse {
    ok: bool,
    error: Option<String>,
    devices: Vec<PgDeviceRow>,
    edr_active: i64,
    edr_total: i64,
}

#[derive(Serialize)]
struct PgMarksResponse {
    ok: bool,
    error: Option<String>,
    marks: HashMap<String, String>,
}

#[derive(Serialize)]
struct LocalHookStatus {
    kind: String,
    name: String,
    found: bool,
    per_folder: bool,
    per_profile: bool,
    installed: bool,
    config_path: Option<String>,
}

#[derive(Deserialize)]
struct HookConfigureParams {
    agent: String,
    server_url: String,
    user_key: Option<String>,
    folder: Option<String>,
    team: Option<String>,
    ca_pem: Option<String>,
    uninstall: bool,
}

#[derive(Serialize)]
struct HookConfigureResponse {
    ok: bool,
    message: String,
    /// Set when the run succeeded but something the user should fix was left undone.
    warning: Option<String>,
    hooks: Vec<LocalHookStatus>,
}

/// Reads the embedded Wazuh Agent `client.keys` file on Windows, macOS, or Linux.
#[tauri::command]
fn detect_wazuh_identity() -> LocalWazuhIdentity {
    let path: PathBuf = if cfg!(target_os = "windows") {
        PathBuf::from(r"C:\Program Files (x86)\ossec-agent\client.keys")
    } else if cfg!(target_os = "macos") {
        PathBuf::from("/Library/Ossec/etc/client.keys")
    } else {
        PathBuf::from("/var/ossec/etc/client.keys")
    };

    let mut client_id = None;
    let mut agent_name = None;

    if let Ok(content) = fs::read_to_string(&path) {
        if let Some(first_line) = content.lines().find(|l| !l.trim().is_empty()) {
            let mut parts = first_line.split_whitespace();
            if let Some(id) = parts.next() {
                client_id = Some(format!("wz-{id}"));
            }
            if let Some(name) = parts.next() {
                agent_name = Some(name.to_string());
            }
        }
    }

    LocalWazuhIdentity {
        client_id,
        agent_name,
        os: std::env::consts::OS,
        keys_path: path.display().to_string(),
    }
}

/// Native HTTPS request supporting custom self-signed `ca.pem` without browser CORS restrictions.
#[tauri::command]
async fn http_request(req: HttpProxyRequest) -> HttpProxyResponse {
    let start = Instant::now();
    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15));

    let resolved_ca = resolve_ca_pem(req.ca_pem.as_deref());
    if let Some(pem) = resolved_ca.as_deref() {
        match reqwest::Certificate::from_pem(pem.as_bytes()) {
            Ok(cert) => {
                builder = builder.add_root_certificate(cert);
            }
            Err(e) => {
                return HttpProxyResponse {
                    status: 0,
                    ok: false,
                    body: String::new(),
                    latency_ms: start.elapsed().as_millis() as u64,
                    error: Some(format!("CA PEM 파싱 실패: {e}")),
                    mode: None,
                };
            }
        }
    }

    let client = match builder.build() {
        Ok(c) => c,
        Err(e) => {
            return HttpProxyResponse {
                status: 0,
                ok: false,
                body: String::new(),
                latency_ms: start.elapsed().as_millis() as u64,
                error: Some(format!("HTTP 클라이언트 초기화 실패: {e}")),
                mode: None,
            };
        }
    };

    let method = req
        .method
        .as_deref()
        .unwrap_or("GET")
        .parse::<reqwest::Method>()
        .unwrap_or(reqwest::Method::GET);

    let mut r = client.request(method, &req.url);
    if let Some(token) = req.bearer_token.as_deref().filter(|s| !s.trim().is_empty()) {
        r = r.bearer_auth(token.trim());
    }
    if let Some(body) = req.body {
        r = r.header("Content-Type", "application/json").body(body);
    }

    match r.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let ok = resp.status().is_success();
            let mode = resp
                .headers()
                .get("x-withhuman-mode")
                .and_then(|v| v.to_str().ok())
                .map(|v| v.trim().to_ascii_lowercase())
                .filter(|v| !v.is_empty());
            let text = resp.text().await.unwrap_or_default();
            HttpProxyResponse {
                status,
                ok,
                body: text,
                latency_ms: start.elapsed().as_millis() as u64,
                error: None,
                mode,
            }
        }
        Err(e) => HttpProxyResponse {
            status: 0,
            ok: false,
            body: String::new(),
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
            mode: None,
        },
    }
}

/// The officer screens poll every few seconds: one connection is kept and handed out again
/// while it is open and the address, password and CA are the same, instead of a TLS handshake
/// and a new server backend on every poll.
static PG_CLIENT: std::sync::Mutex<Option<(String, std::sync::Arc<tokio_postgres::Client>)>> =
    std::sync::Mutex::new(None);

fn pg_cache_key(params: &PgConnectParams) -> String {
    format!(
        "{}\u{0}{}\u{0}{}",
        params.db_url,
        params.db_password.as_deref().unwrap_or(""),
        params.ca_pem.as_deref().unwrap_or("")
    )
}

async fn shared_pg(params: &PgConnectParams) -> Result<std::sync::Arc<tokio_postgres::Client>, String> {
    let key = pg_cache_key(params);
    if let Some(client) = PG_CLIENT.lock().ok().and_then(|g| {
        g.as_ref()
            .filter(|(k, c)| *k == key && !c.is_closed())
            .map(|(_, c)| c.clone())
    }) {
        return Ok(client);
    }
    let client = std::sync::Arc::new(connect_pg(params).await?);
    if let Ok(mut guard) = PG_CLIENT.lock() {
        *guard = Some((key, client.clone()));
    }
    Ok(client)
}

/// The error with its causes ("error connecting to server: No route to host"). On macOS a refused
/// or unreachable address on the company network is most often the Local Network privacy setting:
/// the app is blocked until it is allowed there, and the prompt shows only once.
fn pg_error_text(e: &tokio_postgres::Error) -> String {
    let mut text = e.to_string();
    let mut source = std::error::Error::source(e);
    while let Some(cause) = source {
        let line = cause.to_string();
        if !text.contains(&line) {
            text.push_str(": ");
            text.push_str(&line);
        }
        source = cause.source();
    }
    if cfg!(target_os = "macos")
        && (text.contains("os error 65") || text.contains("os error 51") || text.contains("No route to host"))
    {
        text.push_str(" (시스템 설정 › 개인정보 보호 및 보안 › 로컬 네트워크에서 WithHuman Enterprise 켜기)");
    }
    text
}

/// Opens the PostgreSQL connection. The address's `sslmode`/`sslrootcert` decide the encryption
/// (see `pg_tls`); a failed handshake is an error, never a retry without TLS.
async fn connect_pg(params: &PgConnectParams) -> Result<tokio_postgres::Client, String> {
    let address = pg_tls::Address::read(&params.db_url);
    let mut cfg: tokio_postgres::Config = address
        .url
        .parse()
        .map_err(|e| format!("DB 주소 형식 오류: {e}"))?;
    if let Some(pw) = params
        .db_password
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "••••••••")
    {
        cfg.password(pw);
    }
    let (ssl_mode, check) = address.plan(cfg.get_hosts(), cfg.get_hostaddrs())?;
    cfg.ssl_mode(ssl_mode);
    let host = cfg
        .get_hosts()
        .first()
        .map(|h| match h {
            tokio_postgres::config::Host::Tcp(n) => n.clone(),
            #[allow(unreachable_patterns)]
            _ => "localhost".to_string(),
        })
        .unwrap_or_default();

    if ssl_mode == tokio_postgres::config::SslMode::Disable {
        let (client, connection) = cfg
            .connect(tokio_postgres::NoTls)
            .await
            .map_err(|e| format!("PostgreSQL 연결 실패: {}", pg_error_text(&e)))?;
        tokio::spawn(async move {
            let _ = connection.await;
        });
        return Ok(client);
    }

    let resolved_ca = address.extra_ca(params.ca_pem.as_deref(), || resolve_ca_pem(None));
    let tls = address.connector(check, resolved_ca.as_deref())?;
    match cfg.connect(tls).await {
        Ok((client, connection)) => {
            tokio::spawn(async move {
                let _ = connection.await;
            });
            Ok(client)
        }
        Err(e) => Err(match pg_tls::trouble(&e, &host) {
            Some(why) => format!("PostgreSQL TLS 연결 실패: {why}"),
            None => format!("PostgreSQL 연결 실패: {}", pg_error_text(&e)),
        }),
    }
}

/// Tests direct PostgreSQL connectivity from the desktop binary (supports `ca.pem` TLS).
#[tauri::command]
async fn pg_test_connection(params: PgConnectParams) -> PgTestResponse {
    let start = Instant::now();
    let client = match connect_pg(&params).await {
        Ok(c) => c,
        Err(msg) => {
            return PgTestResponse {
                ok: false,
                latency_ms: start.elapsed().as_millis() as u64,
                message: msg,
                server_version: None,
                sessions_found: None,
            };
        }
    };

    let version: Option<String> = client
        .query_opt("SELECT version()", &[])
        .await
        .ok()
        .flatten()
        .map(|r| r.get::<_, String>(0));

    let sessions_found: Option<i64> = client
        .query_opt("SELECT COUNT(*)::bigint FROM sessions", &[])
        .await
        .ok()
        .flatten()
        .map(|r| r.get::<_, i64>(0));

    let latency_ms = start.elapsed().as_millis() as u64;
    let short_ver = version
        .as_deref()
        .and_then(|v| v.split_whitespace().take(2).collect::<Vec<_>>().join(" ").into());

    PgTestResponse {
        ok: true,
        latency_ms,
        message: format!(
            "PostgreSQL 연결 성공 · 세션 {}건",
            sessions_found.unwrap_or(0)
        ),
        server_version: short_ver,
        sessions_found,
    }
}

const SNAPSHOT_DAYS: i64 = 30;

/// Loads recent sessions and call verdicts directly from the WithHuman PostgreSQL schema.
#[tauri::command]
async fn pg_load_snapshot(params: PgConnectParams) -> PgSnapshotResponse {
    let client = match shared_pg(&params).await {
        Ok(c) => c,
        Err(e) => {
            return PgSnapshotResponse {
                ok: false,
                error: Some(e),
                sessions: vec![],
                calls: vec![],
            };
        }
    };

    // The screens count and chart the last 30 days (their longest period): every call of that
    // window, not the latest few hundred, or the counts stop growing after a busy hour. The
    // limits only guard the app against an unexpectedly large table. Engine times are in ms.
    let since: i64 = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
        - SNAPSHOT_DAYS * 86_400_000;

    // Load client metadata map (`clients` table)
    let mut client_map: HashMap<String, (String, String, String, String)> = HashMap::new();
    if let Ok(rows) = client
        .query(
            "SELECT client_id, COALESCE(hostname, client_id), COALESCE(user_email, os_user, client_id), COALESCE(team, '사내'), COALESCE(agent, 'claude-code') FROM clients",
            &[],
        )
        .await
    {
        for r in rows {
            let cid: String = r.get(0);
            let host: String = r.get(1);
            let user: String = r.get(2);
            let team: String = r.get(3);
            let agent: String = r.get(4);
            client_map.insert(cid, (host, user, team, agent));
        }
    }

    // Load recent sessions
    let mut sessions = Vec::new();
    if let Ok(rows) = client
        .query(
            "SELECT s.session_id,
                    COALESCE(MAX(n.client_id), s.client_id, 'unknown') AS client_id,
                    COALESCE(MAX(n.cwd), '') AS folder,
                    COALESCE(MAX(n.decision_mode), 'shadow') AS engine_mode,
                    COALESCE(s.created_at, MIN(n.observed_at), 0) AS created_at,
                    COALESCE(MAX(n.observed_at), s.created_at, 0) AS last_seen_at,
                    COALESCE(
                      (SELECT n2.intent FROM nodes n2 WHERE n2.session_id = s.session_id AND n2.intent IS NOT NULL AND n2.intent <> '' ORDER BY n2.seq ASC LIMIT 1),
                      s.session_id
                    ) AS title,
                    COALESCE(s.user_email, '') AS user_email
             FROM sessions s
             LEFT JOIN nodes n ON n.session_id = s.session_id
             GROUP BY s.session_id, s.client_id, s.user_email, s.created_at
             HAVING COALESCE(MAX(n.observed_at), s.created_at, 0) >= $1
             ORDER BY last_seen_at DESC
             LIMIT 5000",
            &[&since],
        )
        .await
    {
        for r in rows {
            let session_id: String = r.get(0);
            let client_id: String = r.get(1);
            let folder: String = r.get(2);
            let engine_mode: String = r.get(3);
            let created_at: i64 = r.get(4);
            let last_seen_at: i64 = r.get(5);
            let title: String = r.get(6);
            let user_email: String = r.get(7);

            let (host, emp, dept, agent) = client_map
                .get(&client_id)
                .cloned()
                .unwrap_or_else(|| (client_id.clone(), client_id.clone(), "사내".into(), "claude-code".into()));
            let emp = if !user_email.is_empty() { user_email } else { emp };

            sessions.push(PgSessionRow {
                session_id,
                client_id,
                host,
                employee_name: emp,
                department: dept,
                agent,
                title,
                folder,
                engine_mode,
                created_at,
                last_seen_at,
            });
        }
    }

    // Load recent tool calls from `nodes` where kind = 'Call'
    let mut calls = Vec::new();
    if let Ok(rows) = client
        .query(
            "SELECT session_id, seq, COALESCE(client_id, 'unknown'), COALESCE(decided_at, observed_at, 0),
                    COALESCE(substring(payload_json from '\"tool_name\":\"((?:[^\"\\\\]|\\\\.)*)\"'), event_name, 'Tool'),
                    COALESCE(decision_reason, intent, event_name, '호출'),
                    COALESCE(
                      substring(payload_json from '\"command\":\"((?:[^\"\\\\]|\\\\.)*)\"'),
                      substring(payload_json from '\"file_path\":\"((?:[^\"\\\\]|\\\\.)*)\"'),
                      substring(payload_json from '\"url\":\"((?:[^\"\\\\]|\\\\.)*)\"'),
                      substring(payload_json from '\"pattern\":\"((?:[^\"\\\\]|\\\\.)*)\"'),
                      payload_json,
                      ''
                    ),
                    COALESCE(LOWER(decision), 'allow'),
                    COALESCE(decision_mode, 'enforce'), COALESCE(decision_rule, '')
             FROM nodes
             WHERE kind = 'Call' AND observed_at >= $1
             ORDER BY COALESCE(decided_at, observed_at) DESC NULLS LAST
             LIMIT 50000",
            &[&since],
        )
        .await
    {
        for r in rows {
            let session_id: String = r.get(0);
            let seq: i64 = r.get(1);
            let client_id: String = r.get(2);
            let at: i64 = r.get(3);
            let tool: String = r.get(4);
            let action: String = r.get(5);
            let target: String = r.get(6);
            let verdict: String = r.get(7);
            let engine_mode: String = r.get(8);
            let rule: String = r.get(9);

            let (host, emp, _, _) = client_map
                .get(&client_id)
                .cloned()
                .unwrap_or_else(|| (client_id.clone(), client_id.clone(), "사내".into(), "claude-code".into()));

            let ran = verdict != "deny" || engine_mode != "enforce";

            calls.push(PgCallRow {
                id: format!("{session_id}:{seq}"),
                session_id,
                client_id,
                host,
                employee_name: emp,
                seq,
                at,
                tool,
                action,
                target,
                verdict,
                engine_mode,
                rule,
                ran,
            });
        }
    }

    PgSnapshotResponse {
        ok: true,
        error: None,
        sessions,
        calls,
    }
}

/// Loads real devices by combining `clients`, `edr_devices` (Wazuh), and session/call stats.
#[tauri::command]
async fn pg_load_devices(params: PgConnectParams) -> PgDevicesResponse {
    let client = match shared_pg(&params).await {
        Ok(c) => c,
        Err(e) => {
            return PgDevicesResponse {
                ok: false,
                error: Some(e),
                devices: vec![],
                edr_active: 0,
                edr_total: 0,
            };
        }
    };

    #[derive(Clone)]
    struct Edr {
        agent_id: String,
        name: String,
        os: String,
        status: String,
        serial: String,
        last_seen: i64,
    }

    let mut edr_list: Vec<Edr> = Vec::new();
    if let Ok(rows) = client
        .query(
            "SELECT agent_id, COALESCE(name, ''), COALESCE(os, ''), COALESCE(status, 'disconnected'),
                    COALESCE(serial, ''), COALESCE(last_seen, synced_at, 0)
             FROM edr_devices
             ORDER BY agent_id",
            &[],
        )
        .await
    {
        for r in rows {
            edr_list.push(Edr {
                agent_id: r.get(0),
                name: r.get(1),
                os: r.get(2),
                status: r.get(3),
                serial: r.get(4),
                last_seen: r.get(5),
            });
        }
    }
    let edr_total = edr_list.len() as i64;
    let edr_active = edr_list.iter().filter(|e| e.status == "active").count() as i64;

    // Session & call counts grouped by client_id
    let mut stats: HashMap<String, (i64, i64, i64, i64)> = HashMap::new();
    if let Ok(rows) = client
        .query(
            "SELECT s.client_id,
                    COUNT(DISTINCT s.session_id)::bigint,
                    COUNT(n.seq) FILTER (WHERE n.kind = 'Call')::bigint,
                    COUNT(n.seq) FILTER (WHERE n.kind = 'Call' AND n.decision = 'DENY')::bigint,
                    COUNT(n.seq) FILTER (WHERE n.kind = 'Call' AND n.decision = 'REVIEW')::bigint
             FROM sessions s
             LEFT JOIN nodes n ON n.session_id = s.session_id
             WHERE s.client_id IS NOT NULL
             GROUP BY s.client_id",
            &[],
        )
        .await
    {
        for r in rows {
            let cid: String = r.get(0);
            stats.insert(cid, (r.get(1), r.get(2), r.get(3), r.get(4)));
        }
    }

    let mut devices: Vec<PgDeviceRow> = Vec::new();
    let mut matched_edr: std::collections::HashSet<String> = std::collections::HashSet::new();

    if let Ok(rows) = client
        .query(
            "SELECT client_id, COALESCE(team, '사내'), COALESCE(hostname, client_id),
                    COALESCE(os, ''), COALESCE(os_user, ''), hook_version, agent,
                    COALESCE(NULLIF(owner_email, ''), user_email, os_user, client_id),
                    COALESCE(serial, ''), registered_at, last_seen,
                    stopped_at, stopped_by, stop_reason, COALESCE(stop_denied_count, 0)
             FROM clients
             ORDER BY GREATEST(COALESCE(last_seen, 0), COALESCE(updated_at, 0)) DESC, client_id",
            &[],
        )
        .await
    {
        for r in rows {
            let client_id: String = r.get(0);
            let team: String = r.get(1);
            let host: String = r.get(2);
            let os: String = r.get(3);
            let _os_user: String = r.get(4);
            let hook_version: Option<String> = r.get(5);
            let agent: Option<String> = r.get(6);
            let email: String = r.get(7);
            let serial: String = r.get(8);
            let registered_at: Option<i64> = r.get(9);
            let last_seen: Option<i64> = r.get(10);
            let stopped_at: Option<i64> = r.get(11);
            let stopped_by: Option<String> = r.get(12);
            let stop_reason: Option<String> = r.get(13);
            let stop_denied: i64 = r.get(14);

            // Match EDR by serial first, then hostname (same priority as generator/edr.rs)
            let edr = edr_list
                .iter()
                .find(|e| !serial.is_empty() && !e.serial.is_empty() && e.serial.eq_ignore_ascii_case(&serial))
                .or_else(|| {
                    edr_list
                        .iter()
                        .find(|e| !host.is_empty() && !e.name.is_empty() && e.name.eq_ignore_ascii_case(&host))
                });

            let (wazuh_agent_id, wazuh_status, wazuh_last_seen, edr_os) = if let Some(e) = edr {
                matched_edr.insert(e.agent_id.clone());
                (e.agent_id.clone(), e.status.clone(), e.last_seen, e.os.clone())
            } else {
                (String::new(), "never_connected".into(), 0, String::new())
            };

            let (sessions_count, calls_count, deny_count, review_count) =
                stats.get(&client_id).copied().unwrap_or((0, 0, 0, 0));
            let emp_name = email.split('@').next().unwrap_or(&email).to_string();

            devices.push(PgDeviceRow {
                id: client_id,
                employee_name: emp_name,
                department: team,
                email,
                host,
                os: if !os.is_empty() { os } else { edr_os },
                serial,
                wazuh_agent_id,
                wazuh_status,
                wazuh_last_seen,
                agent,
                hook_version,
                registered: true,
                registered_at,
                last_seen,
                stopped_at,
                stopped_by,
                stop_reason,
                stop_denied,
                sessions_count,
                calls_count,
                deny_count,
                review_count,
            });
        }
    }

    // Include Wazuh EDR devices not yet matched to any registered WithHuman client
    for e in edr_list {
        if matched_edr.contains(&e.agent_id) {
            continue;
        }
        devices.push(PgDeviceRow {
            id: format!("wz-{}", e.agent_id),
            employee_name: format!("미등록 ({})", e.name),
            department: "Wazuh".into(),
            email: String::new(),
            host: e.name,
            os: e.os,
            serial: e.serial,
            wazuh_agent_id: e.agent_id,
            wazuh_status: e.status,
            wazuh_last_seen: e.last_seen,
            agent: None,
            hook_version: None,
            registered: false,
            registered_at: None,
            last_seen: Some(e.last_seen),
            stopped_at: None,
            stopped_by: None,
            stop_reason: None,
            stop_denied: 0,
            sessions_count: 0,
            calls_count: 0,
            deny_count: 0,
            review_count: 0,
        });
    }

    PgDevicesResponse {
        ok: true,
        error: None,
        devices,
        edr_active,
        edr_total,
    }
}

/// Loads real session triage marks from `session_marks`.
#[tauri::command]
async fn pg_load_marks(params: PgConnectParams) -> PgMarksResponse {
    let client = match shared_pg(&params).await {
        Ok(c) => c,
        Err(e) => {
            return PgMarksResponse {
                ok: false,
                error: Some(e),
                marks: HashMap::new(),
            };
        }
    };
    let mut marks = HashMap::new();
    if let Ok(rows) = client
        .query("SELECT session_id, state FROM session_marks", &[])
        .await
    {
        for r in rows {
            marks.insert(r.get::<_, String>(0), r.get::<_, String>(1));
        }
    }
    PgMarksResponse {
        ok: true,
        error: None,
        marks,
    }
}

fn user_home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Whether the agent's settings file holds WithHuman hooks. In a JSON file with a `hooks` key
/// only that key counts: Claude's settings keep WITHHUMAN_KEY in `env` after its hooks are gone,
/// which read as still installed and turned the next "remove" into an install.
fn file_mentions_withhuman(path: &PathBuf) -> bool {
    let Ok(raw) = fs::read_to_string(path) else {
        return false;
    };
    let mentions = |text: &str| {
        let low = text.to_ascii_lowercase();
        low.contains("withhuman") || low.contains("/v1/hooks/")
    };
    match serde_json::from_str::<serde_json::Value>(&raw) {
        Ok(value) => match value.get("hooks") {
            Some(hooks) => mentions(&hooks.to_string()),
            None => mentions(&raw),
        },
        Err(_) => mentions(&raw),
    }
}

fn cli_on_path(bin: &str) -> bool {
    let probe = if cfg!(target_os = "windows") { "where" } else { "which" };
    silent_command(probe)
        .arg(bin)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn agent_folders_path() -> PathBuf {
    user_home_dir().join(".withhuman").join("agent-folders.json")
}

fn load_agent_folders() -> HashMap<String, String> {
    fs::read_to_string(agent_folders_path())
        .ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
        .unwrap_or_default()
}

fn save_agent_folder(agent: &str, folder: Option<&str>) {
    let mut map = load_agent_folders();
    match folder.map(str::trim).filter(|s| !s.is_empty()) {
        Some(f) => {
            map.insert(agent.to_string(), f.to_string());
        }
        None => {
            map.remove(agent);
        }
    }
    let path = agent_folders_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(&map) {
        let _ = fs::write(path, json);
    }
}

fn project_hook_file(kind: &str, folder: &str) -> Option<PathBuf> {
    let base = PathBuf::from(folder);
    match kind {
        "claude" => Some(base.join(".claude").join("settings.json")),
        "codex" => Some(base.join(".codex").join("hooks.json")),
        "cursor" => Some(base.join(".cursor").join("hooks.json")),
        "copilot" => Some(base.join(".github").join("hooks").join("withhuman-copilot.json")),
        "antigravity" => Some(base.join(".agents").join("hooks.json")),
        _ => None,
    }
}

fn run_silent_uninstall(python: &Python, script: &PathBuf, agent: &str, folder: Option<&str>) {
    let mut c = python.command();
    c.arg(script)
        .arg("--agent")
        .arg(agent)
        .arg("--no-persist")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    if let Some(f) = folder.map(str::trim).filter(|s| !s.is_empty()) {
        c.arg("--project").arg(f);
    } else if matches!(agent, "claude" | "codex" | "cursor" | "copilot" | "antigravity") {
        c.arg("--scope").arg("user");
    }
    c.arg("--uninstall");
    let _ = c.status();
}

fn scan_local_hooks() -> Vec<LocalHookStatus> {
    let home = user_home_dir();
    let saved_folders = load_agent_folders();
    let specs: [(&str, &str, &str, PathBuf, PathBuf, bool, bool); 7] = [
        (
            "claude",
            "Claude Code",
            "claude",
            home.join(".claude"),
            home.join(".claude").join("settings.json"),
            true,
            false,
        ),
        (
            "codex",
            "Codex",
            "codex",
            home.join(".codex"),
            home.join(".codex").join("hooks.json"),
            true,
            false,
        ),
        (
            "cursor",
            "Cursor",
            "cursor",
            home.join(".cursor"),
            home.join(".cursor").join("hooks.json"),
            true,
            false,
        ),
        (
            "copilot",
            "GitHub Copilot",
            "copilot",
            home.join(".copilot"),
            home.join(".copilot").join("hooks").join("withhuman-copilot.json"),
            true,
            false,
        ),
        (
            "antigravity",
            "Antigravity",
            "antigravity",
            home.join(".gemini"),
            home.join(".gemini").join("config").join("hooks.json"),
            true,
            false,
        ),
        (
            "hermes",
            "Hermes",
            "hermes",
            home.join(".hermes"),
            home.join(".hermes").join("plugins").join("withhuman"),
            false,
            true,
        ),
        (
            "openclaw",
            "OpenClaw",
            "openclaw",
            home.join(".openclaw"),
            home.join(".openclaw").join("withhuman-setup"),
            false,
            true,
        ),
    ];

    specs
        .into_iter()
        .map(|(kind, name, bin, dir, cfg, per_folder, per_profile)| {
            let found = dir.exists() || cfg.exists() || cli_on_path(bin);
            let proj_cfg = saved_folders
                .get(kind)
                .and_then(|f| project_hook_file(kind, f))
                .filter(|p| file_mentions_withhuman(p));
            let global_installed = if cfg.is_dir() {
                cfg.exists()
            } else {
                file_mentions_withhuman(&cfg)
            };
            let installed = proj_cfg.is_some() || global_installed;
            let active_cfg = proj_cfg.or_else(|| global_installed.then_some(cfg));
            LocalHookStatus {
                kind: kind.into(),
                name: name.into(),
                found,
                per_folder,
                per_profile,
                installed,
                config_path: active_cfg.map(|p| p.display().to_string()),
            }
        })
        .collect()
}

#[tauri::command]
fn detect_local_hooks() -> Vec<LocalHookStatus> {
    scan_local_hooks()
}

const EMBEDDED_CLIENT_FILES: &[(&str, &str)] = &[
    ("configure.py", include_str!("../embedded_client/configure.py")),
    ("settings.json", include_str!("../embedded_client/settings.json")),
    ("hooks/pre-tool-use.py", include_str!("../embedded_client/hooks/pre-tool-use.py")),
    ("hooks/withhuman_bridge.py", include_str!("../embedded_client/hooks/withhuman_bridge.py")),
    ("antigravity/antigravity_transcript.py", include_str!("../embedded_client/antigravity/antigravity_transcript.py")),
    ("antigravity/withhuman-hook.py", include_str!("../embedded_client/antigravity/withhuman-hook.py")),
    ("codex/codex_transcript.py", include_str!("../embedded_client/codex/codex_transcript.py")),
    ("codex/withhuman-hook.py", include_str!("../embedded_client/codex/withhuman-hook.py")),
    ("copilot/copilot_transcript.py", include_str!("../embedded_client/copilot/copilot_transcript.py")),
    ("copilot/withhuman-hook.py", include_str!("../embedded_client/copilot/withhuman-hook.py")),
    ("cursor/withhuman-hook.py", include_str!("../embedded_client/cursor/withhuman-hook.py")),
    ("hermes/plugin.yaml", include_str!("../embedded_client/hermes/plugin.yaml")),
    ("hermes/withhuman-hook.py", include_str!("../embedded_client/hermes/withhuman-hook.py")),
    ("hermes/__init__.py", include_str!("../embedded_client/hermes/__init__.py")),
    ("openclaw/index.js", include_str!("../embedded_client/openclaw/index.js")),
    ("openclaw/openclaw.plugin.json", include_str!("../embedded_client/openclaw/openclaw.plugin.json")),
    ("openclaw/package.json", include_str!("../embedded_client/openclaw/package.json")),
    ("openclaw/withhuman-hook.py", include_str!("../embedded_client/openclaw/withhuman-hook.py")),
];

fn extract_embedded_client() -> Option<PathBuf> {
    let base = user_home_dir().join(".withhuman").join("client");
    for (rel, content) in EMBEDDED_CLIENT_FILES {
        let dest = base.join(rel);
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::write(&dest, content).is_err() {
            return None;
        }
    }
    let cfg = base.join("configure.py");
    cfg.is_file().then_some(cfg)
}

fn find_configure_py() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("WITHHUMAN_CONFIGURE_PY") {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            return Some(pb);
        }
    }
    // Only the client built into this app (or an explicit override above): a checkout that
    // happens to sit beside the working directory is not the version this app was tested with.
    extract_embedded_client()
}

#[tauri::command]
async fn run_hook_configure(params: HookConfigureParams) -> HookConfigureResponse {
    tokio::task::spawn_blocking(move || run_hook_configure_sync(params))
        .await
        .unwrap_or_else(|e| HookConfigureResponse {
            ok: false,
            message: format!("훅 설치 작업 오류: {e}"),
            warning: None,
            hooks: scan_local_hooks(),
        })
}

/// How long one `configure.py` run may take. Hermes and OpenClaw install their plugin with the
/// agent's own CLI, which can take well over the half minute an earlier version allowed.
const HOOK_SETUP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(180);

/// The line configure.py prints when the hooks went in but the engine did not take the device:
/// the run still exits 0, so the app would otherwise report it as done.
fn registration_warning(output: &str) -> Option<String> {
    output
        .lines()
        .find(|l| l.contains("the device was not registered"))
        .map(|l| {
            let detail = l.trim().trim_start_matches("WARNING:").trim();
            format!("훅은 설치됐지만 서버에 기기를 등록하지 못했습니다. 서버 주소·키·인증서를 확인한 뒤 다시 설치하세요. ({detail})")
        })
}

fn run_hook_configure_sync(params: HookConfigureParams) -> HookConfigureResponse {
    let Some(script) = find_configure_py() else {
        return HookConfigureResponse {
            ok: false,
            message: "configure.py를 찾을 수 없습니다 (WITHHUMAN_CONFIGURE_PY 환경변수 확인).".into(),
            warning: None,
            hooks: scan_local_hooks(),
        };
    };

    let mut ca_path: Option<PathBuf> = None;
    let resolved_ca = resolve_ca_pem(params.ca_pem.as_deref());
    if let Some(pem) = resolved_ca.as_deref() {
        let dir = user_home_dir().join(".withhuman");
        let _ = fs::create_dir_all(&dir);
        let p = dir.join("ca.pem");
        if fs::write(&p, pem).is_ok() {
            // Do NOT set global SSL_CERT_FILE in HKCU\Environment: overriding OpenSSL's
            // default CA bundle globally breaks non-WithHuman HTTPS calls (Anthropic/OpenAI/etc.)
            // whenever a self-signed CA is used or the engine server is offline.
            // Instead, pre-tool-use.py / withhuman_bridge.py load ~/.withhuman/ca.pem directly
            // for engine traffic, and Claude's settings.json uses NODE_EXTRA_CA_CERTS (additive).
            ca_path = Some(p);
        }
    }

    let log_path = std::env::temp_dir().join(format!("wh-hook-cfg-{}.log", std::process::id()));
    let log_out = fs::File::create(&log_path);
    let log_err = log_out.as_ref().ok().and_then(|f| f.try_clone().ok());

    let Some(python) = find_python() else {
        return HookConfigureResponse {
            ok: false,
            message: NO_PYTHON.into(),
            warning: None,
            hooks: scan_local_hooks(),
        };
    };
    let python = &python;
    let prev_folder = load_agent_folders().get(&params.agent).cloned();
    let req_folder = params
        .folder
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    // Enforce exact scope switching so a specific folder ONLY hooks that folder,
    // and clearing the folder switches cleanly back to all folders (--scope user).
    if params.uninstall {
        if let Some(pf) = prev_folder.as_deref() {
            if req_folder != Some(pf) {
                run_silent_uninstall(python, &script, &params.agent, Some(pf));
            }
        }
        if req_folder.is_some() {
            run_silent_uninstall(python, &script, &params.agent, None);
        }
    } else if let Some(target_f) = req_folder {
        // Switching to a specific folder: remove any global (--scope user) hook and old folder hook first
        run_silent_uninstall(python, &script, &params.agent, None);
        if let Some(pf) = prev_folder.as_deref() {
            if pf != target_f {
                run_silent_uninstall(python, &script, &params.agent, Some(pf));
            }
        }
    } else if let Some(pf) = prev_folder.as_deref() {
        // Switching to all folders (--scope user): remove old project-scoped hook to avoid duplicate events
        run_silent_uninstall(python, &script, &params.agent, Some(pf));
    }

    let mut cmd = python.command();
    cmd.arg(&script)
        .arg("--agent")
        .arg(&params.agent)
        .stdin(std::process::Stdio::null());

    if let (Ok(out_f), Some(err_f)) = (log_out, log_err) {
        cmd.stdout(std::process::Stdio::from(out_f))
            .stderr(std::process::Stdio::from(err_f));
    } else {
        cmd.stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
    }

    if let Some(folder) = req_folder {
        cmd.arg("--project").arg(folder);
    } else if matches!(
        params.agent.as_str(),
        "claude" | "codex" | "cursor" | "copilot" | "antigravity"
    ) {
        cmd.arg("--scope").arg("user");
    }

    if params.uninstall {
        cmd.arg("--no-persist").arg("--uninstall");
    } else {
        cmd.arg("--server").arg(params.server_url.trim());
        if let Some(team) = params.team.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cmd.arg("--team").arg(team);
        }
        if let Some(key) = params.user_key.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--key").arg(key.trim());
            cmd.env("WITHHUMAN_KEY", key.trim());
        }
        // Claude's own hook for every folder lets calls through while the engine cannot be
        // reached, so a server that is down never stops the user's work. A folder's hook
        // always denies then (configure.py takes `allow` with --scope user only).
        if params.agent == "claude" && req_folder.is_none() {
            cmd.arg("--on-unreachable").arg("allow");
        }
    }

    if let Some(ca) = &ca_path {
        cmd.env("SSL_CERT_FILE", ca);
    }

    match cmd.spawn() {
        Ok(mut child) => {
            let deadline = Instant::now() + HOOK_SETUP_TIMEOUT;
            let status = loop {
                match child.try_wait() {
                    Ok(Some(st)) => break Some(st),
                    Ok(None) if Instant::now() < deadline => {
                        std::thread::sleep(std::time::Duration::from_millis(150));
                    }
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break None;
                    }
                }
            };
            let output_text = fs::read_to_string(&log_path).unwrap_or_default();
            let _ = fs::remove_file(&log_path);
            let trimmed = output_text.trim().to_string();
            let ok = status.map(|s| s.success()).unwrap_or(false);
            if ok {
                if params.uninstall {
                    save_agent_folder(&params.agent, None);
                } else {
                    save_agent_folder(&params.agent, req_folder);
                }
            }
            if ok && params.agent == "claude" {
                // A folder's .claude/settings.json is the repository's: a key written there
                // goes out with the next commit. Take back any an earlier version put there.
                if let Some(f) = req_folder.or(prev_folder.as_deref()) {
                    strip_withhuman_claude_env(&PathBuf::from(f).join(".claude").join("settings.json"));
                }
            }
            if ok && params.uninstall && params.agent == "claude" {
                // Without its hooks the key and CA in Claude's env serve nothing, and the hook
                // list would still read them as WithHuman's.
                strip_withhuman_claude_env(&user_home_dir().join(".claude").join("settings.json"));
            }
            if ok && !params.uninstall && params.agent == "claude" {
                // The key and CA go in the user's own settings even for a folder's hooks: the
                // folder's hooks read them from Claude's env, and the user's file never leaves
                // the machine.
                let settings_path = user_home_dir().join(".claude").join("settings.json");
                if let Ok(raw) = fs::read_to_string(&settings_path) {
                    if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) {
                        if let Some(obj) = val.as_object_mut() {
                            let env_obj = obj
                                .entry("env")
                                .or_insert_with(|| serde_json::json!({}));
                            if let Some(env_map) = env_obj.as_object_mut() {
                                if let Some(key) = params.user_key.as_deref().filter(|s| !s.trim().is_empty()) {
                                    env_map.insert("WITHHUMAN_KEY".into(), serde_json::json!(key.trim()));
                                }
                                if let Some(ca) = &ca_path {
                                    let ca_str = ca.to_string_lossy().replace('\\', "/");
                                    // Use NODE_EXTRA_CA_CERTS (additive) and remove any legacy SSL_CERT_FILE
                                    // override so Claude/Python/curl can still verify public TLS certs.
                                    env_map.remove("SSL_CERT_FILE");
                                    env_map.insert("NODE_EXTRA_CA_CERTS".into(), serde_json::json!(ca_str));
                                }
                            }
                            if let Ok(pretty) = serde_json::to_string_pretty(&val) {
                                let _ = fs::write(&settings_path, pretty);
                            }
                        }
                    }
                }
            }
            let warning = (ok && !params.uninstall)
                .then(|| registration_warning(&trimmed))
                .flatten();
            let msg = if ok {
                if trimmed.is_empty() { "완료".into() } else { trimmed }
            } else if status.is_none() {
                format!("훅 설치 시간이 초과되었습니다 ({}초).", HOOK_SETUP_TIMEOUT.as_secs())
            } else if !trimmed.is_empty() {
                trimmed
            } else {
                format!("configure.py 종료 코드 {:?}", status.and_then(|s| s.code()))
            };
            HookConfigureResponse {
                ok,
                message: msg,
                warning,
                hooks: scan_local_hooks(),
            }
        }
        Err(e) => {
            let _ = fs::remove_file(&log_path);
            HookConfigureResponse {
                ok: false,
                message: format!("Python 실행 실패 ({}): {e}", python.label()),
                warning: None,
                hooks: scan_local_hooks(),
            }
        }
    }
}

static ALLOW_CLOSE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn strip_withhuman_claude_env(settings_path: &std::path::Path) {
    let Ok(raw) = fs::read_to_string(settings_path) else {
        return;
    };
    let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return;
    };
    let Some(obj) = val.as_object_mut() else {
        return;
    };
    let mut changed = false;
    let mut env_now_empty = false;
    if let Some(env_map) = obj.get_mut("env").and_then(|v| v.as_object_mut()) {
        for key in [
            "WITHHUMAN_KEY",
            "WITHHUMAN_CLIENT_ID",
            "SSL_CERT_FILE",
            "NODE_EXTRA_CA_CERTS",
        ] {
            if env_map.remove(key).is_some() {
                changed = true;
            }
        }
        env_now_empty = env_map.is_empty();
    }
    if changed {
        if env_now_empty {
            obj.remove("env");
        }
        if let Ok(pretty) = serde_json::to_string_pretty(&val) {
            let _ = fs::write(settings_path, pretty);
        }
    }
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
fn strip_unix_shell_profile_text(raw: &str) -> (String, bool) {
    let mut changed = false;
    let mut kept = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        let is_wh_export = trimmed.starts_with("export WITHHUMAN_CLIENT_ID=")
            || trimmed.starts_with("export WITHHUMAN_KEY=")
            || ((trimmed.starts_with("export SSL_CERT_FILE=")
                || trimmed.starts_with("export NODE_EXTRA_CA_CERTS="))
                && trimmed.contains(".withhuman"));
        if is_wh_export {
            changed = true;
            continue;
        }
        kept.push(line);
    }
    if !changed {
        return (raw.to_string(), false);
    }
    let mut out = kept.join("\n");
    if raw.ends_with('\n') && !out.is_empty() {
        out.push('\n');
    }
    (out, true)
}

#[cfg(not(target_os = "windows"))]
fn strip_unix_shell_profiles(home: &std::path::Path) {
    for name in [".zshrc", ".bashrc", ".bash_profile", ".profile"] {
        let path = home.join(name);
        if let Ok(raw) = fs::read_to_string(&path) {
            let (updated, changed) = strip_unix_shell_profile_text(&raw);
            if changed {
                let _ = fs::write(&path, updated);
            }
        }
    }
}

fn cleanup_all_hooks_sync(clear_credentials: bool) {
    let home = user_home_dir();
    let saved_folders_map = load_agent_folders();
    let mut unique_folders: Vec<String> = Vec::new();
    for folder in saved_folders_map.values() {
        let trimmed = folder.trim();
        if !trimmed.is_empty() && !unique_folders.iter().any(|f| f == trimmed) {
            unique_folders.push(trimmed.to_string());
        }
    }

    if let (Some(script), Some(python)) = (find_configure_py(), find_python()) {
        let python = &python;
        let mut cmd = python.command();
        cmd.arg(&script)
            .arg("--reset")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        for folder in &unique_folders {
            cmd.arg(folder);
        }
        if let Ok(mut child) = cmd.spawn() {
            let deadline = Instant::now() + std::time::Duration::from_secs(20);
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if Instant::now() < deadline => {
                        std::thread::sleep(std::time::Duration::from_millis(120));
                    }
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                }
            }
        }

        // Also clean per-profile agents (Hermes / OpenClaw) if present
        if home.join(".hermes").join("plugins").join("withhuman").exists() {
            run_silent_uninstall(python, &script, "hermes", None);
        }
        if home.join(".openclaw").join("withhuman-setup").exists() {
            run_silent_uninstall(python, &script, "openclaw", None);
        }
    }

    // Remove WithHuman-managed env entries from Claude settings.json (user & saved projects)
    strip_withhuman_claude_env(&home.join(".claude").join("settings.json"));
    for folder in &unique_folders {
        strip_withhuman_claude_env(&PathBuf::from(folder).join(".claude").join("settings.json"));
    }

    // Clear saved per-agent folder tracking
    let _ = fs::remove_file(home.join(".withhuman").join("agent-folders.json"));

    if clear_credentials {
        let _ = fs::remove_file(home.join(".config").join("withhuman").join("key"));
        let _ = fs::remove_file(home.join(".withhuman").join("ca.pem"));
        let _ = fs::remove_file(app_secrets_path());
    }

    // Remove user-level persistent environment variables written by WithHuman
    #[cfg(target_os = "windows")]
    {
        for var in [
            "SSL_CERT_FILE",
            "NODE_EXTRA_CA_CERTS",
            "WITHHUMAN_KEY",
            "WITHHUMAN_CLIENT_ID",
        ] {
            let _ = silent_command("reg")
                .args(["delete", r"HKCU\Environment", "/v", var, "/f"])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
        // Broadcast WM_SETTINGCHANGE via .NET SetEnvironmentVariable so new shells see the removal
        let _ = silent_command("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "foreach ($v in @('SSL_CERT_FILE','NODE_EXTRA_CA_CERTS','WITHHUMAN_KEY','WITHHUMAN_CLIENT_ID')) { [Environment]::SetEnvironmentVariable($v, $null, 'User') }",
            ])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }

    #[cfg(not(target_os = "windows"))]
    {
        strip_unix_shell_profiles(&home);
    }
}

/// The app's own secrets (user key, admin token, DB password, Jev key), kept out of the web
/// view's localStorage in a file only the user can read.
fn app_secrets_path() -> PathBuf {
    user_home_dir().join(".withhuman").join("app-secrets.json")
}

#[tauri::command]
fn load_app_secrets() -> HashMap<String, String> {
    fs::read_to_string(app_secrets_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[tauri::command]
fn save_app_secrets(secrets: HashMap<String, String>) -> Result<(), String> {
    let path = app_secrets_path();
    let kept: HashMap<&String, &String> = secrets.iter().filter(|(_, v)| !v.is_empty()).collect();
    if kept.is_empty() {
        let _ = fs::remove_file(&path);
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string(&kept).map_err(|e| e.to_string())?;
    let temporary = path.with_extension("json.tmp");
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        file.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    }
    #[cfg(not(unix))]
    fs::write(&temporary, json).map_err(|e| e.to_string())?;
    fs::rename(&temporary, &path).map_err(|e| e.to_string())
}

/// Reads a CA certificate the user typed the path of (the file picker hands over the content
/// itself). `~` is the user's home.
#[tauri::command]
fn read_pem_file(path: String) -> Result<String, String> {
    let trimmed = path.trim().trim_matches('"');
    let full = match trimmed.strip_prefix("~") {
        Some(rest) => user_home_dir().join(rest.trim_start_matches(['/', '\\'])),
        None => PathBuf::from(trimmed),
    };
    let meta = fs::metadata(&full).map_err(|e| format!("{}: {e}", full.display()))?;
    if meta.len() > 1024 * 1024 {
        return Err(format!("{}: 인증서 파일이 너무 큽니다", full.display()));
    }
    let text = fs::read_to_string(&full).map_err(|e| format!("{}: {e}", full.display()))?;
    if !text.contains("-----BEGIN CERTIFICATE-----") {
        return Err(format!("{}: PEM 인증서가 아닙니다", full.display()));
    }
    Ok(text)
}

#[tauri::command]
async fn cleanup_all_local_setup(clear_credentials: bool) -> HookConfigureResponse {
    let res = tokio::task::spawn_blocking(move || {
        cleanup_all_hooks_sync(clear_credentials);
        HookConfigureResponse {
            ok: true,
            message: if clear_credentials {
                "모든 에이전트 훅, 환경변수, 저장된 키·인증서를 해제했습니다.".into()
            } else {
                "모든 에이전트 훅과 환경변수를 해제했습니다.".into()
            },
            warning: None,
            hooks: scan_local_hooks(),
        }
    })
    .await;
    res.unwrap_or_else(|e| HookConfigureResponse {
        ok: false,
        message: format!("일괄 해제 오류: {e}"),
        warning: None,
        hooks: scan_local_hooks(),
    })
}

#[tauri::command]
async fn exit_app(app: tauri::AppHandle, cleanup_hooks: bool, clear_credentials: Option<bool>) {
    if cleanup_hooks {
        let clear_creds = clear_credentials.unwrap_or(false);
        let _ = tokio::task::spawn_blocking(move || cleanup_all_hooks_sync(clear_creds)).await;
    }
    ALLOW_CLOSE.store(true, std::sync::atomic::Ordering::SeqCst);
    app.exit(0);
}

fn main() {
    use tauri::Manager;
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !ALLOW_CLOSE.load(std::sync::atomic::Ordering::SeqCst) {
                    api.prevent_close();
                    if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                        let _ = wv.eval(
                            "window.dispatchEvent(new CustomEvent('withhuman-close-requested'));",
                        );
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            detect_wazuh_identity,
            http_request,
            pg_test_connection,
            pg_load_snapshot,
            pg_load_devices,
            pg_load_marks,
            detect_local_hooks,
            run_hook_configure,
            cleanup_all_local_setup,
            load_app_secrets,
            save_app_secrets,
            read_pem_file,
            exit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running WithHuman Enterprise");
}

#[cfg(test)]
mod cleanup_tests {
    use super::*;

    #[test]
    fn strips_only_withhuman_env_from_claude_settings() {
        let dir = std::env::temp_dir().join(format!("wh-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"theme":"dark","env":{"WITHHUMAN_KEY":"whk_123","SSL_CERT_FILE":"/tmp/ca.pem","NODE_EXTRA_CA_CERTS":"/tmp/ca.pem","CUSTOM_VAR":"keep"}}"#,
        )
        .unwrap();
        strip_withhuman_claude_env(&path);
        let out: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(out["theme"], "dark");
        assert_eq!(out["env"]["CUSTOM_VAR"], "keep");
        assert!(out["env"].get("WITHHUMAN_KEY").is_none());
        assert!(out["env"].get("SSL_CERT_FILE").is_none());
        assert!(out["env"].get("NODE_EXTRA_CA_CERTS").is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn removes_empty_env_object_from_claude_settings() {
        let dir = std::env::temp_dir().join(format!("wh-test-empty-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"hooks":{},"env":{"WITHHUMAN_KEY":"whk_123","SSL_CERT_FILE":"/tmp/ca.pem"}}"#,
        )
        .unwrap();
        strip_withhuman_claude_env(&path);
        let out: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert!(out.get("env").is_none());
        assert!(out.get("hooks").is_some());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn claude_env_alone_is_not_an_installed_hook() {
        let dir = std::env::temp_dir().join(format!("wh-test-detect-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"env":{"WITHHUMAN_KEY":"whk_1"},"hooks":{}}"#).unwrap();
        assert!(!file_mentions_withhuman(&path));
        fs::write(
            &path,
            r#"{"env":{"WITHHUMAN_KEY":"whk_1"},"hooks":{"Stop":[{"hooks":[{"type":"http","url":"https://srv:8080/v1/hooks/Stop"}]}]}}"#,
        )
        .unwrap();
        assert!(file_mentions_withhuman(&path));
        fs::write(&path, "# not json, withhuman hook").unwrap();
        assert!(file_mentions_withhuman(&path));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unregistered_device_is_a_warning() {
        let out = "WithHuman hooks written\nWARNING: the device was not registered: HTTP 401. The hooks are installed; run this setup again to register.";
        let warning = registration_warning(out).expect("warning");
        assert!(warning.contains("HTTP 401"));
        assert!(registration_warning("Device registered with https://srv:8080").is_none());
    }

    #[test]
    fn strips_withhuman_exports_from_unix_shell_profile() {
        let sample = "export PATH=\"$HOME/bin:$PATH\"\nexport WITHHUMAN_CLIENT_ID=\"dev/abc\"\nexport WITHHUMAN_KEY=\"whk_123\"\nexport SSL_CERT_FILE=\"/Users/a/.withhuman/ca.pem\"\nexport SSL_CERT_FILE=\"/etc/ssl/custom.pem\"\n";
        let (out, changed) = strip_unix_shell_profile_text(sample);
        assert!(changed);
        assert!(out.contains("export PATH=\"$HOME/bin:$PATH\""));
        assert!(out.contains("export SSL_CERT_FILE=\"/etc/ssl/custom.pem\""));
        assert!(!out.contains("WITHHUMAN_CLIENT_ID"));
        assert!(!out.contains("WITHHUMAN_KEY"));
        assert!(!out.contains(".withhuman/ca.pem"));
    }
}
