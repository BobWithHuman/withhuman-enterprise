#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rustls::{ClientConfig, RootCertStore};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::BufReader;
use std::path::PathBuf;
use std::time::Instant;
use tokio_postgres::NoTls;
use tokio_postgres_rustls::MakeRustlsConnect;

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
        .timeout(std::time::Duration::from_secs(12));

    if let Some(pem) = req.ca_pem.as_deref().filter(|s| !s.trim().is_empty()) {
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

    if let Some(pem) = ca_pem.filter(|s| !s.trim().is_empty()) {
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
                    COALESCE(s.client_id, MAX(n.client_id), 'unknown') AS client_id,
                    COALESCE(MAX(n.cwd), '') AS folder,
                    COALESCE(MAX(n.decision_mode), 'enforce') AS engine_mode,
                    COALESCE(s.created_at, MIN(n.observed_at), 0) AS created_at,
                    COALESCE(MAX(n.observed_at), s.created_at, 0) AS last_seen_at,
                    COALESCE(
                      (SELECT n2.intent FROM nodes n2 WHERE n2.session_id = s.session_id AND n2.intent IS NOT NULL AND n2.intent <> '' ORDER BY n2.seq ASC LIMIT 1),
                      s.session_id
                    ) AS title
             FROM sessions s
             LEFT JOIN nodes n ON n.session_id = s.session_id
             GROUP BY s.session_id, s.client_id, s.created_at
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

            let (host, emp, dept, agent) = client_map
                .get(&client_id)
                .cloned()
                .unwrap_or_else(|| (client_id.clone(), client_id.clone(), "사내".into(), "claude-code".into()));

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

fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            detect_wazuh_identity,
            http_request,
            pg_test_connection,
            pg_load_snapshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running WithHuman Enterprise");
}
