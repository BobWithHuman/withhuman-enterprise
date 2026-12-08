import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Database,
  Eye,
  KeyRound,
  Laptop,
  Loader2,
  Mail,
  MessageSquare,
  OctagonX,
  Pencil,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldOff,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type {
  EmployeeDevice,
  McpServerSummary,
  RiskCapability,
  SecretTrail,
  SessionMarkState,
  SessionRecord,
  ShadowRun,
} from "@/api/types";
import { AgentLogo } from "@/components/AgentLogo";
import { Chip, EngineBadge, PageHeader, Panel, SourceMeta, STATE_META, StateBadge } from "@/components/kit";
import { ago, clock, cn } from "@/lib/utils";

type Tab = "sessions" | "shadow" | "mcp";

const CAP_FILTERS: { key: RiskCapability; label: string; icon: typeof Send }[] = [
  { key: "send", label: "전송", icon: Send },
  { key: "delete", label: "삭제", icon: Trash2 },
  { key: "write", label: "변경", icon: Pencil },
  { key: "read", label: "읽기", icon: Eye },
];

export default function InventoryPage({
  adapter,
  actorName,
  sourceLabel,
  demo,
  onOpenSession,
  onGoSecrets,
  onGoDetect,
}: {
  adapter: BackendAdapter;
  actorName: string;
  sourceLabel: string;
  demo: boolean;
  onOpenSession: (sessionId: string) => void;
  onGoSecrets?: () => void;
  onGoDetect?: () => void;
}) {
  const [devices, setDevices] = useState<EmployeeDevice[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [shadows, setShadows] = useState<ShadowRun[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerSummary[]>([]);
  const [secrets, setSecrets] = useState<SecretTrail[]>([]);
  const [marks, setMarks] = useState<Record<string, SessionMarkState>>({});

  const [windowMin, setWindowMin] = useState(10);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("sessions");
  const [query, setQuery] = useState("");

  // MCP Threat filters (matching screenshot)
  const [onlyRiskyTools, setOnlyRiskyTools] = useState(false);
  const [capFilter, setCapFilter] = useState<RiskCapability | null>(null);

  // Kill Switch modal + Stopped Machines popover + Toast
  const [killModalOpen, setKillModalOpen] = useState(false);
  const [killReason, setKillReason] = useState("");
  const [busyStop, setBusyStop] = useState(false);
  const [stoppedPopOpen, setStoppedPopOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      adapter.getDevices(),
      adapter.getSessions(),
      adapter.getShadowRuns(),
      adapter.getMcpServers(),
      adapter.getSecrets(),
      adapter.getSessionMarks(),
    ]).then(([devs, sess, sh, mcp, secs, m]) => {
      setDevices(devs);
      setSessions(sess);
      setShadows(sh);
      setMcpServers(mcp);
      setSecrets(secs);
      setMarks(m);
      if (devs[0]) setFocusId(devs[0].id);
    });
  }, [adapter]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const currentIdx = Math.max(0, devices.findIndex((d) => d.id === focusId));
  const current = devices[currentIdx] ?? devices[0] ?? null;

  const stepDevice = (delta: number) => {
    if (!devices.length) return;
    const nextIdx = (currentIdx + delta + devices.length) % devices.length;
    setFocusId(devices[nextIdx].id);
  };

  const executeKillSwitch = async (dev: EmployeeDevice, stopped: boolean, reason: string) => {
    setBusyStop(true);
    const updated = await adapter.setDeviceStopped(dev.id, stopped, actorName, reason);
    setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    setKillModalOpen(false);
    setKillReason("");
    setBusyStop(false);
    setToast(stopped ? `${dev.host} 킬스위치 활성화 (모든 호출 차단)` : `${dev.host} 킬스위치 해제됨`);
  };

  const stoppedDevices = useMemo(() => devices.filter((d) => !!d.stopped), [devices]);

  const deviceSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          s.clientId === current?.id &&
          (!query.trim() || [s.title, s.folder, s.id].some((v) => v.toLowerCase().includes(query.toLowerCase())))
      ),
    [sessions, current, query]
  );

  const deviceShadows = useMemo(
    () =>
      shadows.filter(
        (s) =>
          s.clientId === current?.id &&
          (!query.trim() || [s.agent, s.command, s.project ?? ""].some((v) => v.toLowerCase().includes(query.toLowerCase())))
      ),
    [shadows, current, query]
  );

  const deviceMcp = useMemo(
    () =>
      mcpServers.filter(
        (m) =>
          current &&
          m.clientIds.includes(current.id) &&
          (!query.trim() || m.name.toLowerCase().includes(query.toLowerCase()))
      ),
    [mcpServers, current, query]
  );

  const deviceSecrets = useMemo(() => secrets.filter((s) => s.clientId === current?.id), [secrets, current]);

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="인벤토리"
        meta={<SourceMeta label={sourceLabel} demo={demo} at={Date.now()} />}
      >
        <div className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12px]">
          <span className="text-muted-foreground">활동 기준</span>
          <select
            value={windowMin}
            onChange={(e) => setWindowMin(Number(e.target.value))}
            className="bg-transparent font-medium outline-none"
          >
            {[10, 30, 60].map((m) => (
              <option key={m} value={m}>
                최근 {m}분
              </option>
            ))}
          </select>
        </div>

        {/* Stopped Machines Pill + Popover */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setStoppedPopOpen((v) => !v)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-semibold transition-colors",
              stoppedDevices.length > 0
                ? "border-deny/50 bg-deny/12 text-deny hover:bg-deny/20"
                : "border-border bg-card text-foreground hover:bg-accent"
            )}
          >
            <OctagonX className="size-3.5" />
            멈춘 기기
            <span className="tnum">{stoppedDevices.length}</span>
          </button>

          {stoppedPopOpen && (
            <div className="absolute right-0 z-40 mt-1.5 w-[320px] rounded-xl border bg-popover p-3 shadow-xl">
              <div className="mb-2 flex items-center justify-between text-[12px] font-semibold">
                <span>멈춘 기기 ({stoppedDevices.length})</span>
                <button type="button" onClick={() => setStoppedPopOpen(false)} className="text-muted-foreground hover:text-foreground">
                  ✕
                </button>
              </div>
              {stoppedDevices.length === 0 ? (
                <div className="py-4 text-center text-[12px] text-muted-foreground">차단된 기기 없음</div>
              ) : (
                <div className="flex flex-col gap-2">
                  {stoppedDevices.map((d) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border bg-card p-2.5 text-[12px]">
                      <div className="min-w-0">
                        <div className="truncate font-semibold">
                          {d.host} <span className="font-normal text-muted-foreground">({d.employeeName})</span>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">{d.stopped?.reason}</div>
                      </div>
                      <button
                        type="button"
                        disabled={busyStop}
                        onClick={() => executeKillSwitch(d, false, "")}
                        className="shrink-0 rounded-md bg-allow/15 px-2.5 py-1 text-[11.5px] font-semibold text-allow hover:bg-allow/25"
                      >
                        풀기
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </PageHeader>

      <div className="scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
        {/* Top Row: Left MCP Threat Chips (7 cols) + Right Inventory Device Bag (5 cols) */}
        <div className="grid shrink-0 grid-cols-12 gap-4">
          {/* Left: MCP 위협 */}
          <Panel
            className="col-span-7 min-w-0"
            title="MCP 위협"
            aside={
              <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted-foreground">
                <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-deny" />차단</span>
                <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-review" />사용자 확인</span>
                <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full bg-read" />허용</span>
                <span className="inline-flex items-center gap-1"><i className="size-2 rounded-full border border-dashed border-muted-foreground" />호출 없음</span>
                <span className="inline-flex items-center gap-1"><i className="size-1.5 rounded-full bg-primary" />고른 기기</span>
              </div>
            }
          >
            {/* Filter pills bar */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOnlyRiskyTools((v) => !v)}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors",
                  onlyRiskyTools ? "border-deny/50 bg-deny/15 text-deny" : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
                )}
              >
                위험만
              </button>
              <span className="mx-0.5 h-4 w-px bg-border" />
              {CAP_FILTERS.map(({ key, label, icon: Icon }) => {
                const active = capFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCapFilter(active ? null : key)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors",
                      active ? "border-primary/50 bg-primary/15 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3" />
                    {label}
                  </button>
                );
              })}
              {current && (
                <span className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-secondary/70 px-2.5 font-mono text-[11.5px]">
                  <Laptop className="size-3 text-muted-foreground" />
                  {current.host}
                </span>
              )}
            </div>

            {/* MCP Server Rows with interactive tool pills */}
            <div className="scroll flex h-[288px] flex-col divide-y overflow-y-auto pr-1">
              {mcpServers.map((srv) => {
                const visibleTools = srv.tools.filter((t) => {
                  if (onlyRiskyTools && t.riskScore < 60 && t.denied === 0) return false;
                  if (capFilter && !t.capabilities.includes(capFilter)) return false;
                  return true;
                });
                if (visibleTools.length === 0) return null;
                const totalCalls = srv.tools.reduce((a, t) => a + t.calls, 0);
                const maxRisk = Math.max(...srv.tools.map((t) => t.riskScore), 0);

                return (
                  <div key={srv.name} className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-3 py-3 first:pt-1">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <Server className="size-3.5 text-muted-foreground" />
                        <span className="font-mono text-[12.5px] font-semibold">{srv.name}</span>
                        <span
                          className={cn(
                            "tnum rounded px-1.5 py-0.2 text-[10.5px] font-semibold",
                            maxRisk >= 80 ? "bg-deny/15 text-deny" : "bg-secondary text-muted-foreground"
                          )}
                        >
                          {maxRisk}
                        </span>
                      </div>
                      <span className="tnum text-[11px] text-muted-foreground">
                        단말 {srv.clientIds.length} · 호출 {totalCalls.toLocaleString()}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {visibleTools.map((t) => {
                        const onPicked = current ? t.clientIds.includes(current.id) : false;
                        const noCalls = t.calls === 0;
                        const tone = noCalls
                          ? "border-dashed border-border bg-transparent text-muted-foreground"
                          : t.denied > 0
                            ? "border-deny/45 bg-deny/15 text-foreground"
                            : t.riskScore >= 65
                              ? "border-review/45 bg-review/15 text-foreground"
                              : "border-read/35 bg-read/12 text-foreground";
                        const CapIcon = t.capabilities.includes("delete")
                          ? Trash2
                          : t.capabilities.includes("send")
                            ? Send
                            : t.capabilities.includes("write")
                              ? Pencil
                              : Eye;

                        return (
                          <span
                            key={t.name}
                            className={cn(
                              "relative inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-mono text-[11.5px]",
                              tone
                            )}
                          >
                            {onPicked && (
                              <i
                                title={`${current?.host}에서 호출함`}
                                className="absolute -top-0.5 -left-0.5 size-2 rounded-full bg-primary ring-2 ring-card"
                              />
                            )}
                            <CapIcon className="size-3 shrink-0 opacity-75" />
                            <span className={cn(t.denied > 0 && "font-semibold")}>{t.name}</span>
                            {t.calls > 0 && <span className="tnum text-[11px] opacity-70">{t.calls}</span>}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>

          {/* Right: 인벤토리 Device Bag + Real Kill Switch */}
          <Panel className="col-span-5 min-w-0" title="인벤토리">
            {current && (
              <div className="flex h-[328px] flex-col gap-3">
                {/* Device Selector + Up/Down + Kill Switch Button */}
                <div className="flex items-center gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border bg-secondary/40 px-2.5 py-1.5">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card shadow-2xs">
                      <Laptop className="size-4 text-muted-foreground" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <select
                        value={current.id}
                        onChange={(e) => setFocusId(e.target.value)}
                        className="w-full truncate bg-transparent text-[13px] font-semibold outline-none"
                      >
                        {devices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.host} ({d.employeeName} · {d.departmentTag})
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{STATE_META[current.state].label}</span>
                        <span>·</span>
                        <span className="tnum">{ago(current.lastSeen)}</span>
                        <span>·</span>
                        <span className="font-mono">{current.id}</span>
                      </div>
                    </div>
                    <span className="tnum shrink-0 font-mono text-[11px] text-muted-foreground">
                      {currentIdx + 1}/{devices.length}
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => stepDevice(-1)}
                      className="grid size-5 place-items-center rounded border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <ChevronUp className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepDevice(1)}
                      className="grid size-5 place-items-center rounded border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <ChevronDown className="size-3.5" />
                    </button>
                  </div>

                  {/* Kill Switch Trigger */}
                  {current.stopped ? (
                    <button
                      type="button"
                      disabled={busyStop}
                      onClick={() => executeKillSwitch(current, false, "")}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-deny px-3 text-[12px] font-semibold text-white shadow-xs hover:brightness-110 disabled:opacity-40"
                    >
                      {busyStop ? <Loader2 className="size-3.5 animate-spin" /> : <OctagonX className="size-3.5" />}
                      멈춤 풀기
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyStop || current.state === "unregistered"}
                      onClick={() => setKillModalOpen(true)}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-deny/50 bg-deny/8 px-3 text-[12px] font-semibold text-deny hover:bg-deny/15 disabled:opacity-40"
                    >
                      <OctagonX className="size-3.5" />
                      킬스위치
                    </button>
                  )}
                </div>

                {/* 4 Pastel Metric Tiles (matching screenshot) */}
                <div className="grid grid-cols-4 gap-2">
                  <MiniTile
                    icon={ShieldAlert}
                    label="차단"
                    value={current.denyCount}
                    sub={`호출 ${current.callsCount}`}
                    cls="border-deny/35 bg-deny/10 text-deny"
                    onClick={onGoDetect}
                  />
                  <MiniTile
                    icon={KeyRound}
                    label="민감 정보"
                    value={deviceSecrets.length}
                    sub={`막음 ${deviceSecrets.filter((s) => s.status === "blocked").length}`}
                    cls="border-border bg-secondary/50 text-foreground"
                    onClick={onGoSecrets}
                  />
                  <MiniTile
                    icon={Clock}
                    label="처리 대기"
                    value={current.reviewCount}
                    sub={`탐지 ${current.denyCount + current.reviewCount}`}
                    cls="border-review/35 bg-review/10 text-review"
                    onClick={onGoDetect}
                  />
                  <MiniTile
                    icon={ShieldOff}
                    label="섀도 AI"
                    value={current.shadowCount}
                    sub={`실행 ${deviceShadows.length}`}
                    cls={current.shadowCount > 0 ? "border-deny/35 bg-deny/10 text-deny" : "border-border bg-secondary/50 text-foreground"}
                    onClick={() => setTab("shadow")}
                  />
                </div>

                {/* Agents & MCP Square Brand Tiles (only real brand icons — no raw 2-letter text boxes) */}
                {(() => {
                  const shadowAgentNames = [...new Set(deviceShadows.map((s) => s.agent).filter((a) => a !== current.agent))];
                  const totalAgents = (current.agent ? 1 : 0) + shadowAgentNames.length;
                  return (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
                        <span>에이전트 {totalAgents}</span>
                        <span>MCP {deviceMcp.length}</span>
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                        {current.agent && (
                          <div className="flex flex-col items-center gap-1" title={`${current.agent} · 보호됨`}>
                            <div className="relative grid size-10 place-items-center rounded-xl border bg-card">
                              <AgentLogo kind={current.agent} size={20} />
                              <span className="absolute -right-1 -bottom-1 grid size-3.5 place-items-center rounded-full bg-allow text-white">
                                <Check className="size-2.5" strokeWidth={3} />
                              </span>
                            </div>
                            <span className="max-w-[56px] truncate text-[10.5px] text-muted-foreground">{agentShortName(current.agent)}</span>
                          </div>
                        )}
                        {shadowAgentNames.map((sa) => (
                          <div key={sa} className="flex flex-col items-center gap-1" title={`${sa} · 섀도 AI (훅 미설치)`}>
                            <div className="relative grid size-10 place-items-center rounded-xl border border-deny/40 bg-deny/[0.06]">
                              <AgentLogo kind={sa} size={20} />
                              <span className="absolute -right-1 -bottom-1 grid size-3.5 place-items-center rounded-full bg-deny text-white">
                                <ShieldOff className="size-2.5" strokeWidth={2.5} />
                              </span>
                            </div>
                            <span className="max-w-[56px] truncate text-[10.5px] text-deny">{agentShortName(sa)}</span>
                          </div>
                        ))}
                        {totalAgents > 0 && deviceMcp.length > 0 && <span className="h-8 w-px bg-border" />}
                        {deviceMcp.map((m) => (
                          <button
                            key={m.name}
                            type="button"
                            onClick={() => setTab("mcp")}
                            className="flex flex-col items-center gap-1 hover:opacity-80"
                            title={`${m.name} MCP`}
                          >
                            <div className="grid size-10 place-items-center rounded-xl border bg-card">
                              <McpIcon name={m.name} />
                            </div>
                            <span className="max-w-[52px] truncate text-[10.5px] text-muted-foreground">{m.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Recent Work — synced with 보안 현황 → 세션별 상황 */}
                <div className="flex min-h-0 flex-1 flex-col gap-1">
                  <span className="text-[11.5px] text-muted-foreground">최근 작업 {deviceSessions.length}</span>
                  <div className="scroll flex flex-1 flex-col gap-1 overflow-y-auto">
                    {deviceSessions.slice(0, 3).map((s) => {
                      const calls = s.turns.flatMap((t) => t.calls);
                      const deny = calls.filter((c) => c.verdict === "deny").length;
                      const review = calls.filter((c) => c.verdict === "review" || c.verdict === "irreversible").length;
                      const mark = marks[s.id] ?? "unhandled";
                      const dotColor = mark === "closed" ? "var(--allow)" : mark === "reviewing" ? "var(--review)" : "var(--primary)";
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => onOpenSession(s.id)}
                          className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] hover:bg-accent/60"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <i className="size-1.5 shrink-0 rounded-full" style={{ background: dotColor }} />
                            <span className="truncate font-medium">{s.title}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                            {deny > 0 && <Chip className="bg-deny/15 text-deny">차단 {deny}</Chip>}
                            {review > 0 && <Chip className="bg-review/15 text-review">확인 {review}</Chip>}
                            <span className="tnum">{ago(s.lastSeenAt)}</span>
                          </span>
                        </button>
                      );
                    })}
                    {deviceSessions.length === 0 && (
                      <div className="py-3 text-[12px] text-muted-foreground">최근 작업 없음</div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </Panel>
        </div>

        {/* Bottom: Selected Device Tabs & Table */}
        <Panel
          pad={false}
          className="min-h-[260px] flex-1"
          title={
            current ? (
              <div className="flex items-center gap-2.5">
                <Laptop className="size-4 text-muted-foreground" />
                <span>{current.host}</span>
                <span className="text-[12px] font-normal text-muted-foreground">
                  {current.employeeName} · {current.department}
                </span>
                <div className="ml-2 inline-flex rounded-lg bg-secondary p-0.5 text-[12px] font-normal">
                  {(
                    [
                      ["sessions", "세션", deviceSessions.length],
                      ["shadow", "섀도 AI", deviceShadows.length],
                      ["mcp", "MCP", deviceMcp.length],
                    ] as [Tab, string, number][]
                  ).map(([k, label, cnt]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setTab(k)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-2.5 py-0.5 font-medium",
                        tab === k ? "bg-card text-foreground shadow-2xs" : "text-muted-foreground"
                      )}
                    >
                      {label}
                      <span className={cn("tnum rounded-full bg-secondary px-1.5 text-[10.5px]", k === "shadow" && cnt > 0 && "bg-deny/15 text-deny")}>
                        {cnt}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              "단말 선택"
            )
          }
          aside={
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="검색"
                className="h-7 w-44 rounded-md border bg-background pl-8 pr-2 text-[12px] outline-none focus:border-primary"
              />
            </div>
          }
        >
          <div className="scroll h-full overflow-auto">
            {tab === "sessions" && (
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead className="border-b text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="py-2.5 pl-4 pr-3 font-medium">상태</th>
                    <th className="px-3 py-2.5 font-medium">작업</th>
                    <th className="px-3 py-2.5 font-medium">호출</th>
                    <th className="px-3 py-2.5 font-medium">엔진 모드</th>
                    <th className="px-3 py-2.5 pr-4 font-medium">끝</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {deviceSessions.map((s) => {
                    const calls = s.turns.flatMap((t) => t.calls);
                    const deny = calls.filter((c) => c.verdict === "deny").length;
                    const review = calls.filter((c) => c.verdict === "review" || c.verdict === "irreversible").length;
                    return (
                      <tr key={s.id} onClick={() => onOpenSession(s.id)} className="cursor-pointer hover:bg-accent/50">
                        <td className="py-2.5 pl-4 pr-3">
                          <StateBadge state={s.endedAt ? "idle" : "running"} />
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="mr-2 font-mono text-[11.5px] text-muted-foreground">{s.folder}</span>
                          <span className="font-medium">{s.title}</span>
                          <ArrowUpRight className="ml-1 inline size-3.5 text-muted-foreground" />
                        </td>
                        <td className="tnum px-3 py-2.5">
                          <span className="font-semibold">{calls.length}</span>
                          {review > 0 && <span className="ml-2 text-review">확인 {review}</span>}
                          {deny > 0 && <span className="ml-2 text-deny">차단 {deny}</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          <EngineBadge mode={s.engineMode} />
                        </td>
                        <td className="tnum px-3 py-2.5 pr-4 text-muted-foreground">
                          {s.endedAt ? `${clock(s.endedAt)} · 종료` : "진행 중"}
                        </td>
                      </tr>
                    );
                  })}
                  {deviceSessions.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-muted-foreground">
                        세션 없음
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {tab === "shadow" && (
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead className="border-b text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="py-2.5 pl-4 pr-3 font-medium">에이전트</th>
                    <th className="px-3 py-2.5 font-medium">탐지 명령 (Wazuh EDR)</th>
                    <th className="px-3 py-2.5 font-medium">사유</th>
                    <th className="px-3 py-2.5 font-medium">스캔</th>
                    <th className="px-3 py-2.5 pr-4 font-medium">마지막 탐지</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {deviceShadows.map((sh) => (
                    <tr key={sh.id} className="hover:bg-accent/50">
                      <td className="py-2.5 pl-4 pr-3 font-mono font-medium">{sh.agent}</td>
                      <td className="max-w-[360px] truncate px-3 py-2.5 font-mono text-[11.5px]">{sh.command}</td>
                      <td className="px-3 py-2.5">
                        <Chip className="bg-deny/15 text-deny">
                          {sh.why === "unregistered" ? "미등록 단말" : sh.why === "project" ? "훅 미설치 폴더" : "세션 없음"}
                        </Chip>
                      </td>
                      <td className="tnum px-3 py-2.5 font-mono">{sh.scans}</td>
                      <td className="tnum px-3 py-2.5 pr-4 text-muted-foreground">{ago(sh.lastSeen)}</td>
                    </tr>
                  ))}
                  {deviceShadows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-muted-foreground">
                        섀도 AI 탐지 없음
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {tab === "mcp" && (
              <table className="w-full border-collapse text-left text-[12.5px]">
                <thead className="border-b text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="py-2.5 pl-4 pr-3 font-medium">서버</th>
                    <th className="px-3 py-2.5 font-medium">전송</th>
                    <th className="px-3 py-2.5 font-medium">도구</th>
                    <th className="px-3 py-2.5 pr-4 font-medium">마지막 호출</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {deviceMcp.map((m) => (
                    <tr key={m.name} className="hover:bg-accent/50">
                      <td className="py-2.5 pl-4 pr-3 font-mono font-semibold">{m.name}</td>
                      <td className="px-3 py-2.5">
                        <Chip>{m.transport === "local" ? "로컬" : "원격"}</Chip>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11.5px] text-muted-foreground">
                        {m.tools.map((t) => t.name).join(", ")}
                      </td>
                      <td className="tnum px-3 py-2.5 pr-4 text-muted-foreground">{ago(m.lastCalledAt)}</td>
                    </tr>
                  ))}
                  {deviceMcp.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-muted-foreground">
                        연결된 MCP 서버 없음
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </Panel>
      </div>

      {/* Kill Switch Confirmation Modal (exact core-1.0.11 StopClientRequest) */}
      {killModalOpen && current && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 backdrop-blur-[1px]" onClick={() => setKillModalOpen(false)}>
          <div className="flex w-[400px] max-w-[calc(100vw-32px)] flex-col gap-4 rounded-2xl border bg-popover p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-deny/15 text-deny">
                <OctagonX className="size-5" />
              </span>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold">킬스위치</div>
                <div className="truncate font-mono text-[12px] text-muted-foreground">
                  {current.host} · {current.employeeName} ({current.id})
                </div>
              </div>
            </div>
            <label className="flex flex-col gap-1.5 text-[12px] text-muted-foreground">
              사유
              <input
                autoFocus
                value={killReason}
                onChange={(e) => setKillReason(e.target.value)}
                placeholder="유출 의심 · 조사 중"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && killReason.trim()) executeKillSwitch(current, true, killReason.trim());
                }}
                className="h-9 rounded-lg border bg-background px-3 text-[13px] text-foreground outline-none focus:border-deny"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setKillModalOpen(false)}
                className="h-8 rounded-lg px-3 text-[12.5px] font-medium text-muted-foreground hover:bg-accent"
              >
                취소
              </button>
              <button
                type="button"
                disabled={!killReason.trim() || busyStop}
                onClick={() => executeKillSwitch(current, true, killReason.trim())}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-deny px-3.5 text-[12.5px] font-semibold text-white hover:brightness-110 disabled:opacity-40"
              >
                {busyStop ? <Loader2 className="size-3.5 animate-spin" /> : <OctagonX className="size-3.5" />}
                멈추기
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border bg-popover px-4 py-2 text-[12.5px] font-medium shadow-xl">
            <Check className="size-3.5 text-allow" />
            {toast}
          </span>
        </div>
      )}
    </div>
  );
}

function agentShortName(a: string): string {
  const k = a.toLowerCase();
  if (k.includes("claude")) return "Claude";
  if (k.includes("codex")) return "Codex";
  if (k.includes("cursor")) return "Cursor";
  if (k.includes("copilot")) return "Copilot";
  if (k.includes("antigravity")) return "Antigravity";
  if (k.includes("openclaw")) return "OpenClaw";
  if (k.includes("hermes")) return "Hermes";
  return a;
}

function McpIcon({ name }: { name: string }) {
  const k = name.toLowerCase();
  if (k.includes("github")) return <AgentLogo kind="copilot" size={18} />;
  if (k.includes("postgres")) return <Database className="size-4 text-[#4e8fd0]" />;
  if (k.includes("slack")) return <MessageSquare className="size-4 text-[#e0436a]" />;
  if (k.includes("gmail") || k.includes("mail")) return <Mail className="size-4 text-[#f47e3f]" />;
  if (k.includes("stripe")) return <CreditCard className="size-4 text-[#714bd0]" />;
  return <Server className="size-4 text-muted-foreground" />;
}

function MiniTile({
  icon: Icon,
  label,
  value,
  sub,
  cls,
  onClick,
}: {
  icon: typeof ShieldAlert;
  label: string;
  value: number;
  sub: string;
  cls: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("flex flex-col gap-1 rounded-xl border p-2.5 text-left transition-colors hover:brightness-95", cls)}
    >
      <span className="inline-flex items-center gap-1 text-[11px] opacity-85">
        <Icon className="size-3" />
        {label}
      </span>
      <span className="tnum text-[18px] leading-none font-bold">{value}</span>
      <span className="tnum truncate text-[10.5px] opacity-75">{sub}</span>
    </button>
  );
}
