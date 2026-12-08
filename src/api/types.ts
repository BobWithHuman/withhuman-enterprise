export type UserRole = "personal" | "employee" | "dba";
export type DepartmentTag = "개발" | "보안" | "운영";
export type EngineMode = "enforce" | "shadow" | "record";
export type Verdict = "allow" | "review" | "deny" | "irreversible";
/** Tool risk grade from `withhuman-core-1.0.11/crates/common/src/grade.rs` (KISA <표 2-5>). */
export type ToolGrade = "0" | "1" | "2-1" | "2-2" | "3-1" | "3-2";
export type WazuhStatus = "active" | "disconnected" | "never_connected" | "pending";
export type DeviceState = "running" | "idle" | "installed" | "unregistered";
export type TriageState = "none" | "investigating" | "resolved" | "false_positive";
/** Matches `withhuman-core-1.0.11` `MarkState` (`POST /v1/admin/sessions/{id}/mark`): null=미처리, reviewing=조사중, closed=처리 */
export type SessionMarkState = "unhandled" | "reviewing" | "closed";
export type HookScope = "device" | "all" | "folder" | "profile";
export type SecretStatus = "out" | "blocked" | "seen";
export type SecretFrom = "user" | "external" | "earlier" | "agent";
export type RiskCapability = "read" | "write" | "delete" | "send" | "money";

export interface EmployeeOnboardingConfig {
  role: "employee" | "personal";
  serverUrl: string;
  /** User key (`whk_...`) issued by DBA — used for both hook install and `/v1/me/*` auth. */
  userKey: string;
  /** Optional custom CA bundle path (`ca.pem`) when corporate server uses self-signed TLS. */
  caCertPath?: string;
  /** Optional PEM content loaded via file picker. */
  caCertPem?: string;
  wazuhClientId: string;
  wazuhAgentName: string;
  employeeName: string;
  employeeEmail: string;
  department: string;
  departmentTag: DepartmentTag;
  /** Server-wide or selected enforcement mode. */
  serverMode: EngineMode;
  selectedAgents: string[];
  /** Per-agent configured workspace folder paths (e.g., `{ claude: "payment-core" }`). */
  agentFolders?: Record<string, string>;
  /** Personal mode Jev configuration (1.0.11 local engine). */
  jevMode?: "api" | "local";
  jevApiKey?: string;
  jevUrl?: string;
  jevModel?: string;
  connectionMode: "demo" | "live";
}

export interface DbaOnboardingConfig {
  role: "dba";
  serverUrl: string;
  dbUrl: string;
  dbUser: string;
  dbName: string;
  dbPassword: string;
  /** Admin token printed at server install — used for `/v1/admin/*` (keys, stop, mark). */
  adminToken: string;
  caCertPath?: string;
  caCertPem?: string;
  engineApiUrl: string;
  wazuhManagerUrl: string;
  actorName: string;
  connectionMode: "demo" | "live";
}

export type AppConfig = EmployeeOnboardingConfig | DbaOnboardingConfig;

export interface TopologyNode {
  id: "engine" | "wazuh" | "jev" | "postgres";
  label: string;
  host: string;
  version: string;
  status: "ok" | "degraded" | "down";
  latencyMs: number;
  meta: string;
}

export interface EmployeeDevice {
  id: string; // Wazuh Client ID (e.g., wz-0101)
  employeeName: string;
  department: string;
  departmentTag: DepartmentTag;
  email: string;
  host: string;
  os: string;
  serial: string;
  wazuh: {
    agentId: string;
    status: WazuhStatus;
    version: string;
    managerHost: string;
    lastKeepAlive: number;
  };
  agent: string | null;
  hookVersion: string | null;
  engineMode: EngineMode | null;
  state: DeviceState;
  registeredAt: number | null;
  lastSeen: number | null;
  stopped: {
    at: number;
    by: string;
    reason: string;
    denied: number;
  } | null;
  projects: {
    path: string;
    agent: string;
    protected: boolean;
    installedAt: number | null;
  }[];
  sessionsCount: number;
  callsCount: number;
  denyCount: number;
  reviewCount: number;
  shadowCount: number;
}

export interface ToolCall {
  id: string;
  sessionId: string;
  clientId: string;
  employeeName: string;
  host: string;
  seq: number;
  turnNo: number;
  at: number;
  tool: string;
  action: string;
  target: string;
  verdict: Verdict;
  /** Tool risk grade (`0`, `1`, `2-1`, `2-2`, `3-1`, `3-2`) from core `grade.rs`. */
  toolGrade?: ToolGrade;
  engineMode: EngineMode;
  cause: "request" | "segment" | "none";
  causeSource?: string;
  causeQuote?: string;
  causeProb?: number;
  driftScore: number; // 0 ~ 100
  jevMs: number;
  rule: string;
  ran: boolean;
  mcpServer?: string;
  triage?: TriageState;
}

