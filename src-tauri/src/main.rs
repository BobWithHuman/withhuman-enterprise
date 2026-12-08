#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rustls::{ClientConfig, RootCertStore};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::BufReader;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::time::Instant;
use tokio_postgres::NoTls;
use tokio_postgres_rustls::MakeRustlsConnect;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn resolve_ca_pem(provided: Option<&str>) -> Option<String> {
    if let Some(p) = provided.filter(|s| !s.trim().is_empty()) {
        return Some(p.to_string());
    }
    let default_ca = user_home_dir().join(".withhuman").join("ca.pem");
    fs::read_to_string(default_ca).ok().filter(|s| !s.trim().is_empty())
}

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
    ca_pem: Option<String>,
    uninstall: bool,
}

#[derive(Serialize)]
struct HookConfigureResponse {
    ok: bool,
    message: String,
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
            let text = resp.text().await.unwrap_or_default();
            HttpProxyResponse {
                status,
                ok,
                body: text,
                latency_ms: start.elapsed().as_millis() as u64,
                error: None,
            }
        }
        Err(e) => HttpProxyResponse {
            status: 0,
            ok: false,
            body: String::new(),
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

fn build_pg_config(db_url: &str, db_password: Option<&str>) -> Result<tokio_postgres::Config, String> {
    let mut cfg: tokio_postgres::Config = db_url
        .trim()
        .parse()
        .map_err(|e| format!("DB 주소 형식 오류: {e}"))?;
    if let Some(pw) = db_password.filter(|s| !s.is_empty() && *s != "••••••••") {
        cfg.password(pw);
    }
    Ok(cfg)
}

fn build_rustls_connector(ca_pem: Option<&str>) -> Result<MakeRustlsConnect, String> {
    let mut root_store = RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    // Load OS trust store (Windows certutil Root, macOS Keychain, Linux ca-certificates)
    let native = rustls_native_certs::load_native_certs();
    for cert in native.certs {
        let _ = root_store.add(cert);
    }

    let resolved_ca = resolve_ca_pem(ca_pem);
    if let Some(pem) = resolved_ca.as_deref() {
        let mut reader = BufReader::new(pem.as_bytes());
        let certs = rustls_pemfile::certs(&mut reader)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("CA PEM 읽기 오류: {e}"))?;
        for cert in certs {
            root_store
                .add(cert)
                .map_err(|e| format!("CA 인증서 추가 오류: {e}"))?;
        }
    }

    let tls_config = ClientConfig::builder()
        .with_root_certificates(root_store)
        .with_no_client_auth();
    Ok(MakeRustlsConnect::new(tls_config))
}

