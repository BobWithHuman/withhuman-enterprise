import { CheckCircle2, Clock, Loader2, Send, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type { EmployeeOnboardingConfig, EmployeeRequest, RequestKind } from "@/api/types";
import { Chip, PageHeader, Panel } from "@/components/kit";
import { ago, cn } from "@/lib/utils";

const KIND_META: Record<RequestKind, { label: string; placeholder: string }> = {
  unblock_call: { label: "차단 호출 예외", placeholder: "예: curl -X POST https://api.internal/..." },
  allow_mcp: { label: "MCP 도구 허용", placeholder: "예: slack · #pay-alerts (post_message)" },
  change_mode: { label: "엔진 모드 변경", placeholder: "예: enforce → shadow (테스트 기간)" },
  release_killswitch: { label: "킬스위치 해제", placeholder: "예: 단말 차단 해제 요청" },
};

export default function EmployeeRequestsPage({
  adapter,
  config,
}: {
  adapter: BackendAdapter;
  config: EmployeeOnboardingConfig;
}) {
  const [requests, setRequests] = useState<EmployeeRequest[]>([]);
  const [kind, setKind] = useState<RequestKind>("allow_mcp");
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = () => adapter.getRequests({ clientId: config.wazuhClientId }).then(setRequests);

  useEffect(() => {
    load();
  }, [adapter, config.wazuhClientId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim() || !reason.trim()) return;
    setSubmitting(true);
    await adapter.createRequest({
      kind,
      clientId: config.wazuhClientId,
      employeeName: config.employeeName,
      department: config.department,
      departmentTag: config.departmentTag,
      host: config.wazuhAgentName,
      target: target.trim(),
      reason: reason.trim(),
    });
    setTarget("");
    setReason("");
    await load();
    setSubmitting(false);
  };

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="요청"
        meta={
          <>
            <Chip>{config.employeeName} · {config.departmentTag}</Chip>
            <span className="font-mono text-[11.5px]">{config.wazuhClientId}</span>
          </>
        }
      />

      <div className="scroll grid min-h-0 flex-1 grid-cols-[380px_minmax(0,1fr)] gap-4 overflow-y-auto p-5">
        {/* Left: New Request Form */}
        <Panel title="새 요청 보내기" className="h-fit">
          <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 text-[12.5px]">
            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">요청 유형</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(KIND_META) as RequestKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    className={cn(
                      "h-8 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
                      kind === k
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {KIND_META[k].label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">대상</span>
              <input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={KIND_META[kind].placeholder}
                className="h-8 rounded-lg border bg-background px-2.5 font-mono text-[12px] outline-none focus:border-primary"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">사유</span>
              <textarea
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="업무 목적 및 필요한 범위를 입력하세요"
                className="resize-none rounded-lg border bg-background p-2.5 text-[12.5px] outline-none focus:border-primary"
              />
            </label>

            <button
              type="submit"
              disabled={submitting || !target.trim() || !reason.trim()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground hover:brightness-105 disabled:opacity-40"
            >
              {submitting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-3.5" />}
              요청 전송
            </button>
          </form>
        </Panel>

        {/* Right: My Submitted Requests */}
        <Panel title="내 요청 내역" count={requests.length} pad={false} className="min-h-[320px]">
          <div className="scroll h-full divide-y overflow-y-auto">
            {requests.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 px-4 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusTag status={r.status} />
                    <Chip>{KIND_META[r.kind].label}</Chip>
                    <span className="font-mono text-[12px] font-semibold">{r.target}</span>
                  </div>
                  <span className="tnum text-[11.5px] text-muted-foreground">{ago(r.createdAt)}</span>
                </div>
                <div className="text-[12.5px] text-foreground/90">{r.reason}</div>
                {r.responseNote && (
                  <div className="rounded-lg bg-secondary/70 px-3 py-2 text-[12px]">
                    <span className="mr-2 font-semibold text-primary">{r.resolvedBy ?? "DBA"}</span>
                    <span>{r.responseNote}</span>
                  </div>
                )}
              </div>
            ))}
            {requests.length === 0 && (
              <div className="grid h-48 place-items-center text-[12.5px] text-muted-foreground">보낸 요청 없음</div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function StatusTag({ status }: { status: EmployeeRequest["status"] }) {
  if (status === "approved") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-allow/15 px-2 py-0.5 text-[11px] font-semibold text-allow">
        <CheckCircle2 className="size-3" />
        승인됨
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-deny/15 px-2 py-0.5 text-[11px] font-semibold text-deny">
        <XCircle className="size-3" />
        반려됨
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-review/15 px-2 py-0.5 text-[11px] font-semibold text-review">
      <Clock className="size-3" />
      대기 중
    </span>
  );
}
