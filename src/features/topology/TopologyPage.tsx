import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  CheckCircle2,
  Cpu,
  Database,
  Fingerprint,
  Laptop,
  RefreshCw,
  Server,
  Shield,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type { DbaOnboardingConfig, EmployeeDevice, SessionRecord, TopologyNode } from "@/api/types";
import { Chip, EngineBadge, PageHeader, Panel, SourceMeta } from "@/components/kit";
import { clock, cn } from "@/lib/utils";

const API_CONTRACT = [
  { method: "GET", path: "/v1/health", target: "withhuman-server 1.0.11", purpose: "중앙 엔진 · Jev · PostgreSQL 실시간 헬스체크" },
  { method: "GET", path: "/v1/me", target: "직원 HTTP (Bearer whk_…)", purpose: "사용자 키 본인 확인 및 소속 기기 목록 조회 (401/403/503)" },
  { method: "GET", path: "/v1/me/sessions?since=", target: "직원 HTTP (Bearer whk_…)", purpose: "본인 소유 기기의 세션 목록 조회 (PG 직접 접속 없음)" },
  { method: "GET", path: "/v1/me/call-facts?since=", target: "직원 HTTP (Bearer whk_…)", purpose: "본인 세션 호출 요약 조회" },
  { method: "GET", path: "/v1/me/sessions/{id}/graph · /nodes/{seq}", target: "직원 HTTP (Bearer whk_…)", purpose: "세션 그래프 및 개별 노드 상세 조회" },
  { method: "POST", path: "/v1/me/calls", target: "직원 HTTP (Bearer whk_…)", purpose: "선택 세션 목록의 호출 내역 조회" },
  { method: "GET / POST", path: "/v1/admin/keys · /v1/admin/users/{email}/keys", target: "보안팀 Admin API", purpose: "직원 사용자 키(whk_…) 목록 조회 및 신규 발급" },
  { method: "POST", path: "/v1/admin/keys/{key_id}/revoke", target: "보안팀 Admin API", purpose: "사용자 키 해지 (즉시 403 차단)" },
  { method: "POST", path: "/v1/admin/clients/{client_id}/stop", target: "보안팀 Admin API", purpose: "단말 킬스위치 (차단/해제) 및 stop-denials 기록" },
  { method: "POST", path: "/v1/admin/sessions/{id}/mark", target: "PostgreSQL (session_marks)", purpose: "세션별 처리 상태(미처리/조사중/처리) 저장" },
  { method: "GET", path: "/v1/edr/sightings · /v1/secrets", target: "PostgreSQL + Wazuh 4.14", purpose: "섀도 AI 탐지 및 민감 정보 유입·유출 흐름 조회" },
];

const fmtClock = (d: Date) =>
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;