async fn connect_pg(params: &PgConnectParams) -> Result<tokio_postgres::Client, String> {
    let cfg = build_pg_config(&params.db_url, params.db_password.as_deref())?;
    let wants_no_tls = params.db_url.contains("sslmode=disable");

    if wants_no_tls {
        let (client, connection) = cfg
            .connect(NoTls)
            .await
            .map_err(|e| format!("PostgreSQL 연결 실패: {e}"))?;
        tokio::spawn(async move {
            let _ = connection.await;
        });
        Ok(client)
    } else {
        let tls = build_rustls_connector(params.ca_pem.as_deref())?;
        match cfg.connect(tls).await {
            Ok((client, connection)) => {
                tokio::spawn(async move {
                    let _ = connection.await;
                });
                Ok(client)
            }
            Err(tls_err) => {
                if params.db_url.contains("sslmode=require") || params.db_url.contains("sslmode=verify") {
                    return Err(format!("PostgreSQL TLS 연결 실패: {tls_err}"));
                }
                let (client, connection) = cfg
                    .connect(NoTls)
                    .await
                    .map_err(|e| format!("PostgreSQL 연결 실패: {e} (TLS 오류: {tls_err})"))?;
                tokio::spawn(async move {
                    let _ = connection.await;
                });
                Ok(client)
            }
        }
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

/// Loads recent sessions and call verdicts directly from the WithHuman PostgreSQL schema.
#[tauri::command]
async fn pg_load_snapshot(params: PgConnectParams) -> PgSnapshotResponse {
    let client = match connect_pg(&params).await {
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
             ORDER BY last_seen_at DESC
             LIMIT 100",
            &[],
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
             WHERE kind = 'Call'
             ORDER BY COALESCE(decided_at, observed_at) DESC NULLS LAST
             LIMIT 400",
            &[],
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
    let client = match connect_pg(&params).await {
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
    let client = match connect_pg(&params).await {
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

fn file_mentions_withhuman(path: &PathBuf) -> bool {
    fs::read_to_string(path)
        .map(|s| {
            let low = s.to_ascii_lowercase();
            low.contains("withhuman")
        })
        .unwrap_or(false)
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

fn run_silent_uninstall(python: &str, script: &PathBuf, agent: &str, folder: Option<&str>) {
    let mut c = silent_command(python);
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
    let candidates = [
        PathBuf::from(r"C:\WithHuman\withhuman-server\deploy\client\configure.py"),
        PathBuf::from(r"C:\WithHuman\withhuman-core\deploy\client\configure.py"),
        PathBuf::from("../withhuman-server/deploy/client/configure.py"),
        PathBuf::from("../withhuman-core/deploy/client/configure.py"),
    ];
    if let Some(found) = candidates.into_iter().find(|p| p.is_file()) {
        return Some(found);
    }
    extract_embedded_client()
}

#[tauri::command]
async fn run_hook_configure(params: HookConfigureParams) -> HookConfigureResponse {
    tokio::task::spawn_blocking(move || run_hook_configure_sync(params))
        .await
        .unwrap_or_else(|e| HookConfigureResponse {
            ok: false,
            message: format!("훅 설치 작업 오류: {e}"),
            hooks: scan_local_hooks(),
        })
}

fn run_hook_configure_sync(params: HookConfigureParams) -> HookConfigureResponse {
    let Some(script) = find_configure_py() else {
        return HookConfigureResponse {
            ok: false,
            message: "configure.py를 찾을 수 없습니다 (WITHHUMAN_CONFIGURE_PY 환경변수 확인).".into(),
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
            #[cfg(target_os = "windows")]
            {
                let _ = silent_command("reg")
                    .args(["add", r"HKCU\Environment", "/v", "SSL_CERT_FILE", "/t", "REG_SZ", "/d"])
                    .arg(&p)
                    .arg("/f")
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status();
            }
            ca_path = Some(p);
        }
    }

    let log_path = std::env::temp_dir().join(format!("wh-hook-cfg-{}.log", std::process::id()));
    let log_out = fs::File::create(&log_path);
    let log_err = log_out.as_ref().ok().and_then(|f| f.try_clone().ok());

    let python = if cfg!(target_os = "windows") { "python" } else { "python3" };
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

    let mut cmd = silent_command(python);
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
        if let Some(key) = params.user_key.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--key").arg(key.trim());
            cmd.env("WITHHUMAN_KEY", key.trim());
        }
    }

    if let Some(ca) = &ca_path {
        cmd.env("SSL_CERT_FILE", ca);
    }

    match cmd.spawn() {
        Ok(mut child) => {
            let deadline = Instant::now() + std::time::Duration::from_secs(25);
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
            if ok && !params.uninstall && params.agent == "claude" {
                let settings_path = match req_folder {
                    Some(f) => PathBuf::from(f).join(".claude").join("settings.json"),
                    None => user_home_dir().join(".claude").join("settings.json"),
                };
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
                                    env_map.insert("SSL_CERT_FILE".into(), serde_json::json!(ca_str));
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
            let msg = if ok {
                if trimmed.is_empty() { "완료".into() } else { trimmed }
            } else if status.is_none() {
                "훅 설치 시간이 초과되었습니다 (25초).".into()
            } else if !trimmed.is_empty() {
                trimmed
            } else {
                format!("configure.py 종료 코드 {:?}", status.and_then(|s| s.code()))
            };
            HookConfigureResponse {
                ok,
                message: msg,
                hooks: scan_local_hooks(),
            }
        }
        Err(e) => {
            let _ = fs::remove_file(&log_path);
            HookConfigureResponse {
                ok: false,
                message: format!("Python 실행 실패: {e}"),
                hooks: scan_local_hooks(),
            }
        }
    }
}

fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            detect_wazuh_identity,
            http_request,
            pg_test_connection,
            pg_load_snapshot,
            pg_load_devices,
            pg_load_marks,
            detect_local_hooks,
            run_hook_configure
        ])
        .run(tauri::generate_context!())
        .expect("error while running WithHuman Enterprise");
}
