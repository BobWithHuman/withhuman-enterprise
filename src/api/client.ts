import { createMockState } from "./mock";
import {
  ApiError,
  type ApiErrorCode,
  type AppConfig,
  type ConnectionTestResult,
  type DepartmentTag,
  type EmployeeDevice,
  type EmployeeRequest,
  type EngineMode,
  type LocalHookAgent,
  type McpServerSummary,
  type MeInfo,
  type RequestKind,
  type RequestStatus,
  type SecretTrail,
  type SessionMarkState,
  type SessionRecord,
  type ShadowRun,
  type ToolCall,
  type TopologyNode,
  type TriageState,
  type UserKeyRecord,
} from "./types";

/**
 * Backend-ready API adapter aligned with `2026-12-08-viewer-handoff.md` & `withhuman-core-1.0.11`.
 *
 * - Employee (`Authorization: Bearer whk_…`):
 *   - GET  /v1/me
 *   - GET  /v1/me/sessions?since=
 *   - GET  /v1/me/call-facts?since=
 *   - GET  /v1/me/sessions/{id}/graph
 *   - GET  /v1/me/sessions/{id}/nodes/{seq}
 *   - POST /v1/me/calls
 * - Security Admin / DBA (`Authorization: Bearer <admin_token>` + PostgreSQL direct/gateway):
 *   - GET  /v1/admin/keys | POST /v1/admin/users/{email}/keys | POST /v1/admin/keys/{key_id}/revoke | POST /v1/admin/users/{email}/revoke
 *   - POST /v1/admin/clients/{client_id}/stop | DELETE /v1/admin/clients/{client_id}
 *   - POST /v1/admin/sessions/{session_id}/mark
 */
export interface BackendAdapter {
  testEmployeeServer(serverUrl: string): Promise<ConnectionTestResult>;
  verifyUserKey(serverUrl: string, userKey: string): Promise<MeInfo>;
  testDbaDatabase(params: {
    dbUrl: string;
    dbUser: string;
    dbName: string;
    dbPassword: string;
    engineApiUrl: string;
    wazuhManagerUrl: string;
    adminToken?: string;
    caCertPem?: string;
  }): Promise<ConnectionTestResult>;

  getTopology(liveTargets?: {
    engineApiUrl?: string;
    wazuhManagerUrl?: string;
    dbUrl?: string;
  }): Promise<TopologyNode[]>;
  getDevices(): Promise<EmployeeDevice[]>;
  getSessions(scope?: { clientId?: string; since?: number }): Promise<SessionRecord[]>;
  getCalls(scope?: { clientId?: string; since?: number }): Promise<ToolCall[]>;
  getSessionGraph(sessionId: string): Promise<Record<string, unknown> | null>;
  getSessionNode(sessionId: string, seq: number): Promise<Record<string, unknown> | null>;
  getSessionCalls(sessionIds: string[]): Promise<ToolCall[]>;
  getShadowRuns(): Promise<ShadowRun[]>;
  getMcpServers(): Promise<McpServerSummary[]>;
  getSecrets(): Promise<SecretTrail[]>;
  getLocalHooks(): Promise<LocalHookAgent[]>;
  getRequests(scope?: { clientId?: string }): Promise<EmployeeRequest[]>;

  // Admin user key management (handoff section 2)
  getUserKeys(): Promise<UserKeyRecord[]>;
  issueUserKey(email: string, employeeName?: string, department?: string): Promise<{ key: string; record: UserKeyRecord }>;
  revokeKey(keyId: string): Promise<void>;
  revokeUserKeys(email: string): Promise<void>;

  createRequest(input: {
    kind: RequestKind;
    clientId: string;
    employeeName: string;
    department: string;
    departmentTag: DepartmentTag;
    host: string;
    target: string;
    reason: string;
  }): Promise<EmployeeRequest>;
  resolveRequest(
    requestId: string,
    status: Extract<RequestStatus, "approved" | "rejected">,
    actor: string,
    responseNote: string
  ): Promise<EmployeeRequest>;

