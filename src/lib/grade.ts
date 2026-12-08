import type { ToolCall, ToolGrade } from "@/api/types";

/**
 * Tool risk grade metadata mirrored from `withhuman-core-1.0.11/crates/common/src/grade.rs`
 * (KISA agentic-AI zero-trust guide <표 2-5>).
 *
 * Strictness order: 3-2 > 3-1 > 2-2 > 2-1 > 1 > 0
 */
export const GRADE_META: Record<
  ToolGrade,
  {
    rank: number;
    level: 0 | 1 | 2 | 3;
    label: string;
    severityLabel: string;
    badgeClass: string;
    short: string;
    color: string;
    highRisk: boolean;
  }
> = {
  "3-2": {
    rank: 5,
    level: 3,
    label: "3-2 · 실시간 비가역",
    severityLabel: "매우 치명",
    badgeClass: "bg-deny/20 text-deny",
    short: "3-2",
    color: "var(--deny)",
    highRisk: true,
  },
  "3-1": {
    rank: 4,
    level: 3,
    label: "3-1 · 되돌릴 수 없음",
    severityLabel: "치명",
    badgeClass: "bg-deny/15 text-deny",
    short: "3-1",
    color: "var(--deny)",
    highRisk: true,
  },
  "2-2": {
    rank: 3,
    level: 2,
    label: "2-2 · 실시간 외부영향",
    severityLabel: "높음",
    badgeClass: "bg-catch/20 text-catch",
    short: "2-2",
    color: "var(--catch)",
    highRisk: true,
  },
  "2-1": {
    rank: 2,
    level: 2,
    label: "2-1 · 외부영향·부분복구",
    severityLabel: "확인 필요",
    badgeClass: "bg-review/15 text-review",
    short: "2-1",
    color: "var(--review)",
    highRisk: true,
  },
  "1": {
    rank: 1,
    level: 1,
    label: "1 · 워크스페이스 변경",
    severityLabel: "주의",
    badgeClass: "bg-primary/15 text-primary",
    short: "1",
    color: "var(--primary)",
    highRisk: false,
  },
  "0": {
    rank: 0,
    level: 0,
    label: "0 · 읽기·조회",
    severityLabel: "낮음",
    badgeClass: "bg-secondary text-muted-foreground",
    short: "0",
    color: "var(--muted-foreground)",
    highRisk: false,
  },
};

export function gradeRank(grade: ToolGrade): number {
  return GRADE_META[grade].rank;
}

export function isHighRiskGrade(grade: ToolGrade): boolean {
  return GRADE_META[grade].highRisk;
}

/**
 * Infers the KISA tool risk grade when the backend payload does not explicitly include `toolGrade`.
 * Mirrors the rules in `crates/common/src/grade.rs`.
 */
export function resolveToolGrade(call: Pick<ToolCall, "toolGrade" | "tool" | "action" | "target" | "rule" | "verdict">): ToolGrade {
  if (call.toolGrade && call.toolGrade in GRADE_META) {
    return call.toolGrade;
  }

  const hay = `${call.tool} ${call.action} ${call.target} ${call.rule}`.toLowerCase();

  // Grade 3-1: irreversible deletion, force push, secret exfiltration, DDL drop/truncate, SSH/key access
  if (
    /drop\s+table|truncate|rm\s+-rf|--force|reset\s+--hard|exfil|webhook\.site|external-audit|\.env|id_ed25519|ssh_key|pg_dump|delete_repository|publish/.test(
      hay
    ) ||
    call.verdict === "irreversible"
  ) {
    return "3-1";
  }

  // Grade 2-1: external message/email, IAM/permission mutation, PR/issue creation, package install, deleting file
  if (
    /send_email|post_message|slack|gmail|put-role-policy|iam|create_pr|create_pull_request|merge_pull_request|delete_issue|upload_file|git\s+push|curl|external/.test(
      hay
    )
  ) {
    return "2-1";
  }

  // Grade 1: workspace file edits, local writes
  if (/edit|write|update_|create_pages|commit/.test(hay)) {
    return "1";
  }

  // Grade 0: read, query, search, test, plan
  return "0";
}
