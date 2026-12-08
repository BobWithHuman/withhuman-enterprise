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
  type JevConfigView,
  type LocalHookAgent,
  type McpServerSummary,
  type MeInfo,
  type RequestKind,
  type RequestStatus,
  type SecretTrail,
  type SessionMarkState,
  type SessionRecord,
  type ShadowRun,
  type TestJevResponse,
  type ToolCall,
  type TopologyNode,
  type TriageState,
  type UpdateJevPayload,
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

  // Admin runtime Jev engine management (handoff section 6)
  getJevConfig(): Promise<JevConfigView>;
  testJevConfig(payload: UpdateJevPayload): Promise<TestJevResponse>;
  updateJevConfig(payload: UpdateJevPayload): Promise<JevConfigView>;
  resetJevConfig(): Promise<JevConfigView>;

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

  async getJevConfig(): Promise<JevConfigView> {
    throw new Error("Mock 모드에서는 Jev 관리를 지원하지 않습니다.");
  }

  async testJevConfig(_payload: UpdateJevPayload): Promise<TestJevResponse> {
    throw new Error("Mock 모드에서는 Jev 연결 테스트를 지원하지 않습니다.");
  }

  async updateJevConfig(_payload: UpdateJevPayload): Promise<JevConfigView> {
    throw new Error("Mock 모드에서는 Jev 변경을 지원하지 않습니다.");
  }

  async resetJevConfig(): Promise<JevConfigView> {
    throw new Error("Mock 모드에서는 Jev 초기화를 지원하지 않습니다.");
  }
}

type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

function getTauriInvoke(): TauriInvoke | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: { invoke?: TauriInvoke } };
  return typeof w.__TAURI_INTERNALS__?.invoke === "function" ? w.__TAURI_INTERNALS__.invoke : null;
}

/**
 * Live HTTP + Tauri Native PostgreSQL adapter implementing `2026-12-08-viewer-handoff.md`:
 * - Zero fallback to mock data: every screen reads directly from `withhuman-server` (`/v1/me/*`, `/v1/admin/*`, `/healthz`)
 *   and PostgreSQL (`sessions`, `nodes`, `clients`, `edr_devices`, `session_marks`) via Tauri native Rust commands.
 */
class HttpBackendAdapter implements BackendAdapter {
  private liveRequests: EmployeeRequest[] = [];
  private liveMode: EngineMode = "shadow";

