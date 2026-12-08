/**
 * Exact `withhuman-viewer` v1.0.11 (`web/langflow/src/withhuman/types.ts`) data contracts.
 * Kept 1:1 with the viewer repo so `public/langflow.html` renders identically.
 */

export type ViewerKind = "device" | "agent" | "prompt" | "model" | "call" | "result" | "answer" | "group";
export type ViewerVerdict = "allow" | "review" | "rejected" | "deny";
export type ViewerSvc = "notion" | "postgresql" | "slack" | "github" | "claude";

export interface ViewerOrigin {
  kind: "user" | "result" | "agent";
  by?: number | null;
  step?: string | null;
  para?: number | null;
  value?: string;
}

export interface ViewerStep {
  id: string;
  kind: ViewerKind;
  name: string;
  quote?: boolean;
  type: string;
  at?: number | string;
  svc?: ViewerSvc;
  verdict?: ViewerVerdict;
  catch?: { name: string; sub: string; score: number; para?: string; by?: number };
  judge?: {
    stage?: "1차 질문" | "2차 질문" | "규칙";
    asked?: string;
    rule?: string | null;
    worst?: string | null;
    score?: number | null;
    review: number;
    deny: number;
    link?: string;
  } | null;
  why?: {
    branch: string;
    link: string;
    breach: boolean;
    doubt?: number | null;
    decision?: ViewerVerdict | null;
    rule?: string | null;
    values: ViewerOrigin[];
  } | null;
  input?: string | null;
  lane?: number;
  detail: [string, string][];
  text?: { label: string; body: string; mark?: string };
  turn?: number;
  request?: string;
}

export interface ViewerShellSession {
  id: string;
  title: string;
  folder: string;
  cwd?: string;
  place?: string;
  at: number;
  calls: number;
  denied: number;
  review: number;
  told: number;
  agent?: string;
  live?: boolean;
}

export interface ViewerRecordData {
  session: {
    title: string;
    device: string;
    client?: string | null;
    person?: string;
    team?: string;
    folder?: string;
    agent?: string;
    agent_kind?: string;
    id: string;
    start?: string;
    mode?: string;
  };
  steps: ViewerStep[];
  links: [string, string][];
  causes: [string, string][];
  focus?: string | null;
  shell?: {
    page?: "record";
    current?: string;
    own?: boolean;
    sessions: ViewerShellSession[];
    engine?: { mode: string; up: boolean; jev?: boolean; label: string };
    agents?: string[];
  };
}

export interface ViewerBridgeMessage {
  do?: string;
  id?: string;
  client?: string;
  mode?: string;
  on?: boolean;
  page?: string;
  theme?: string;
}