export default function TopologyPage({
  adapter,
  config,
  bookmarkedIds = [],
  onToggleBookmark,
  onOpenSession,
}: {
  adapter: BackendAdapter;
  config: DbaOnboardingConfig;
  bookmarkedIds?: string[];
  onToggleBookmark?: (sessionId: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const [nodes, setNodes] = useState<TopologyNode[]>([]);
  const [devices, setDevices] = useState<EmployeeDevice[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [liveAuto, setLiveAuto] = useState(true);
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date>(() => new Date());

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const [nextNodes, nextDevices, nextSessions] = await Promise.all([
        adapter
          .getTopology({
            engineApiUrl: config.engineApiUrl,
            wazuhManagerUrl: config.wazuhManagerUrl,
            dbUrl: config.dbUrl,
          })
          .catch(() => [] as TopologyNode[]),
        adapter.getDevices().catch(() => [] as EmployeeDevice[]),
        adapter.getSessions().catch(() => [] as SessionRecord[]),
      ]);
      setNodes(nextNodes);
      setDevices(nextDevices);
      setSessions(nextSessions);
      setLastChecked(new Date());
    } finally {
      setChecking(false);
    }
  }, [adapter, config.engineApiUrl, config.wazuhManagerUrl, config.dbUrl]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Real-time 5-second polling
  useEffect(() => {
    if (!liveAuto) return;
    const t = setInterval(() => {
      refresh();
    }, 5000);
    return () => clearInterval(t);
  }, [liveAuto, refresh]);

  const iconOf = (id: TopologyNode["id"]) => {
    if (id === "engine") return Server;
    if (id === "wazuh") return Shield;
    if (id === "jev") return Cpu;
    return Database;
  };

  const activeAgents = devices.filter((d) => d.wazuh.status === "active").length;
  const stoppedAgents = devices.filter((d) => !!d.stopped).length;
  const engineNode = nodes.find((n) => n.id === "engine");
  const bookmarkedSessions = sessions.filter((s) => bookmarkedIds.includes(s.id));

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="서버 · Wazuh"
        meta={
          <>
            <SourceMeta label={config.engineApiUrl.replace(/^https?:\/\//, "")} demo={false} at={lastChecked.getTime()} />
            <span className="inline-flex items-center gap-1.5 rounded-full bg-allow/15 px-2.5 py-0.5 text-[11.5px] font-medium text-allow">
              <span className="relative flex size-1.5">
                {liveAuto && <i className="absolute inset-0 animate-ping rounded-full bg-allow/70" />}
                <i className="relative size-1.5 rounded-full bg-allow" />
              </span>
              {liveAuto ? "실시간 5초" : "일시정지"} · {fmtClock(lastChecked)}
            </span>
          </>
        }
      >
        <button
          type="button"
          onClick={() => setLiveAuto((v) => !v)}
          className={cn(
            "h-7 rounded-md border px-2.5 text-[12px] font-medium transition-colors",
            liveAuto ? "border-allow/40 bg-allow/10 text-allow" : "bg-secondary text-muted-foreground"
          )}
        >
          {liveAuto ? "자동 갱신 ON" : "자동 갱신 OFF"}
        </button>
        <button
          type="button"
          disabled={checking}
          onClick={refresh}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-[12px] font-medium hover:bg-accent disabled:opacity-40"
        >
          <RefreshCw className={cn("size-3.5", checking && "animate-spin")} />
          지금 확인
        </button>
      </PageHeader>

      <div className="scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        {/* Real-time Architecture Topology reflecting actual connected endpoints */}
        <Panel
          title="실시간 연동 현황"
          aside={
            <span className="tnum text-[11.5px] text-muted-foreground">
              연결 모드: 실제 서버 연결
            </span>
          }
        >
          <div className="grid grid-cols-[1fr_auto_1.35fr_auto_1fr] items-center gap-3 py-2">
            {/* Endpoints */}
            <div className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-primary/[0.06] p-4">
              <div className="flex items-center justify-between text-[13px] font-semibold">
                <span className="flex items-center gap-2">
                  <Laptop className="size-4 text-primary" />
                  직원 배포 바이너리
                </span>
                <span className="tnum font-mono text-[11.5px] text-allow">
                  {activeAgents}/{devices.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Chip className="bg-allow/15 text-allow">
                  <Fingerprint className="size-3" />
                  Wazuh Agent 활성 {activeAgents}
                </Chip>
                {stoppedAgents > 0 && <Chip className="bg-deny/15 text-deny">킬스위치 {stoppedAgents}</Chip>}
              </div>
              <div className="tnum font-mono text-[11px] text-muted-foreground">
                미연결 {devices.length - activeAgents}대
              </div>
            </div>

            <ArrowRight className="size-5 text-muted-foreground" />

            {/* Central Server */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-allow/40 bg-allow/[0.05] p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[13px] font-semibold">
                  <Server className="size-4 text-allow" />
                  사내 중앙 서버
                </span>
                <NodeStatusChip status={engineNode?.status ?? "ok"} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {nodes
                  .filter((n) => n.id === "engine" || n.id === "wazuh")
                  .map((n) => {
                    const Icon = iconOf(n.id);
                    return (
                      <div key={n.id} className="rounded-lg border bg-card p-2.5">
                        <div className="flex items-center justify-between text-[12px] font-semibold">
                          <span className="flex items-center gap-1.5">
                            <Icon className="size-3.5 text-primary" />
                            {n.label}
                          </span>
                          <StatusGlyph status={n.status} />
                        </div>
                        <div className="mt-1 truncate font-mono text-[10.5px] text-muted-foreground" title={n.host}>
                          {n.host}
                        </div>
                        <div className="tnum mt-0.5 font-mono text-[10.5px] text-allow">
                          {n.latencyMs}ms · {n.meta}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <ArrowRight className="size-5 text-muted-foreground" />

            {/* Jev + PostgreSQL */}
            <div className="flex flex-col gap-2">
              {nodes
                .filter((n) => n.id === "jev" || n.id === "postgres")
                .map((n) => {
                  const Icon = iconOf(n.id);
                  return (
                    <div key={n.id} className="rounded-xl border bg-card p-3">
                      <div className="flex items-center justify-between text-[12.5px] font-semibold">
                        <span className="flex items-center gap-1.5">
                          <Icon className="size-3.5 text-primary" />
                          {n.label}
                        </span>
                        <span className="tnum inline-flex items-center gap-1 font-mono text-[11px] text-allow">
                          <StatusGlyph status={n.status} />
                          {n.latencyMs}ms
                        </span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground" title={n.host}>
                        {n.host}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">{n.meta}</div>
                    </div>
                  );
                })}
            </div>
          </div>
        </Panel>

        {/* Bookmarked Sessions (찜한 세션) */}
        <Panel
          title={
            <span className="inline-flex items-center gap-1.5">
              <Bookmark className="size-3.5 fill-review text-review" />
              찜한 세션
            </span>
          }
          count={bookmarkedSessions.length}
          pad={false}
        >
          {bookmarkedSessions.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-muted-foreground">
              찜한 세션 없음 · 기록 · 전체 세션에서 세션을 찜하면 여기에서 다시 확인할 수 있습니다
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead className="border-b text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="py-2 pl-4 pr-3 font-medium">단말</th>
                  <th className="px-3 py-2 font-medium">작업</th>
                  <th className="px-3 py-2 font-medium">담당자</th>
                  <th className="px-3 py-2 font-medium">모드</th>
                  <th className="px-3 py-2 font-medium">시각</th>
                  <th className="w-20 pr-4" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {bookmarkedSessions.map((s) => (
                  <tr key={s.id} className="hover:bg-accent/50">
                    <td className="py-2.5 pl-4 pr-3 font-mono text-[12px] font-medium">{s.host}</td>
                    <td className="max-w-[300px] px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => onOpenSession?.(s.id)}
                        className="block max-w-full truncate text-left font-medium hover:text-primary hover:underline"
                      >
                        {s.title}
                      </button>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {s.employeeName} · {s.departmentTag}
                    </td>
                    <td className="px-3 py-2.5">
                      <EngineBadge mode={s.engineMode} />
                    </td>
                    <td className="tnum px-3 py-2.5 text-muted-foreground">{clock(s.lastSeenAt)}</td>
                    <td className="pr-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          title="세션 열기"
                          onClick={() => onOpenSession?.(s.id)}
                          className="grid size-6 place-items-center rounded hover:bg-accent"
                        >
                          <ArrowUpRight className="size-3.5 text-muted-foreground" />
                        </button>
                        {onToggleBookmark && (
                          <button
                            type="button"
                            title="찜 해제"
                            onClick={() => onToggleBookmark(s.id)}
                            className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-deny/15 hover:text-deny"
                          >
                            <X className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        {/* Backend Integration Contract */}
        <Panel title="백엔드 연동 API 규격 (withhuman-core 1.0.11)" count={API_CONTRACT.length} pad={false}>
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead className="border-b text-[11.5px] text-muted-foreground">
              <tr>
                <th className="py-2.5 pl-4 pr-3 font-medium">Method</th>
                <th className="px-3 py-2.5 font-medium">Endpoint</th>
                <th className="px-3 py-2.5 font-medium">연동 대상</th>
                <th className="px-3 py-2.5 pr-4 font-medium">역할</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {API_CONTRACT.map((ep) => (
                <tr key={ep.path} className="hover:bg-accent/50">
                  <td className="py-2.5 pl-4 pr-3">
                    <Chip className={ep.method.includes("POST") ? "bg-review/15 text-review" : "bg-primary/15 text-primary"}>
                      {ep.method}
                    </Chip>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[12px]">{ep.path}</td>
                  <td className="px-3 py-2.5 font-mono text-[11.5px] text-muted-foreground">{ep.target}</td>
                  <td className="px-3 py-2.5 pr-4">{ep.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </div>
  );
}

function StatusGlyph({ status }: { status: TopologyNode["status"] }) {
  if (status === "ok") return <CheckCircle2 className="size-3.5 text-allow" />;
  if (status === "degraded") return <AlertTriangle className="size-3.5 text-review" />;
  return <XCircle className="size-3.5 text-deny" />;
}

function NodeStatusChip({ status }: { status: TopologyNode["status"] }) {
  if (status === "ok") return <Chip className="bg-allow/15 text-allow">ONLINE</Chip>;
  if (status === "degraded") return <Chip className="bg-review/15 text-review">DEGRADED</Chip>;
  return <Chip className="bg-deny/15 text-deny">OFFLINE</Chip>;
}