export interface SessionTurn {
  turnNo: number;
  prompt: string;
  intent: string;
  outcome: string;
  calls: ToolCall[];
}

export interface SessionRecord {
  id: string;
  clientId: string;
  employeeName: string;
  department: string;
  departmentTag: DepartmentTag;
  host: string;
  agent: string;
  title: string;
  folder: string;
  engineMode: EngineMode;
  createdAt: number;
  lastSeenAt: number;
  endedAt: number | null;
  endReason: string | null;
  turns: SessionTurn[];
}

export interface ShadowRun {
  id: string;
  clientId: string;
  employeeName: string;
  host: string;
  agent: string;
  command: string;
  project: string | null;
  firstSeen: number;
  lastSeen: number;
  scans: number;
  why: "no_session" | "unregistered" | "project";
}

export interface McpToolInfo {
  name: string;
  capabilities: RiskCapability[];
  riskScore: number; // 1-100
  calls: number;
  denied: number;
  clientIds: string[];
}

export interface McpServerSummary {
  name: string;
  transport: "local" | "remote";
  endpoint: string;
  tools: McpToolInfo[];
  clientIds: string[];
  lastCalledAt: number;
}

export interface SecretTrail {
  id: string;
  text: string; // masked value
  kind: string;
  category: "secret" | "pii" | "financial" | "device";
  from: SecretFrom;
  source: string;
  status: SecretStatus;
  place: string | null;
  tool: string | null;
  clientId: string;
  employeeName: string;
  host: string;
  sessionId: string;
  sessionTitle: string;
  seq: number;
  at: number;
  promptSnippet?: string;
}

export interface LocalHookAgent {
  kind: string;
  name: string;
  found: boolean;
  perFolder: boolean;
  perProfile: boolean;
  installed: boolean;
  mode: EngineMode;
  scope: HookScope;
  configPath: string | null;
  folder: string | null;
  installedAt: number | null;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  serverVersion?: string;
  wazuhStatus?: WazuhStatus;
  sessionsFound?: number;
}

export type RequestKind = "unblock_call" | "allow_mcp" | "change_mode" | "release_killswitch";
export type RequestStatus = "pending" | "approved" | "rejected";

export interface EmployeeRequest {
  id: string;
  kind: RequestKind;
  clientId: string;
  employeeName: string;
  department: string;
  departmentTag: DepartmentTag;
  host: string;
  target: string;
  reason: string;
  status: RequestStatus;
  createdAt: number;
  resolvedAt: number | null;
  resolvedBy: string | null;
  responseNote: string | null;
}

/** Response of `GET /v1/me` (handoff section 3). */
export interface MeInfo {
  user: string;
  employeeName: string;
  department: string;
  departmentTag: DepartmentTag;
  clients: { id: string; host: string }[];
  serverMode: EngineMode;
}

/** User key issued via `POST /v1/admin/users/{email}/keys` (handoff section 2). */
export interface UserKeyRecord {
  keyId: string;
  email: string;
  employeeName: string;
  department: string;
  prefix: string; // e.g. whk_9f2a…
  status: "active" | "revoked";
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  clientsCount: number;
}

export type ApiErrorCode = 401 | 403 | 404 | 503 | 0;

export class ApiError extends Error {
  constructor(public status: ApiErrorCode, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

/** Active Jev engine configuration returned by `GET/PUT/DELETE /v1/admin/jev`. */
export interface JevConfigView {
  provider: string;
  mode: "typesafe" | "custom" | "none" | string;
  url: string | null;
  model: string;
  timeout_ms: number | null;
  api_key_set: boolean;
  ca_cert_set: boolean;
  source: "env" | "override" | string;
}

/** Request payload for `PUT /v1/admin/jev` and `POST /v1/admin/jev/test`. */
export interface UpdateJevPayload {
  url?: string | null;
  model?: string | null;
  api_key?: string | null;
  timeout_ms?: number | null;
  ca_cert_pem?: string | null;
}

/** Response returned by `POST /v1/admin/jev/test`. */
export interface TestJevResponse {
  ok: boolean;
  url: string;
  model: string;
  latency_ms: number;
  error?: string;
}
