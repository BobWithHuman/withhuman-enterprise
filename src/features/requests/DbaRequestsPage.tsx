import { Check, CheckCircle2, Clock, Fingerprint, Tag, X, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type { DepartmentTag, EmployeeRequest, RequestKind, RequestStatus } from "@/api/types";
import { Chip, PageHeader, Panel } from "@/components/kit";
import { ago, cn } from "@/lib/utils";

const KIND_LABEL: Record<RequestKind, string> = {
  unblock_call: "차단 호출 예외",
  allow_mcp: "MCP 도구 허용",
  change_mode: "엔진 모드 변경",
  release_killswitch: "킬스위치 해제",
};

export default function DbaRequestsPage({
  adapter,
  actorName,
  onResolved,
}: {
  adapter: BackendAdapter;
  actorName: string;
  onResolved?: () => void;
}) {
  const [requests, setRequests] = useState<EmployeeRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState<RequestStatus | "all">("pending");
  const [tagFilter, setTagFilter] = useState<DepartmentTag | "all">("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = () => adapter.getRequests().then(setRequests);

  useEffect(() => {
    load();
  }, [adapter]);

  const filtered = useMemo(
    () =>
      requests.filter((r) => {
        if (statusFilter !== "all" && r.status !== statusFilter) return false;
        if (tagFilter !== "all" && r.departmentTag !== tagFilter) return false;
        return true;
      }),
    [requests, statusFilter, tagFilter]
  );

  const handleAction = async (id: string, status: "approved" | "rejected") => {
    setBusyId(id);
    await adapter.resolveRequest(id, status, actorName, notes[id] ?? "");
    await load();
    onResolved?.();
    setBusyId(null);
  };

  const pendingCount = requests.filter((r) => r.status === "pending").length;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="문의"
        meta={
          <>
            <Chip className={pendingCount > 0 ? "bg-review/15 text-review" : undefined}>대기 {pendingCount}</Chip>
            <Chip>전체 {requests.length}</Chip>
          </>
        }
      >
        <div className="inline-flex rounded-lg border bg-card p-0.5 text-[12px]">
          {(
            [
              ["pending", "대기 중"],
              ["approved", "승인"],
              ["rejected", "반려"],
              ["all", "전체"],
            ] as [RequestStatus | "all", string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatusFilter(k)}
              className={cn(
                "h-6 rounded-md px-2.5 font-medium transition-colors",
                statusFilter === k ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-lg border bg-card p-0.5 text-[12px]">
          {(["all", "개발", "보안", "운영"] as (DepartmentTag | "all")[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTagFilter(t)}
              className={cn(
                "h-6 rounded-md px-2 font-medium transition-colors",
                tagFilter === t ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t === "all" ? "전 부서" : t}
            </button>
          ))}
        </div>
      </PageHeader>

      <div className="scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        <Panel title="문의 목록" count={filtered.length} pad={false} className="min-h-[300px] flex-1">
          <div className="scroll h-full divide-y overflow-y-auto">
            {filtered.map((r) => (
              <div key={r.id} className="flex flex-col gap-2.5 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {r.status === "pending" ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-review/15 px-2 py-0.5 text-[11px] font-semibold text-review">
                        <Clock className="size-3" />
                        대기 중
                      </span>
                    ) : r.status === "approved" ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-allow/15 px-2 py-0.5 text-[11px] font-semibold text-allow">
                        <CheckCircle2 className="size-3" />
                        승인됨
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-deny/15 px-2 py-0.5 text-[11px] font-semibold text-deny">
                        <XCircle className="size-3" />
                        반려됨
                      </span>
                    )}
                    <Chip className={r.kind === "release_killswitch" ? "bg-deny/15 text-deny" : undefined}>
                      {KIND_LABEL[r.kind]}
                    </Chip>
                    <span className="font-semibold">{r.employeeName}</span>
                    <span className="text-[12px] text-muted-foreground">{r.department}</span>
                    <Chip>
                      <Tag className="size-2.5" />
                      {r.departmentTag}
                    </Chip>
                    <span className="inline-flex items-center gap-1 font-mono text-[11.5px] text-muted-foreground">
                      <Fingerprint className="size-3 text-primary" />
                      {r.clientId} · {r.host}
                    </span>
                  </div>
                  <span className="tnum text-[11.5px] text-muted-foreground">{ago(r.createdAt)}</span>
                </div>

                <div className="rounded-lg bg-secondary/50 px-3 py-2 text-[12.5px]">
                  <div className="font-mono text-[12px] font-semibold text-foreground">{r.target}</div>
                  <div className="mt-1 text-foreground/85">{r.reason}</div>
                </div>

                {r.status === "pending" ? (
                  <div className="flex items-center gap-2 pt-0.5">
                    <input
                      value={notes[r.id] ?? ""}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      placeholder="처리 메모 (선택)"
                      className="h-8 flex-1 rounded-lg border bg-background px-2.5 text-[12px] outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => handleAction(r.id, "rejected")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-deny/40 bg-deny/10 px-3 text-[12px] font-semibold text-deny hover:bg-deny/20 disabled:opacity-40"
                    >
                      <X className="size-3.5" />
                      반려
                    </button>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => handleAction(r.id, "approved")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-allow px-3 text-[12px] font-semibold text-white hover:brightness-105 disabled:opacity-40"
                    >
                      <Check className="size-3.5" />
                      {r.kind === "release_killswitch" ? "승인 · 킬스위치 해제" : "승인"}
                    </button>
                  </div>
                ) : (
                  r.responseNote && (
                    <div className="text-[12px] text-muted-foreground">
                      <b className="mr-1.5 text-foreground">{r.resolvedBy}</b>
                      {r.responseNote}
                    </div>
                  )
                )}
              </div>
            ))}
            {filtered.length === 0 && (
              <div className="grid h-48 place-items-center text-[12.5px] text-muted-foreground">요청 없음</div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