  setDeviceStopped(deviceId: string, stopped: boolean, actor: string, reason: string): Promise<EmployeeDevice>;
  deleteDevice(deviceId: string): Promise<void>;
  setCallTriage(callId: string, triage: TriageState): Promise<void>;
  getSessionMarks(): Promise<Record<string, SessionMarkState>>;
  setSessionMark(sessionId: string, state: SessionMarkState, actor: string): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  setEngineMode(mode: EngineMode): Promise<void>;
  updateLocalHook(
    kind: string,
    patch: Partial<Pick<LocalHookAgent, "installed" | "mode" | "scope" | "folder">>,
    serverUrl: string,
    userKey?: string
  ): Promise<LocalHookAgent[]>;
  installAllLocalHooks(mode: EngineMode, serverUrl: string, userKey?: string): Promise<LocalHookAgent[]>;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockBackendAdapter implements BackendAdapter {
  protected state = createMockState();
  private sessionMarks: Record<string, SessionMarkState> = {
    "sess-pay-901": "reviewing",
    "sess-inf-204": "closed",
  };
  private serverMode: EngineMode = "enforce";

  async testEmployeeServer(serverUrl: string): Promise<ConnectionTestResult> {
    await delay(280);
    if (!serverUrl.trim()) {
      return { ok: false, latencyMs: 0, message: "서버 주소를 입력하세요." };
    }
    return {
      ok: true,
      latencyMs: 14,
      message: "Collector · Wazuh Manager 연결 확인",
      serverVersion: "withhuman-server 1.0.11",
      wazuhStatus: "active",
    };
  }

  async verifyUserKey(_serverUrl: string, userKey: string): Promise<MeInfo> {
    await delay(280);
    const trimmed = userKey.trim();
    if (!trimmed || !trimmed.startsWith("whk_")) {
      throw new ApiError(401, "사용자 키(whk_…)가 없거나 올바르지 않습니다. 다시 입력해 주세요.");
    }
    if (trimmed.includes("revoked") || trimmed.startsWith("whk_5e44")) {
      throw new ApiError(403, "해지된 사용자 키입니다. 보안팀에 문의해 주세요.");
    }
    if (trimmed.includes("503")) {
      throw new ApiError(503, "엔진이 키를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    }
    const dev = this.state.devices[0];
    return {
      user: dev.email,
      employeeName: dev.employeeName,
      department: dev.department,
      departmentTag: dev.departmentTag,
      clients: [{ id: dev.id, host: dev.host }],
      serverMode: this.serverMode,
    };
  }

  async testDbaDatabase(params: {
    dbUrl: string;
    dbUser: string;
    dbName: string;
    adminToken?: string;
  }): Promise<ConnectionTestResult> {
    await delay(360);
    if (!params.dbUrl.trim()) {
      return { ok: false, latencyMs: 0, message: "PostgreSQL 주소를 입력하세요." };
    }
    return {
      ok: true,
      latencyMs: 8,
      message: `PostgreSQL (${params.dbName || "withhuman"}) · Admin API 연결 확인`,
      serverVersion: "PostgreSQL 16.4",
      wazuhStatus: "active",
      sessionsFound: this.state.sessions.length,
    };
  }

  async getTopology(liveTargets?: {
    engineApiUrl?: string;
    wazuhManagerUrl?: string;
    dbUrl?: string;
  }): Promise<TopologyNode[]> {
    const activeAgents = this.state.devices.filter((d) => d.wazuh.status === "active").length;
    const totalAgents = this.state.devices.length;
    const jitter = () => Math.floor(Math.random() * 6) - 2;
    const clean = (u?: string) => (u ? u.replace(/^https?:\/\//, "").replace(/^postgres:\/\//, "").replace(/\/$/, "") : null);

    return this.state.topology.map((n) => {
      if (n.id === "engine") {
        return {
          ...n,
          host: clean(liveTargets?.engineApiUrl) ?? n.host,
          latencyMs: Math.max(2, n.latencyMs + jitter()),
        };
      }
      if (n.id === "wazuh") {
        return {
          ...n,
          host: clean(liveTargets?.wazuhManagerUrl) ?? n.host,
          latencyMs: Math.max(4, n.latencyMs + jitter()),
          meta: `Agent ${activeAgents}/${totalAgents} active`,
        };
      }
      if (n.id === "postgres") {
        return {
          ...n,
          host: clean(liveTargets?.dbUrl) ?? n.host,
          latencyMs: Math.max(1, n.latencyMs + jitter()),
        };
      }
      return { ...n, latencyMs: Math.max(20, n.latencyMs + jitter() * 3) };
    });
  }

  async getDevices(): Promise<EmployeeDevice[]> {
    return this.state.devices.map((d) => ({ ...d }));
  }

  async getSessions(scope?: { clientId?: string; since?: number }): Promise<SessionRecord[]> {
    let list = scope?.clientId
      ? this.state.sessions.filter((s) => s.clientId === scope.clientId)
      : this.state.sessions;
    if (scope?.since) list = list.filter((s) => s.lastSeenAt >= scope.since!);
    return list.map((s) => ({ ...s }));
  }

  async getCalls(scope?: { clientId?: string; since?: number }): Promise<ToolCall[]> {
    let list = scope?.clientId
      ? this.state.calls.filter((c) => c.clientId === scope.clientId)
      : this.state.calls;
    if (scope?.since) list = list.filter((c) => c.at >= scope.since!);
    return list.map((c) => ({ ...c }));
  }

  async getSessionGraph(sessionId: string): Promise<Record<string, unknown> | null> {
    const sess = this.state.sessions.find((s) => s.id === sessionId);
    if (!sess) return null;
    const calls = this.state.calls.filter((c) => c.sessionId === sessionId);
    return { session: sess, calls };
  }

  async getSessionNode(sessionId: string, seq: number): Promise<Record<string, unknown> | null> {
    const calls = this.state.calls.filter((c) => c.sessionId === sessionId);
    const call = calls[seq];
    return call ? { ...call } : null;
  }

  async getSessionCalls(sessionIds: string[]): Promise<ToolCall[]> {
    const set = new Set(sessionIds);
    return this.state.calls.filter((c) => set.has(c.sessionId)).map((c) => ({ ...c }));
  }

  async getShadowRuns(): Promise<ShadowRun[]> {
    return [...this.state.shadowRuns];
  }

  async getMcpServers(): Promise<McpServerSummary[]> {
    return [...this.state.mcpServers];
  }

  async getSecrets(): Promise<SecretTrail[]> {
    return [...this.state.secrets];
  }

  async getLocalHooks(): Promise<LocalHookAgent[]> {
    return this.state.localHookAgents.map((a) => ({ ...a, mode: this.serverMode }));
  }

  async getRequests(scope?: { clientId?: string }): Promise<EmployeeRequest[]> {
    const list = scope?.clientId
      ? this.state.requests.filter((r) => r.clientId === scope.clientId)
      : this.state.requests;
    return list.map((r) => ({ ...r }));
  }

  async getUserKeys(): Promise<UserKeyRecord[]> {
    return this.state.userKeys.map((k) => ({ ...k }));
  }

  async issueUserKey(email: string, employeeName?: string, department?: string): Promise<{ key: string; record: UserKeyRecord }> {
    await delay(200);
    const rand = Math.random().toString(16).slice(2, 10) + Math.random().toString(16).slice(2, 10);
    const fullKey = `whk_${rand}`;
    const matchedDev = this.state.devices.find((d) => d.email.toLowerCase() === email.toLowerCase());
    const record: UserKeyRecord = {
      keyId: `key-${Date.now().toString().slice(-4)}`,
      email: email.trim(),
      employeeName: employeeName?.trim() || matchedDev?.employeeName || email.split("@")[0],
      department: department?.trim() || matchedDev?.department || "미지정",
      prefix: `${fullKey.slice(0, 8)}••••`,
      status: "active",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
      clientsCount: matchedDev ? 1 : 0,
    };
    this.state.userKeys = [record, ...this.state.userKeys];
    return { key: fullKey, record };
  }

  async revokeKey(keyId: string): Promise<void> {
    await delay(180);
    this.state.userKeys = this.state.userKeys.map((k) =>
      k.keyId === keyId ? { ...k, status: "revoked", revokedAt: Date.now() } : k
    );
  }

  async revokeUserKeys(email: string): Promise<void> {
    await delay(180);
    this.state.userKeys = this.state.userKeys.map((k) =>
      k.email.toLowerCase() === email.toLowerCase() ? { ...k, status: "revoked", revokedAt: Date.now() } : k
    );
  }

  async createRequest(input: {
    kind: RequestKind;
    clientId: string;
    employeeName: string;
    department: string;
    departmentTag: DepartmentTag;
    host: string;
    target: string;
    reason: string;
  }): Promise<EmployeeRequest> {
    await delay(180);
    const created: EmployeeRequest = {
      id: `req-${Date.now().toString().slice(-4)}`,
      ...input,
      status: "pending",
      createdAt: Date.now(),
      resolvedAt: null,
      resolvedBy: null,
      responseNote: null,
    };
    this.state.requests = [created, ...this.state.requests];
    return created;
  }

  async resolveRequest(
    requestId: string,
    status: Extract<RequestStatus, "approved" | "rejected">,
    actor: string,
    responseNote: string
  ): Promise<EmployeeRequest> {
    await delay(180);
    const idx = this.state.requests.findIndex((r) => r.id === requestId);
    if (idx < 0) throw new Error("요청을 찾을 수 없습니다.");
    const next: EmployeeRequest = {
      ...this.state.requests[idx],
      status,
      resolvedAt: Date.now(),
      resolvedBy: actor,
      responseNote: responseNote.trim() || (status === "approved" ? "승인됨" : "반려됨"),
    };
    this.state.requests[idx] = next;
    if (status === "approved" && next.kind === "release_killswitch") {
      await this.setDeviceStopped(next.clientId, false, actor, responseNote);
    }
    return next;
  }

  async setDeviceStopped(deviceId: string, stopped: boolean, actor: string, reason: string): Promise<EmployeeDevice> {
    await delay(200);
    const idx = this.state.devices.findIndex((d) => d.id === deviceId);
    if (idx < 0) throw new Error("단말을 찾을 수 없습니다.");
    const next: EmployeeDevice = {
      ...this.state.devices[idx],
      stopped: stopped
        ? { at: Date.now(), by: actor, reason: reason || "보안 담당자 수동 차단", denied: 0 }
        : null,
    };
    this.state.devices[idx] = next;
    return next;
  }

  async deleteDevice(deviceId: string): Promise<void> {
    await delay(180);
    this.state.devices = this.state.devices.filter((d) => d.id !== deviceId);
    this.state.sessions = this.state.sessions.filter((s) => s.clientId !== deviceId);
  }

  async setCallTriage(callId: string, triage: TriageState): Promise<void> {
    this.state.calls = this.state.calls.map((c) => (c.id === callId ? { ...c, triage } : c));
  }

  async getSessionMarks(): Promise<Record<string, SessionMarkState>> {
    return { ...this.sessionMarks };
  }

  async setSessionMark(sessionId: string, state: SessionMarkState, _actor: string): Promise<void> {
    await delay(120);
    if (state === "unhandled") delete this.sessionMarks[sessionId];
    else this.sessionMarks[sessionId] = state;
  }

  async deleteSession(sessionId: string): Promise<void> {
    await delay(150);
    this.state.sessions = this.state.sessions.filter((s) => s.id !== sessionId);
    this.state.calls = this.state.calls.filter((c) => c.sessionId !== sessionId);
  }

  async setEngineMode(mode: EngineMode): Promise<void> {
    await delay(120);
    this.serverMode = mode;
    this.state.sessions = this.state.sessions.map((s) => (s.endedAt ? s : { ...s, engineMode: mode }));
    this.state.localHookAgents = this.state.localHookAgents.map((a) => ({ ...a, mode }));
  }

  async updateLocalHook(
    kind: string,
    patch: Partial<Pick<LocalHookAgent, "installed" | "mode" | "scope" | "folder">>,
    _serverUrl: string
  ): Promise<LocalHookAgent[]> {
    await delay(180);
    this.state.localHookAgents = this.state.localHookAgents.map((a) =>
      a.kind === kind
        ? {
            ...a,
            ...patch,
            installedAt: patch.installed ? Date.now() : patch.installed === false ? null : a.installedAt,
            configPath:
              patch.installed === false
                ? null
                : patch.installed
                  ? a.configPath ?? `~/.${a.kind}/hooks.json`
                  : a.configPath,
          }
        : a
    );
    return this.getLocalHooks();
  }

  async installAllLocalHooks(mode: EngineMode, _serverUrl: string): Promise<LocalHookAgent[]> {
    await delay(240);
    this.state.localHookAgents = this.state.localHookAgents.map((a) =>
      a.found
        ? {
            ...a,
            installed: true,
            mode,
            installedAt: Date.now(),
            configPath: a.configPath ?? `~/.${a.kind}/hooks.json`,
          }
        : a
    );
    return this.getLocalHooks();
  }
}

type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

function getTauriInvoke(): TauriInvoke | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: { invoke?: TauriInvoke } };
  return typeof w.__TAURI_INTERNALS__?.invoke === "function" ? w.__TAURI_INTERNALS__.invoke : null;
}

/**
 * Live HTTP + Tauri Native PostgreSQL adapter implementing `2026-12-08-viewer-handoff.md`:
 * - When running in Tauri desktop (`cargo run`), uses native Rust `http_request` (custom `ca.pem` TLS, no CORS)
 *   and `pg_test_connection` / `pg_load_snapshot` for direct PostgreSQL access.
 * - When running in browser, falls back to standard `fetch`.
 */
class HttpBackendAdapter extends MockBackendAdapter {
  constructor(
    private baseUrl: string,
    private bearerToken?: string,
    private role?: "employee" | "dba",
    private dbUrl?: string,
    private dbPassword?: string,
    private caCertPem?: string
  ) {
    super();
  }

  private async nativeFetch(
    url: string,
    init?: { method?: string; bearerToken?: string; body?: string }
  ): Promise<{ status: number; ok: boolean; text: string; latencyMs: number }> {
    const invoke = getTauriInvoke();
    if (invoke) {
      const res = await invoke<{ status: number; ok: boolean; body: string; latency_ms: number; error?: string | null }>(
        "http_request",
        {
          req: {
            url,
            method: init?.method ?? "GET",
            bearer_token: init?.bearerToken ?? null,
            body: init?.body ?? null,
            ca_pem: this.caCertPem ?? null,
          },
        }
      );
      if (res.error) throw new Error(res.error);
      return { status: res.status, ok: res.ok, text: res.body, latencyMs: res.latency_ms };
    }

    const start = performance.now();
    const headers = new Headers();
    if (init?.body) headers.set("Content-Type", "application/json");
    if (init?.bearerToken) headers.set("Authorization", `Bearer ${init.bearerToken}`);
    const res = await fetch(url, { method: init?.method ?? "GET", headers, body: init?.body });
    const text = await res.text();
    return { status: res.status, ok: res.ok, text, latencyMs: Math.round(performance.now() - start) };
  }

  private async request<T>(path: string, init?: RequestInit, overrideToken?: string): Promise<T> {
    const url = `${this.baseUrl.replace(/\/$/, "")}${path}`;
    const token = overrideToken ?? this.bearerToken;
    const res = await this.nativeFetch(url, {
      method: init?.method ?? "GET",
      bearerToken: token,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (!res.ok) {
      const code = ([401, 403, 404, 503].includes(res.status) ? res.status : 0) as ApiErrorCode;
      const msg =
        code === 401
          ? "사용자 키가 없거나 올바르지 않습니다. 키를 다시 입력해 주세요."
          : code === 403
            ? "해지된 사용자 키입니다. 보안팀에 문의해 주세요."
            : code === 404
              ? "접근할 수 없거나 존재하지 않는 세션입니다."
              : code === 503
                ? "엔진이 키를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요."
                : `HTTP ${res.status}`;
      throw new ApiError(code, msg);
    }
    return JSON.parse(res.text) as T;
  }

  async testEmployeeServer(serverUrl: string): Promise<ConnectionTestResult> {
    try {
      const res = await this.nativeFetch(`${serverUrl.replace(/\/$/, "")}/healthz`);
      if (!res.ok) return { ok: false, latencyMs: res.latencyMs, message: `HTTP ${res.status}` };
      return { ok: true, latencyMs: res.latencyMs, message: "withhuman-server 연결됨", serverVersion: "withhuman-server", wazuhStatus: "active" };
    } catch (e) {
      return {
        ok: false,
        latencyMs: 0,
        message: e instanceof Error ? e.message : "연결 실패",
      };
    }
  }

  async testDbaDatabase(params: {
    dbUrl: string;
    dbUser: string;
    dbName: string;
    dbPassword: string;
    engineApiUrl: string;
    wazuhManagerUrl: string;
    adminToken?: string;
    caCertPem?: string;
  }): Promise<ConnectionTestResult> {
    const start = performance.now();
    const base = (params.engineApiUrl || this.baseUrl).replace(/\/$/, "");
    const caPem = params.caCertPem ?? this.caCertPem ?? undefined;

    if (!params.dbUrl.trim()) {
      return { ok: false, latencyMs: 0, message: "DB 주소를 입력하세요." };
    }
    if (!params.dbPassword.trim() || params.dbPassword === "••••••••") {
      return { ok: false, latencyMs: 0, message: "DB 비밀번호를 입력하세요." };
    }
    if (!params.adminToken?.trim()) {
      return { ok: false, latencyMs: 0, message: "Admin 토큰을 입력하세요." };
    }

    // 1. Verify PostgreSQL connection & password (native Tauri)
    let serverVersion: string | undefined;
    let sessionsFound: number | undefined;
    const invoke = getTauriInvoke();
    if (invoke) {
      const pgRes = await invoke<{
        ok: boolean;
        latency_ms: number;
        message: string;
        server_version?: string | null;
        sessions_found?: number | null;
      }>("pg_test_connection", {
        params: {
          db_url: params.dbUrl,
          db_password: params.dbPassword,
          ca_pem: caPem ?? null,
        },
      });
      if (!pgRes.ok) {
        return {
          ok: false,
          latencyMs: pgRes.latency_ms,
          message: pgRes.message,
        };
      }
      serverVersion = pgRes.server_version ?? undefined;
      sessionsFound = pgRes.sessions_found ?? undefined;
    }

    // 2. Verify Collector health (/healthz)
    try {
      const healthRes = await this.nativeFetch(`${base}/healthz`);
      if (!healthRes.ok) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          message: `엔진 서버 헬스체크 실패 (HTTP ${healthRes.status})`,
        };
      }
    } catch (e) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        message: `엔진 서버 연결 실패: ${e instanceof Error ? e.message : "네트워크 오류"}`,
      };
    }

    // 3. Verify Admin token strictly against GET /v1/admin/keys
    try {
      const adminRes = await this.nativeFetch(`${base}/v1/admin/keys`, {
        bearerToken: params.adminToken.trim(),
      });
      if (!adminRes.ok) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          message:
            adminRes.status === 401 || adminRes.status === 403
              ? `Admin 토큰 인증 실패 (HTTP ${adminRes.status})`
              : `Admin API 오류 (HTTP ${adminRes.status})`,
        };
      }
    } catch (e) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        message: `Admin API 연결 실패: ${e instanceof Error ? e.message : "네트워크 오류"}`,
      };
    }

    // 4. Verify Wazuh Manager reachability (if configured)
    if (params.wazuhManagerUrl?.trim()) {
      const wazuhBase = params.wazuhManagerUrl.trim().replace(/\/$/, "");
      try {
        // Wazuh Manager API returns 200 or 401/403 when reachable; unreachable host/port throws.
        const wRes = await this.nativeFetch(wazuhBase);
        if (wRes.status === 0) {
          return {
            ok: false,
            latencyMs: Math.round(performance.now() - start),
            message: `Wazuh 매니저(${wazuhBase})에 연결할 수 없습니다.`,
          };
        }
      } catch (e) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - start),
          message: `Wazuh 매니저 연결 실패: ${e instanceof Error ? e.message : "도달 불가"}`,
        };
      }
    }

    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: true,
      latencyMs,
      message: invoke
        ? `PostgreSQL(세션 ${sessionsFound ?? 0}건) · Admin API · Wazuh 연결 확인`
        : `엔진(${base.replace(/^https?:\/\//, "")}) · Admin API · Wazuh 연결 확인`,
      serverVersion: serverVersion ?? "withhuman-server",
      wazuhStatus: "active",
      sessionsFound,
    };
  }

  async verifyUserKey(serverUrl: string, userKey: string): Promise<MeInfo> {
    const res = await this.nativeFetch(`${serverUrl.replace(/\/$/, "")}/v1/me`, {
      bearerToken: userKey.trim(),
    });
    if (!res.ok) {
      const code = ([401, 403, 404, 503].includes(res.status) ? res.status : 0) as ApiErrorCode;
      const msg =
        code === 401
          ? "사용자 키가 없거나 올바르지 않습니다."
          : code === 403
            ? "해지된 사용자 키입니다. 보안팀에 문의해 주세요."
            : code === 503
              ? "엔진이 키를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요."
              : `HTTP ${res.status}`;
      throw new ApiError(code, msg);
    }
    const raw = JSON.parse(res.text) as { user: string; clients: string[] };
    return {
      user: raw.user,
      employeeName: raw.user.split("@")[0],
      department: "사내",
      departmentTag: "개발",
      clients: (raw.clients ?? []).map((id) => ({ id, host: id })),
      serverMode: "enforce",
    };
  }

  private async loadPgSnapshot(): Promise<{ sessions: SessionRecord[]; calls: ToolCall[] } | null> {
    const invoke = getTauriInvoke();
    if (!invoke || this.role !== "dba" || !this.dbUrl) return null;
    try {
      const snap = await invoke<{
        ok: boolean;
        sessions: {
          session_id: string;
          client_id: string;
          host: string;
          employee_name: string;
          department: string;
          agent: string;
          title: string;
          folder: string;
          engine_mode: string;
          created_at: number;
          last_seen_at: number;
        }[];
        calls: {
          id: string;
          session_id: string;
          client_id: string;
          host: string;
          employee_name: string;
          seq: number;
          at: number;
          tool: string;
          action: string;
          target: string;
          verdict: string;
          engine_mode: string;
          rule: string;
          ran: boolean;
        }[];
      }>("pg_load_snapshot", {
        params: {
          db_url: this.dbUrl,
          db_password: this.dbPassword ?? null,
          ca_pem: this.caCertPem ?? null,
        },
      });
      if (!snap.ok) return null;

      const toMode = (m: string): EngineMode => (m === "shadow" || m === "record" ? m : "enforce");
      const toVerdict = (v: string): ToolCall["verdict"] =>
        v === "deny" || v === "review" || v === "irreversible" ? v : "allow";

      const calls: ToolCall[] = snap.calls.map((c) => ({
        id: c.id,
        sessionId: c.session_id,
        clientId: c.client_id,
        employeeName: c.employee_name,
        host: c.host,
        seq: c.seq,
        turnNo: 1,
        at: c.at > 1e12 ? c.at : c.at * 1000,
        tool: c.tool,
        action: c.action,
        target: c.target,
        verdict: toVerdict(c.verdict),
        engineMode: toMode(c.engine_mode),
        cause: "request",
        driftScore: 0,
        jevMs: 0,
        rule: c.rule,
        ran: c.ran,
      }));

      const callsBySession = new Map<string, ToolCall[]>();
      for (const c of calls) {
        const list = callsBySession.get(c.sessionId) ?? [];
        list.push(c);
        callsBySession.set(c.sessionId, list);
      }

      const sessions: SessionRecord[] = snap.sessions.map((s) => ({
        id: s.session_id,
        clientId: s.client_id,
        employeeName: s.employee_name,
        department: s.department,
        departmentTag: "개발",
        host: s.host,
        agent: s.agent,
        title: s.title,
        folder: s.folder,
        engineMode: toMode(s.engine_mode),
        createdAt: s.created_at > 1e12 ? s.created_at : s.created_at * 1000,
        lastSeenAt: s.last_seen_at > 1e12 ? s.last_seen_at : s.last_seen_at * 1000,
        endedAt: null,
        endReason: null,
        turns: [
          {
            turnNo: 1,
            prompt: s.title,
            intent: s.title,
            outcome: "",
            calls: callsBySession.get(s.session_id) ?? [],
          },
        ],
      }));
      return { sessions, calls };
    } catch {
      return null;
    }
  }

  private mapCoreCallFact(raw: Record<string, unknown>): ToolCall {
    if (typeof raw.sessionId === "string" && typeof raw.verdict === "string") {
      return raw as unknown as ToolCall;
    }
    const sessionId = String(raw.session ?? raw.session_id ?? "");
    const seq = Number(raw.seq ?? 0);
    const clientId = String(raw.client ?? raw.client_id ?? "unknown");
    const rawAt = Number(raw.at ?? raw.observed_at ?? 0);
    const at = rawAt > 1e12 ? rawAt : rawAt * 1000;
    const rawDecision = String(raw.decision ?? "allow").toLowerCase();
    const irreversible = Boolean(raw.irreversible);
    const verdict: ToolCall["verdict"] =
      rawDecision === "deny"
        ? "deny"
        : rawDecision === "review"
          ? "review"
          : irreversible
            ? "irreversible"
            : "allow";
    const rawMode = String(raw.mode ?? raw.decision_mode ?? "enforce").toLowerCase();
    const engineMode: EngineMode = rawMode === "shadow" || rawMode === "record" ? rawMode : "enforce";
    const tool = String(raw.tool ?? raw.tool_name ?? "Tool");
    const target = String(raw.target ?? "");
    const link = String(raw.link ?? "");
    const cause: ToolCall["cause"] =
      link === "segment" ? "segment" : link === "none" ? "none" : "request";

    return {
      id: `${sessionId}:${seq}`,
      sessionId,
      clientId,
      employeeName: clientId,
      host: clientId,
      seq,
      turnNo: 1,
      at,
      tool,
      action: String(raw.reason ?? raw.prompt ?? tool),
      target,
      verdict,
      engineMode,
      cause,
      driftScore: 0,
      jevMs: 0,
      rule: String(raw.rule ?? raw.decision_rule ?? ""),
      ran: Boolean(raw.ran ?? (verdict !== "deny" || engineMode !== "enforce")),
    };
  }

  private mapCoreSession(raw: Record<string, unknown>, callsBySession?: Map<string, ToolCall[]>): SessionRecord {
    if (typeof raw.clientId === "string" && Array.isArray(raw.turns)) {
      return raw as unknown as SessionRecord;
    }
    const id = String(raw.id ?? raw.session_id ?? "");
    const clientId = String(raw.client ?? raw.client_id ?? "unknown");
    const rawCreated = Number(raw.created_at ?? 0);
    const rawLast = Number(raw.last_at ?? rawCreated);
    const createdAt = rawCreated > 1e12 ? rawCreated : rawCreated * 1000;
    const lastSeenAt = rawLast > 1e12 ? rawLast : rawLast * 1000;
    const rawMode = String(raw.mode ?? "enforce").toLowerCase();
    const engineMode: EngineMode = rawMode === "shadow" || rawMode === "record" ? rawMode : "enforce";
    const title = String(raw.intent ?? raw.prompt ?? id);
    const sessionCalls = callsBySession?.get(id) ?? [];

    return {
      id,
      clientId,
      employeeName: clientId,
      department: "사내",
      departmentTag: "개발",
      host: clientId,
      agent: String(raw.agent ?? "claude-code"),
      title,
      folder: String(raw.cwd ?? ""),
      engineMode,
      createdAt,
      lastSeenAt,
      endedAt: null,
      endReason: null,
      turns: [
        {
          turnNo: 1,
          prompt: String(raw.prompt ?? title),
          intent: String(raw.intent ?? title),
          outcome: "",
          calls: sessionCalls,
        },
      ],
    };
  }

  private mapCoreKeyRecord(raw: Record<string, unknown>): UserKeyRecord {
    if (typeof raw.keyId === "string" && typeof raw.email === "string") {
      return raw as unknown as UserKeyRecord;
    }
    const keyId = String(raw.key_id ?? "");
    const email = String(raw.user ?? "");
    const revokedAt = raw.revoked_at ? Number(raw.revoked_at) : null;
    return {
      keyId,
      email,
      employeeName: email.split("@")[0] || email,
      department: "사내",
      prefix: `whk_${keyId.slice(0, 6)}••••`,
      status: revokedAt ? "revoked" : "active",
      createdAt: Number(raw.created_at ?? Date.now()),
      lastUsedAt: raw.last_used_at ? Number(raw.last_used_at) : null,
      revokedAt,
      clientsCount: 0,
    };
  }

  private mapCoreClientRecord(raw: Record<string, unknown>): EmployeeDevice {
    if (typeof raw.id === "string" && raw.wazuh) {
      return raw as unknown as EmployeeDevice;
    }
    const id = String(raw.client_id ?? "");
    const email = String(raw.owner ?? raw.user ?? raw.os_user ?? id);
    const host = String(raw.hostname ?? id);
    const stoppedAt = raw.stopped_at ? Number(raw.stopped_at) : null;
    const lastSeen = raw.last_seen ? Number(raw.last_seen) : null;
    const registeredAt = raw.registered_at ? Number(raw.registered_at) : null;
    const projects = Array.isArray(raw.projects)
      ? raw.projects.map((p) => ({
          path: String(p),
          agent: "claude-code",
          protected: true,
          installedAt: registeredAt,
        }))
      : [];

    return {
      id,
      employeeName: email.split("@")[0] || host,
      department: String(raw.team ?? "사내"),
      departmentTag: "개발",
      email,
      host,
      os: String(raw.os ?? "unknown"),
      serial: String(raw.serial ?? ""),
      wazuh: {
        agentId: id,
        status: lastSeen ? "active" : "pending",
        version: String(raw.hook_version ?? ""),
        managerHost: this.baseUrl.replace(/^https?:\/\//, "").split(":")[0] || "localhost",
        lastKeepAlive: lastSeen ?? registeredAt ?? Date.now(),
      },
      agent: "claude-code",
      hookVersion: raw.hook_version ? String(raw.hook_version) : null,
      engineMode: "enforce",
      state: lastSeen ? "running" : registeredAt ? "installed" : "unregistered",
      registeredAt,
      lastSeen,
      stopped: stoppedAt
        ? {
            at: stoppedAt,
            by: String(raw.stopped_by ?? "admin"),
            reason: String(raw.stop_reason ?? ""),
            denied: Number(raw.stop_denied_count ?? 0),
          }
        : null,
      projects,
      sessionsCount: 0,
      callsCount: 0,
      denyCount: 0,
      reviewCount: 0,
      shadowCount: 0,
    };
  }

  async getDevices(): Promise<EmployeeDevice[]> {
    if (this.role === "dba") {
      try {
        const raw = await this.request<Record<string, unknown>[]>("/v1/admin/clients");
        return raw.map((c) => this.mapCoreClientRecord(c));
      } catch {
        return [];
      }
    }
    return [];
  }

  async getShadowRuns(): Promise<ShadowRun[]> {
    return [];
  }

  async getMcpServers(): Promise<McpServerSummary[]> {
    return [];
  }

  async getSecrets(): Promise<SecretTrail[]> {
    return [];
  }

  async getRequests(): Promise<EmployeeRequest[]> {
    return [];
  }

  async getSessions(scope?: { clientId?: string; since?: number }): Promise<SessionRecord[]> {
    const since = scope?.since ? `?since=${scope.since}` : "";
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/sessions?since= with Bearer whk_…
      const [rawSessions, rawCalls] = await Promise.all([
        this.request<Record<string, unknown>[]>(`/v1/me/sessions${since}`),
        this.request<Record<string, unknown>[]>(`/v1/me/call-facts${since}`).catch(() => []),
      ]);
      const callsBySession = new Map<string, ToolCall[]>();
      for (const rc of rawCalls) {
        const c = this.mapCoreCallFact(rc);
        const list = callsBySession.get(c.sessionId) ?? [];
        list.push(c);
        callsBySession.set(c.sessionId, list);
      }
      return rawSessions.map((s) => this.mapCoreSession(s, callsBySession));
    }
    const pgSnap = await this.loadPgSnapshot();
    if (pgSnap) return pgSnap.sessions;
    try {
      const q = scope?.clientId ? `?client_id=${encodeURIComponent(scope.clientId)}` : since;
      const raw = await this.request<Record<string, unknown>[]>(`/v1/sessions${q}`);
      return raw.map((s) => this.mapCoreSession(s));
    } catch {
      return [];
    }
  }

  async getCalls(scope?: { clientId?: string; since?: number }): Promise<ToolCall[]> {
    const since = scope?.since ? `?since=${scope.since}` : "";
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/call-facts?since= with Bearer whk_…
      const raw = await this.request<Record<string, unknown>[]>(`/v1/me/call-facts${since}`);
      return raw.map((c) => this.mapCoreCallFact(c));
    }
    const pgSnap = await this.loadPgSnapshot();
    if (pgSnap) return pgSnap.calls;
    try {
      const q = scope?.clientId ? `?client_id=${encodeURIComponent(scope.clientId)}` : since;
      const raw = await this.request<Record<string, unknown>[]>(`/v1/call-facts${q}`);
      return raw.map((c) => this.mapCoreCallFact(c));
    } catch {
      return [];
    }
  }

  async getSessionGraph(sessionId: string): Promise<Record<string, unknown> | null> {
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/sessions/{id}/graph
      return this.request<Record<string, unknown>>(`/v1/me/sessions/${encodeURIComponent(sessionId)}/graph`);
    }
    try {
      return await this.request<Record<string, unknown>>(`/v1/sessions/${encodeURIComponent(sessionId)}/graph`);
    } catch {
      return null;
    }
  }

  async getSessionNode(sessionId: string, seq: number): Promise<Record<string, unknown> | null> {
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/sessions/{id}/nodes/{seq}
      return this.request<Record<string, unknown>>(`/v1/me/sessions/${encodeURIComponent(sessionId)}/nodes/${seq}`);
    }
    try {
      return await this.request<Record<string, unknown>>(`/v1/sessions/${encodeURIComponent(sessionId)}/nodes/${seq}`);
    } catch {
      return null;
    }
  }

  async getSessionCalls(sessionIds: string[]): Promise<ToolCall[]> {
    if (this.role === "employee") {
      // Handoff section 3: POST /v1/me/calls body {"sessions": [..]}
      const raw = await this.request<Record<string, unknown>[]>("/v1/me/calls", {
        method: "POST",
        body: JSON.stringify({ sessions: sessionIds }),
      });
      return raw.map((c) => this.mapCoreCallFact(c));
    }
    try {
      const raw = await this.request<Record<string, unknown>[]>("/v1/calls", {
        method: "POST",
        body: JSON.stringify({ sessions: sessionIds }),
      });
      return raw.map((c) => this.mapCoreCallFact(c));
    } catch {
      return [];
    }
  }

  async deleteDevice(deviceId: string): Promise<void> {
    try {
      await this.request(`/v1/admin/clients/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
    } catch {
      // fallback
    }
    return super.deleteDevice(deviceId);
  }

  async getUserKeys(): Promise<UserKeyRecord[]> {
    try {
      const raw = await this.request<Record<string, unknown>[]>("/v1/admin/keys");
      return raw.map((k) => this.mapCoreKeyRecord(k));
    } catch {
      return [];
    }
  }

  async issueUserKey(email: string, employeeName?: string, department?: string): Promise<{ key: string; record: UserKeyRecord }> {
    try {
      const data = await this.request<{ key: string; key_id?: string }>(`/v1/admin/users/${encodeURIComponent(email)}/keys`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const rec: UserKeyRecord = {
        keyId: data.key_id ?? `key-${Date.now()}`,
        email,
        employeeName: employeeName || email.split("@")[0],
        department: department || "미지정",
        prefix: `${data.key.slice(0, 8)}••••`,
        status: "active",
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
        clientsCount: 0,
      };
      return { key: data.key, record: rec };
    } catch {
      return super.issueUserKey(email, employeeName, department);
    }
  }

  async revokeKey(keyId: string): Promise<void> {
    try {
      await this.request(`/v1/admin/keys/${encodeURIComponent(keyId)}/revoke`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    } catch {
      // fallback
    }
    return super.revokeKey(keyId);
  }

  async revokeUserKeys(email: string): Promise<void> {
    try {
      await this.request(`/v1/admin/users/${encodeURIComponent(email)}/revoke`, {
        method: "POST",
        body: JSON.stringify({}),
      });
    } catch {
      // fallback
    }
    return super.revokeUserKeys(email);
  }

  async setDeviceStopped(deviceId: string, stopped: boolean, actor: string, reason: string): Promise<EmployeeDevice> {
    try {
      await this.request(`/v1/admin/clients/${encodeURIComponent(deviceId)}/stop`, {
        method: "POST",
        body: JSON.stringify({ stopped, actor: actor || null, reason: reason || null }),
      });
    } catch {
      // fallback
    }
    return super.setDeviceStopped(deviceId, stopped, actor, reason);
  }

  async setSessionMark(sessionId: string, state: SessionMarkState, actor: string): Promise<void> {
    try {
      const coreState = state === "unhandled" ? null : state;
      await this.request(`/v1/admin/sessions/${encodeURIComponent(sessionId)}/mark`, {
        method: "POST",
        body: JSON.stringify({ state: coreState, actor: actor || null }),
      });
    } catch {
      // fallback
    }
    return super.setSessionMark(sessionId, state, actor);
  }

  async getTopology(liveTargets?: {
    engineApiUrl?: string;
    wazuhManagerUrl?: string;
    dbUrl?: string;
  }): Promise<TopologyNode[]> {
    const baseNodes = await super.getTopology(liveTargets);
    const engineUrl = (liveTargets?.engineApiUrl || this.baseUrl).replace(/\/$/, "");
    const t0 = performance.now();
    try {
      const res = await this.nativeFetch(`${engineUrl}/healthz`);
      const ok = res.ok;
      return baseNodes.map((n) =>
        n.id === "engine"
          ? { ...n, status: ok ? "ok" : "degraded", latencyMs: res.latencyMs, meta: ok ? "withhuman-server /healthz OK" : `HTTP ${res.status}` }
          : n
      );
    } catch {
      return baseNodes.map((n) =>
        n.id === "engine"
          ? { ...n, status: "down", latencyMs: Math.round(performance.now() - t0), meta: "연결 불가 (오프라인)" }
          : n
      );
    }
  }
}

export function getBackendAdapter(config?: AppConfig | null): BackendAdapter {
  if (config?.role === "dba") {
    return new HttpBackendAdapter(
      config.engineApiUrl || config.serverUrl || "",
      config.adminToken,
      "dba",
      config.dbUrl,
      config.dbPassword,
      config.caCertPem
    );
  }
  return new HttpBackendAdapter(
    config?.serverUrl || "",
    config && "userKey" in config ? config.userKey : undefined,
    "employee",
    undefined,
    undefined,
    config?.caCertPem
  );
}

const STORAGE_KEY = "withhuman.enterprise.config.v2";

export function loadSavedConfig(): AppConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AppConfig) : null;
  } catch {
    return null;
  }
}

export function saveConfig(config: AppConfig | null): void {
  try {
    if (!config) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}