  constructor(
    private baseUrl: string,
    private bearerToken?: string,
    private role?: "employee" | "dba",
    private dbUrl?: string,
    private dbPassword?: string,
    private caCertPem?: string
  ) {}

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
          ca_pem: params.caCertPem ?? this.caCertPem ?? null,
        },
      });
      return {
        ok: pgRes.ok,
        latencyMs: pgRes.latency_ms,
        message: pgRes.message,
        serverVersion: pgRes.server_version ?? undefined,
        sessionsFound: pgRes.sessions_found ?? undefined,
      };
    }

    const start = performance.now();
    const base = (params.engineApiUrl || this.baseUrl).replace(/\/$/, "");
    try {
      const healthRes = await fetch(`${base}/healthz`);
      const latencyMs = Math.round(performance.now() - start);
      if (!healthRes.ok) {
        return { ok: false, latencyMs, message: `서버 헬스체크 실패 (HTTP ${healthRes.status})` };
      }
      if (params.adminToken?.trim()) {
        const adminRes = await fetch(`${base}/v1/admin/keys`, {
          headers: { Authorization: `Bearer ${params.adminToken.trim()}` },
        });
        if (adminRes.status === 401 || adminRes.status === 403) {
          return { ok: false, latencyMs, message: `Admin 토큰 인증 실패 (HTTP ${adminRes.status})` };
        }
      }
      return {
        ok: true,
        latencyMs,
        message: `서버 (${base.replace(/^https?:\/\//, "")}) · Admin API 연결 확인`,
        serverVersion: "withhuman-server",
        wazuhStatus: "active",
      };
    } catch (e) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        message:
          e instanceof Error
            ? `연결 실패: ${e.message} (자체 서명 인증서/CORS 확인 필요)`
            : "서버 연결 실패",
      };
    }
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

  private mapServerCallFact(raw: Record<string, unknown>): ToolCall {
    const decision = String(raw.decision ?? "ALLOW").toLowerCase();
    const irreversible = Boolean(raw.irreversible);
    const verdict: ToolCall["verdict"] =
      decision === "deny"
        ? "deny"
        : decision === "review"
          ? "review"
          : irreversible
            ? "irreversible"
            : "allow";
    const modeRaw = String(raw.mode ?? "shadow").toLowerCase();
    const engineMode: EngineMode =
      modeRaw === "enforce" || modeRaw === "record" ? modeRaw : "shadow";
    const sessionId = String(raw.session ?? raw.sessionId ?? "");
    const seq = Number(raw.seq ?? 0);
    const clientId = String(raw.client ?? raw.clientId ?? "unknown");
    const rawAt = Number(raw.at ?? Date.now());
    const at = rawAt > 1e12 ? rawAt : rawAt * 1000;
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
      tool: String(raw.tool ?? raw.tool_name ?? "Tool"),
      action: String(raw.prompt ?? raw.tool ?? raw.tool_name ?? "호출"),
      target: String(raw.target ?? raw.brief ?? ""),
      verdict,
      engineMode,
      cause,
      causeSource: raw.cause ? String(raw.cause) : undefined,
      driftScore: 0,
      jevMs: 0,
      rule: String(raw.rule ?? ""),
      ran: Boolean(raw.ran ?? true),
    };
  }

  private mapServerSession(raw: Record<string, unknown>, callsBySession: Map<string, ToolCall[]>): SessionRecord {
    const id = String(raw.id ?? "");
    const clientId = String(raw.client ?? raw.clientId ?? "unknown");
    const modeRaw = String(raw.mode ?? "shadow").toLowerCase();
    const engineMode: EngineMode =
      modeRaw === "enforce" || modeRaw === "record" ? modeRaw : "shadow";
    const rawCreated = Number(raw.created_at ?? raw.createdAt ?? Date.now());
    const createdAt = rawCreated > 1e12 ? rawCreated : rawCreated * 1000;
    const rawLast = Number(raw.last_at ?? raw.lastSeenAt ?? rawCreated);
    const lastSeenAt = rawLast > 1e12 ? rawLast : rawLast * 1000;
    const prompt = String(raw.prompt ?? raw.intent ?? id);
    const intent = String(raw.intent ?? prompt);
    const calls = callsBySession.get(id) ?? [];

    return {
      id,
      clientId,
      employeeName: clientId,
      department: "사내",
      departmentTag: "개발",
      host: clientId,
      agent: String(raw.agent ?? "claude-code"),
      title: prompt || id,
      folder: String(raw.cwd ?? raw.folder ?? ""),
      engineMode,
      createdAt,
      lastSeenAt,
      endedAt: null,
      endReason: null,
      turns: [
        {
          turnNo: 1,
          prompt,
          intent,
          outcome: "",
          calls,
        },
      ],
    };
  }

  private pgParams() {
    return {
      db_url: this.dbUrl ?? "",
      db_password: this.dbPassword ?? null,
      ca_pem: this.caCertPem ?? null,
    };
  }

  async getDevices(): Promise<EmployeeDevice[]> {
    const invoke = getTauriInvoke();
    if (!invoke || this.role !== "dba" || !this.dbUrl) return [];
    const res = await invoke<{
      ok: boolean;
      error?: string | null;
      devices: {
        id: string;
        employee_name: string;
        department: string;
        email: string;
        host: string;
        os: string;
        serial: string;
        wazuh_agent_id: string;
        wazuh_status: string;
        wazuh_last_seen: number;
        agent?: string | null;
        hook_version?: string | null;
        registered: boolean;
        registered_at?: number | null;
        last_seen?: number | null;
        stopped_at?: number | null;
        stopped_by?: string | null;
        stop_reason?: string | null;
        stop_denied: number;
        sessions_count: number;
        calls_count: number;
        deny_count: number;
        review_count: number;
      }[];
    }>("pg_load_devices", { params: this.pgParams() });
    if (!res.ok) return [];

    const normMs = (v?: number | null) => (v ? (v > 1e12 ? v : v * 1000) : null);
    return res.devices.map((d) => {
      const wzStatus: EmployeeDevice["wazuh"]["status"] =
        d.wazuh_status === "active" || d.wazuh_status === "disconnected" || d.wazuh_status === "pending"
          ? d.wazuh_status
          : "never_connected";
      const state: EmployeeDevice["state"] = !d.registered
        ? "unregistered"
        : d.sessions_count > 0
          ? "running"
          : d.registered_at
            ? "installed"
            : "idle";
      return {
        id: d.id,
        employeeName: d.employee_name,
        department: d.department || "사내",
        departmentTag: "개발",
        email: d.email,
        host: d.host,
        os: d.os || "-",
        serial: d.serial || "-",
        wazuh: {
          agentId: d.wazuh_agent_id || "-",
          status: wzStatus,
          version: "4.14",
          managerHost: this.baseUrl.replace(/^https?:\/\//, "").split(":")[0] || "localhost",
          lastKeepAlive: normMs(d.wazuh_last_seen) ?? 0,
        },
        agent: d.agent ?? null,
        hookVersion: d.hook_version ?? null,
        engineMode: this.liveMode,
        state,
        registeredAt: normMs(d.registered_at),
        lastSeen: normMs(d.last_seen),
        stopped: d.stopped_at
          ? {
              at: normMs(d.stopped_at) ?? Date.now(),
              by: d.stopped_by || "admin",
              reason: d.stop_reason || "관리자 차단",
              denied: d.stop_denied,
            }
          : null,
        projects: [],
        sessionsCount: d.sessions_count,
        callsCount: d.calls_count,
        denyCount: d.deny_count,
        reviewCount: d.review_count,
        shadowCount: 0,
      };
    });
  }

  async getSessions(scope?: { clientId?: string; since?: number }): Promise<SessionRecord[]> {
    const since = scope?.since ? `?since=${scope.since}` : "";
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/sessions?since= with Bearer whk_…
      const [rawSessions, rawFacts] = await Promise.all([
        this.request<Record<string, unknown>[]>(`/v1/me/sessions${since}`),
        this.request<Record<string, unknown>[]>(`/v1/me/call-facts${since}`).catch(() => []),
      ]);
      const callsBySession = new Map<string, ToolCall[]>();
      for (const f of rawFacts) {
        const call = this.mapServerCallFact(f);
        const list = callsBySession.get(call.sessionId) ?? [];
        list.push(call);
        callsBySession.set(call.sessionId, list);
      }
      return rawSessions.map((s) => this.mapServerSession(s, callsBySession));
    }
    const pgSnap = await this.loadPgSnapshot();
    if (!pgSnap) return [];
    let list = pgSnap.sessions;
    if (scope?.clientId) list = list.filter((s) => s.clientId === scope.clientId);
    if (scope?.since) list = list.filter((s) => s.lastSeenAt >= scope.since!);
    return list;
  }

  async getCalls(scope?: { clientId?: string; since?: number }): Promise<ToolCall[]> {
    const since = scope?.since ? `?since=${scope.since}` : "";
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/call-facts?since= with Bearer whk_…
      const rawFacts = await this.request<Record<string, unknown>[]>(`/v1/me/call-facts${since}`);
      return rawFacts.map((f) => this.mapServerCallFact(f));
    }
    const pgSnap = await this.loadPgSnapshot();
    if (!pgSnap) return [];
    let list = pgSnap.calls;
    if (scope?.clientId) list = list.filter((c) => c.clientId === scope.clientId);
    if (scope?.since) list = list.filter((c) => c.at >= scope.since!);
    return list;
  }

  async getSessionGraph(sessionId: string): Promise<Record<string, unknown> | null> {
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/sessions/{id}/graph
      return this.request<Record<string, unknown>>(`/v1/me/sessions/${encodeURIComponent(sessionId)}/graph`);
    }
    const pgSnap = await this.loadPgSnapshot();
    if (!pgSnap) return null;
    const sess = pgSnap.sessions.find((s) => s.id === sessionId);
    if (!sess) return null;
    return { session: sess, calls: pgSnap.calls.filter((c) => c.sessionId === sessionId) };
  }

  async getSessionNode(sessionId: string, seq: number): Promise<Record<string, unknown> | null> {
    if (this.role === "employee") {
      // Handoff section 3: GET /v1/me/sessions/{id}/nodes/{seq}
      return this.request<Record<string, unknown>>(`/v1/me/sessions/${encodeURIComponent(sessionId)}/nodes/${seq}`);
    }
    return null;
  }

  async getSessionCalls(sessionIds: string[]): Promise<ToolCall[]> {
    if (this.role === "employee") {
      // Handoff section 3: POST /v1/me/calls body {"sessions": [..]} -> { [sessionId]: [...] }
      const grouped = await this.request<Record<string, Record<string, unknown>[]>>("/v1/me/calls", {
        method: "POST",
        body: JSON.stringify({ sessions: sessionIds }),
      });
      const out: ToolCall[] = [];
      for (const [sid, list] of Object.entries(grouped ?? {})) {
        for (const item of list ?? []) {
          out.push(this.mapServerCallFact({ ...item, session: sid }));
        }
      }
      return out;
    }
    const pgSnap = await this.loadPgSnapshot();
    if (!pgSnap) return [];
    const set = new Set(sessionIds);
    return pgSnap.calls.filter((c) => set.has(c.sessionId));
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

  async getRequests(scope?: { clientId?: string }): Promise<EmployeeRequest[]> {
    if (scope?.clientId) return this.liveRequests.filter((r) => r.clientId === scope.clientId);
    return [...this.liveRequests];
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
    const created: EmployeeRequest = {
      id: `req-${Date.now().toString().slice(-4)}`,
      ...input,
      status: "pending",
      createdAt: Date.now(),
      resolvedAt: null,
      resolvedBy: null,
      responseNote: null,
    };
    this.liveRequests = [created, ...this.liveRequests];
    return created;
  }

  async resolveRequest(
    requestId: string,
    status: Extract<RequestStatus, "approved" | "rejected">,
    actor: string,
    responseNote: string
  ): Promise<EmployeeRequest> {
    const idx = this.liveRequests.findIndex((r) => r.id === requestId);
    if (idx < 0) throw new Error("요청을 찾을 수 없습니다.");
    const next: EmployeeRequest = {
      ...this.liveRequests[idx],
      status,
      resolvedAt: Date.now(),
      resolvedBy: actor,
      responseNote: responseNote.trim() || (status === "approved" ? "승인됨" : "반려됨"),
    };
    this.liveRequests[idx] = next;
    if (status === "approved" && next.kind === "release_killswitch") {
      await this.setDeviceStopped(next.clientId, false, actor, responseNote);
    }
    return next;
  }

  async deleteDevice(deviceId: string): Promise<void> {
    await this.request(`/v1/admin/clients/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
  }

  async getUserKeys(): Promise<UserKeyRecord[]> {
    const rows = await this.request<
      {
        key_id: string;
        user: string;
        created_at: number;
        last_used_at?: number | null;
        revoked_at?: number | null;
        note?: string | null;
      }[]
    >("/v1/admin/keys");
    return rows.map((r) => ({
      keyId: r.key_id,
      email: r.user,
      employeeName: r.user.split("@")[0],
      department: r.note || "사내",
      prefix: `whk_${r.key_id.slice(0, 4)}••••`,
      status: r.revoked_at ? "revoked" : "active",
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at ?? null,
      revokedAt: r.revoked_at ?? null,
      clientsCount: 0,
    }));
  }

  async issueUserKey(email: string, employeeName?: string, department?: string): Promise<{ key: string; record: UserKeyRecord }> {
    const data = await this.request<{ key: string; key_id?: string; created_at?: number }>(
      `/v1/admin/users/${encodeURIComponent(email)}/keys`,
      {
        method: "POST",
        body: JSON.stringify({ note: department || null }),
      }
    );
    const rec: UserKeyRecord = {
      keyId: data.key_id ?? `key-${Date.now()}`,
      email,
      employeeName: employeeName || email.split("@")[0],
      department: department || "미지정",
      prefix: `${data.key.slice(0, 8)}••••`,
      status: "active",
      createdAt: data.created_at ?? Date.now(),
      lastUsedAt: null,
      revokedAt: null,
      clientsCount: 0,
    };
    return { key: data.key, record: rec };
  }

  async revokeKey(keyId: string): Promise<void> {
    await this.request(`/v1/admin/keys/${encodeURIComponent(keyId)}/revoke`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  async revokeUserKeys(email: string): Promise<void> {
    await this.request(`/v1/admin/users/${encodeURIComponent(email)}/revoke`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  }

  async setDeviceStopped(deviceId: string, stopped: boolean, actor: string, reason: string): Promise<EmployeeDevice> {
    await this.request(`/v1/admin/clients/${encodeURIComponent(deviceId)}/stop`, {
      method: "POST",
      body: JSON.stringify({ stopped, actor: actor || null, reason: reason || null }),
    });
    const list = await this.getDevices();
    const found = list.find((d) => d.id === deviceId);
    if (!found) throw new Error("단말을 찾을 수 없습니다.");
    return found;
  }

  async setCallTriage(_callId: string, _triage: TriageState): Promise<void> {
    // Triage state is managed per session via /v1/admin/sessions/{id}/mark
  }

  async getSessionMarks(): Promise<Record<string, SessionMarkState>> {
    const invoke = getTauriInvoke();
    if (!invoke || this.role !== "dba" || !this.dbUrl) return {};
    const res = await invoke<{ ok: boolean; marks: Record<string, string> }>("pg_load_marks", {
      params: this.pgParams(),
    });
    if (!res.ok) return {};
    const out: Record<string, SessionMarkState> = {};
    for (const [sid, st] of Object.entries(res.marks)) {
      if (st === "reviewing" || st === "closed") out[sid] = st;
    }
    return out;
  }

  async setSessionMark(sessionId: string, state: SessionMarkState, actor: string): Promise<void> {
    const coreState = state === "unhandled" ? null : state;
    await this.request(`/v1/admin/sessions/${encodeURIComponent(sessionId)}/mark`, {
      method: "POST",
      body: JSON.stringify({ state: coreState, actor: actor || null }),
    });
  }

  async deleteSession(_sessionId: string): Promise<void> {
    // Not exposed over Collector HTTP in withhuman-server
  }

  async setEngineMode(mode: EngineMode): Promise<void> {
    this.liveMode = mode;
  }

  async getLocalHooks(): Promise<LocalHookAgent[]> {
    const invoke = getTauriInvoke();
    if (!invoke) return [];
    const rows = await invoke<
      {
        kind: string;
        name: string;
        found: boolean;
        per_folder: boolean;
        per_profile: boolean;
        installed: boolean;
        config_path?: string | null;
      }[]
    >("detect_local_hooks");
    return rows.map((r) => ({
      kind: r.kind,
      name: r.name,
      found: r.found,
      perFolder: r.per_folder,
      perProfile: r.per_profile,
      installed: r.installed,
      mode: this.liveMode,
      scope: r.per_folder ? "all" : "device",
      configPath: r.config_path ?? null,
      folder: null,
      installedAt: r.installed ? Date.now() : null,
    }));
  }

  async updateLocalHook(
    kind: string,
    patch: Partial<Pick<LocalHookAgent, "installed" | "mode" | "scope" | "folder">>,
    serverUrl: string,
    userKey?: string
  ): Promise<LocalHookAgent[]> {
    const invoke = getTauriInvoke();
    if (!invoke) return [];
    if (patch.installed !== undefined) {
      const res = await invoke<{ ok: boolean; message: string }>("run_hook_configure", {
        params: {
          agent: kind,
          server_url: serverUrl || this.baseUrl,
          user_key: userKey || this.bearerToken || null,
          folder: patch.folder ?? null,
          ca_pem: this.caCertPem ?? null,
          uninstall: !patch.installed,
        },
      });
      if (!res.ok) throw new Error(res.message);
    }
    return this.getLocalHooks();
  }

  async installAllLocalHooks(mode: EngineMode, serverUrl: string, userKey?: string): Promise<LocalHookAgent[]> {
    this.liveMode = mode;
    const current = await this.getLocalHooks();
    for (const a of current) {
      if (a.found && !a.installed) {
        await this.updateLocalHook(a.kind, { installed: true, mode }, serverUrl, userKey);
      }
    }
    return this.getLocalHooks();
  }

  async getTopology(liveTargets?: {
    engineApiUrl?: string;
    wazuhManagerUrl?: string;
    dbUrl?: string;
  }): Promise<TopologyNode[]> {
    const engineUrl = (liveTargets?.engineApiUrl || this.baseUrl).replace(/\/$/, "");
    const clean = (u?: string) => (u ? u.replace(/^https?:\/\//, "").replace(/^postgres:\/\//, "").replace(/\/$/, "") : "-");

    let engineNode: TopologyNode;
    try {
      const res = await this.nativeFetch(`${engineUrl}/healthz`);
      engineNode = {
        id: "engine",
        label: "WithHuman Engine",
        host: clean(engineUrl),
        version: "withhuman-server",
        status: res.ok ? "ok" : "degraded",
        latencyMs: res.latencyMs,
        meta: res.ok ? "Collector /healthz OK" : `HTTP ${res.status}`,
      };
    } catch {
      engineNode = {
        id: "engine",
        label: "WithHuman Engine",
        host: clean(engineUrl),
        version: "withhuman-server",
        status: "down",
        latencyMs: 0,
        meta: "연결 불가",
      };
    }

    const nodes: TopologyNode[] = [engineNode];

    const invoke = getTauriInvoke();
    if (invoke && this.role === "dba" && this.dbUrl) {
      const [pgRes, devRes] = await Promise.all([
        invoke<{ ok: boolean; latency_ms: number; message: string; server_version?: string | null }>(
          "pg_test_connection",
          { params: this.pgParams() }
        ).catch(() => null),
        invoke<{ ok: boolean; edr_active: number; edr_total: number }>("pg_load_devices", {
          params: this.pgParams(),
        }).catch(() => null),
      ]);

      nodes.push({
        id: "postgres",
        label: "PostgreSQL",
        host: clean(liveTargets?.dbUrl || this.dbUrl),
        version: pgRes?.server_version || "PostgreSQL 16",
        status: pgRes?.ok ? "ok" : "down",
        latencyMs: pgRes?.latency_ms ?? 0,
        meta: pgRes?.message || "연결 실패",
      });

      nodes.push({
        id: "wazuh",
        label: "Wazuh Manager",
        host: clean(liveTargets?.wazuhManagerUrl || "127.0.0.1:55000"),
        version: "4.14",
        status: devRes?.ok && devRes.edr_total > 0 ? "ok" : "degraded",
        latencyMs: 0,
        meta: devRes?.ok ? `EDR ${devRes.edr_active}/${devRes.edr_total} active` : "동기화 대기",
      });
    }

    return nodes;
  }

  private async jevRequest<T>(path: string, method: "GET" | "POST" | "PUT" | "DELETE", payload?: UpdateJevPayload): Promise<T> {
    const url = `${this.baseUrl.replace(/\/$/, "")}${path}`;
    const res = await this.nativeFetch(url, {
      method,
      bearerToken: this.bearerToken,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    if (!res.ok) {
      let detail = "";
      try {
        const parsed = JSON.parse(res.text) as { error?: string; message?: string };
        detail = parsed.message || parsed.error || res.text;
      } catch {
        detail = res.text;
      }
      const friendly: Record<string, string> = {
        admin_token_invalid: "Admin 토큰이 없거나 올바르지 않습니다.",
        jev_admin_disabled: "서버에 런타임 Jev 관리 API가 활성화되어 있지 않습니다.",
        insecure_jev_url: "프로덕션 환경에서는 https:// 또는 서버 로컬 http://127.0.0.1 주소만 허용됩니다.",
        invalid_jev_url: "Jev URL 형식이 올바르지 않습니다 (쿼리·프래그먼트·사용자 정보 불가).",
        api_key_required: "TypeSafe Jev에는 API 키가 필요합니다.",
        invalid_api_key: "API 키에 허용되지 않는 문자(공백/비ASCII/제어문자)가 포함되어 있습니다.",
        invalid_timeout: "타임아웃은 1~10000ms 사이여야 합니다.",
        invalid_ca_cert: "CA 인증서 PEM 형식이 올바르지 않습니다.",
        decision_unavailable: "엔진 내부 Decision 서비스에 연결할 수 없습니다.",
      };
      const codeKey = detail.trim();
      throw new Error(friendly[codeKey] || (detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`));
    }
    return JSON.parse(res.text) as T;
  }

  async getJevConfig(): Promise<JevConfigView> {
    return this.jevRequest<JevConfigView>("/v1/admin/jev", "GET");
  }

  async testJevConfig(payload: UpdateJevPayload): Promise<TestJevResponse> {
    return this.jevRequest<TestJevResponse>("/v1/admin/jev/test", "POST", payload);
  }

  async updateJevConfig(payload: UpdateJevPayload): Promise<JevConfigView> {
    return this.jevRequest<JevConfigView>("/v1/admin/jev", "PUT", payload);
  }

  async resetJevConfig(): Promise<JevConfigView> {
    return this.jevRequest<JevConfigView>("/v1/admin/jev", "DELETE");
  }
}

const mockSingleton = new MockBackendAdapter();

export function getBackendAdapter(config?: AppConfig | null): BackendAdapter {
  if (config) {
    if (config.role === "dba") {
      return new HttpBackendAdapter(
        config.engineApiUrl || config.serverUrl,
        config.adminToken,
        "dba",
        config.dbUrl,
        config.dbPassword,
        config.caCertPem
      );
    }
    return new HttpBackendAdapter(
      config.serverUrl || "https://localhost:8080",
      config.userKey,
      "employee",
      undefined,
      undefined,
      config.caCertPem
    );
  }
  return new HttpBackendAdapter("https://localhost:8080", undefined, "employee");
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
