import { ArrowDownWideNarrow, ArrowUpRight, Clock, Globe, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BackendAdapter } from "@/api/client";
import type { SessionMarkState, SessionRecord, ToolCall, ToolGrade } from "@/api/types";
import { EngineBadge, Legend, PageHeader, Panel, SourceMeta } from "@/components/kit";
import { GRADE_META, gradeRank, isHighRiskGrade, resolveToolGrade } from "@/lib/grade";
import { clock, cn } from "@/lib/utils";

const PERIODS: [number, string][] = [
  [1, "24시간"],
  [7, "7일"],
  [30, "30일"],
  [0, "전체"],
];

type KpiKey = "deny" | "review" | "allow" | "high_risk_ran";
type RankBy = "session" | "client" | "tool";
type SortBy = "risk" | "time";

/**
 * 3 approval states for non-allow calls:
 * - tool_blocked (tier 3): engine itself returned deny
 * - user_approved (tier 2): engine requested review, user allowed (ran === true)
 * - user_rejected (tier 1): engine requested review, user rejected (ran === false)
 */
type ApprovalStatus = "tool_blocked" | "user_approved" | "user_rejected";

const APPROVAL_META: Record<ApprovalStatus, { tier: number; label: string; badgeClass: string }> = {
  tool_blocked: {
    tier: 3,
    label: "도구 차단",
    badgeClass: "bg-deny/15 text-deny",
  },
  user_approved: {
    tier: 2,
    label: "사용자 승인 허용",
    badgeClass: "bg-primary/15 text-primary",
  },
  user_rejected: {
    tier: 1,
    label: "사용자 승인 거부",
    badgeClass: "bg-review/15 text-review",
  },
};

const KPI_META: { key: KpiKey; label: string; color: string }[] = [
  { key: "deny", label: "차단", color: "var(--deny)" },
  { key: "review", label: "확인 요청", color: "var(--review)" },
  { key: "allow", label: "허용", color: "var(--allow)" },
  { key: "high_risk_ran", label: "고위험 실행", color: "var(--catch)" },
];

const MARK_DOT: Record<SessionMarkState, { label: string; color: string }> = {
  unhandled: { label: "미처리", color: "var(--primary)" },
  reviewing: { label: "조사중", color: "var(--review)" },
  closed: { label: "처리", color: "var(--allow)" },
};

function classifyApproval(c: ToolCall): ApprovalStatus {
  if (c.verdict === "deny") return "tool_blocked";
  return c.ran ? "user_approved" : "user_rejected";
}

function isEngineReview(c: ToolCall): boolean {
  return c.verdict === "review" || c.verdict === "irreversible";
}

function isHighRiskExecuted(c: ToolCall): boolean {
  return c.ran && isHighRiskGrade(resolveToolGrade(c));
}

export default function DetectPage({
  adapter,
  actorName = "보안담당자",
  sourceLabel,
  demo,
  onOpenSession,
}: {
  adapter: BackendAdapter;
  actorName?: string;
  sourceLabel: string;
  demo: boolean;
  onOpenSession: (sessionId: string) => void;
}) {
  const [calls, setCalls] = useState<ToolCall[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [marks, setMarks] = useState<Record<string, SessionMarkState>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [days, setDays] = useState(7);
  const [rankBy, setRankBy] = useState<RankBy>("session");
  const [kpiFilter, setKpiFilter] = useState<KpiKey | null>(null);
  const [rankFilter, setRankFilter] = useState<{ by: RankBy; key: string; label: string } | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>("risk");
  const [expandedApprovals, setExpandedApprovals] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    const load = () => {
      Promise.all([
        adapter.getCalls().catch(() => [] as ToolCall[]),
        adapter.getSessions().catch(() => [] as SessionRecord[]),
        adapter.getSessionMarks().catch(() => ({} as Record<string, SessionMarkState>)),
      ]).then(([c, s, m]) => {
        if (!alive) return;
        setCalls(c);
        setSessions(s);
        setMarks(m);
        setLoadError(demo ? null : adapter.snapshotError());
      });
    };
    load();
    const timer = setInterval(load, 10000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [adapter, demo]);

  const now = Date.now();
  const sessionMap = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);

  // All calls within selected period (includes allow for top KPI & chart)
  const periodCalls = useMemo(() => {
    const cutoff = days === 0 ? 0 : now - days * 86_400_000;
    return calls.filter((c) => c.at >= cutoff);
  }, [calls, days, now]);

  // KPI counts for top summary
  const kpiCounts = useMemo(() => {
    let deny = 0;
    let review = 0;
    let allow = 0;
    let high_risk_ran = 0;
    for (const c of periodCalls) {
      if (c.verdict === "deny") deny += 1;
      else if (isEngineReview(c)) review += 1;
      else if (c.verdict === "allow") allow += 1;
      if (isHighRiskExecuted(c)) high_risk_ran += 1;
    }
    return { deny, review, allow, high_risk_ran };
  }, [periodCalls]);

  // Calls filtered by active rankFilter + kpiFilter (for trend chart)
  const chartCalls = useMemo(() => {
    return periodCalls.filter((c) => {
      if (rankFilter) {
        if (rankFilter.by === "client" && c.clientId !== rankFilter.key) return false;
        if (rankFilter.by === "session" && c.sessionId !== rankFilter.key) return false;
        if (rankFilter.by === "tool" && c.tool !== rankFilter.key) return false;
      }
      if (kpiFilter === "deny" && c.verdict !== "deny") return false;
      if (kpiFilter === "review" && !isEngineReview(c)) return false;
      if (kpiFilter === "allow" && c.verdict !== "allow") return false;
      if (kpiFilter === "high_risk_ran" && !isHighRiskExecuted(c)) return false;
      return true;
    });
  }, [periodCalls, rankFilter, kpiFilter]);

  // Daily trend chart buckets
  const trendData = useMemo(() => {
    const spanDays = days === 0 ? 7 : Math.min(days, 14);
    const buckets: { day: string; deny: number; review: number; allow: number; high_risk_ran: number }[] = [];
    for (let i = spanDays - 1; i >= 0; i--) {
      const d = new Date(now - i * 86_400_000);
      const key = `${d.getMonth() + 1}/${d.getDate()}`;
      buckets.push({ day: key, deny: 0, review: 0, allow: 0, high_risk_ran: 0 });
    }
    const map = new Map(buckets.map((b) => [b.day, b]));
    for (const c of chartCalls) {
      const d = new Date(c.at);
      const key = `${d.getMonth() + 1}/${d.getDate()}`;
      const b = map.get(key);
      if (!b) continue;
      if (c.verdict === "deny") b.deny += 1;
      else if (isEngineReview(c)) b.review += 1;
      else if (c.verdict === "allow") b.allow += 1;
      if (isHighRiskExecuted(c)) b.high_risk_ran += 1;
    }
    return buckets;
  }, [chartCalls, days, now]);

  // Risk ranking — default: 단말 세션 순, sorted by 차단(deny) 건수 DESC
  const ranking = useMemo(() => {
    const nonAllow = periodCalls.filter((c) => c.verdict !== "allow");
    const map = new Map<
      string,
      {
        key: string;
        label: string;
        sub: string;
        deny: number;
        review: number;
        highRiskRan: number;
        maxGrade: number;
      }
    >();

    for (const c of nonAllow) {
      if (kpiFilter === "deny" && c.verdict !== "deny") continue;
      if (kpiFilter === "review" && !isEngineReview(c)) continue;
      if (kpiFilter === "high_risk_ran" && !isHighRiskExecuted(c)) continue;

      const meta = sessionMap.get(c.sessionId);
      const key = rankBy === "session" ? c.sessionId : rankBy === "client" ? c.clientId : c.tool;
      const label =
        rankBy === "session"
          ? `${meta?.host ?? c.host} · ${meta?.title ?? c.action}`
          : rankBy === "client"
            ? `${c.host} (${c.employeeName})`
            : c.tool.replace(/^mcp__/, "");
      const sub =
        rankBy === "session"
          ? `${meta?.employeeName ?? c.employeeName} · 차단 ${0}`
          : rankBy === "client"
            ? c.clientId
            : c.mcpServer ?? "local";

      const row = map.get(key) ?? { key, label, sub, deny: 0, review: 0, highRiskRan: 0, maxGrade: 0 };
      if (c.verdict === "deny") row.deny += 1;
      else if (isEngineReview(c)) row.review += 1;
      if (isHighRiskExecuted(c)) row.highRiskRan += 1;
      const gr = gradeRank(resolveToolGrade(c));
      if (gr > row.maxGrade) row.maxGrade = gr;
      map.set(key, row);
    }

    return [...map.values()]
      .map((r) => ({
        ...r,
        sub:
          rankBy === "session"
            ? `${sessionMap.get(r.key)?.employeeName ?? ""} · 차단 ${r.deny} · 확인 ${r.review}`
            : r.sub,
      }))
      .sort((a, b) => {
        if (b.deny !== a.deny) return b.deny - a.deny;
        if (b.highRiskRan !== a.highRiskRan) return b.highRiskRan - a.highRiskRan;
        if (b.review !== a.review) return b.review - a.review;
        return b.maxGrade - a.maxGrade;
      });
  }, [periodCalls, kpiFilter, rankBy, sessionMap]);

  const maxRankTotal = Math.max(...ranking.map((r) => r.deny + r.review), 1);

  // 세션별 상황: excludes Allow calls completely; supports 위험도 순 & 시간 순 sorting
  const sessionRows = useMemo(() => {
    const nonAllowFiltered = periodCalls.filter((c) => {
      if (c.verdict === "allow") return false;
      if (rankFilter) {
        if (rankFilter.by === "client" && c.clientId !== rankFilter.key) return false;
        if (rankFilter.by === "session" && c.sessionId !== rankFilter.key) return false;
        if (rankFilter.by === "tool" && c.tool !== rankFilter.key) return false;
      }
      if (kpiFilter === "deny" && c.verdict !== "deny") return false;
      if (kpiFilter === "review" && !isEngineReview(c)) return false;
      if (kpiFilter === "high_risk_ran" && !isHighRiskExecuted(c)) return false;
      return true;
    });

    const bySession = new Map<string, ToolCall[]>();
    for (const c of nonAllowFiltered) {
      const list = bySession.get(c.sessionId) ?? [];
      list.push(c);
      bySession.set(c.sessionId, list);
    }

    const rows = [...bySession.entries()].map(([sessionId, list]) => {
      const meta = sessionMap.get(sessionId);
      const latestAt = Math.max(...list.map((c) => c.at));

      // Evaluate each non-allow call's approval status + KISA tool risk grade
      const annotated = list.map((c) => {
        const approval = classifyApproval(c);
        const grade = resolveToolGrade(c);
        return {
          call: c,
          approval,
          tier: APPROVAL_META[approval].tier,
          grade,
          gradeRank: gradeRank(grade),
        };
      });

      // Highest-risk call in this session determines primary approval status & grade
      annotated.sort((a, b) => {
        if (b.tier !== a.tier) return b.tier - a.tier;
        if (b.gradeRank !== a.gradeRank) return b.gradeRank - a.gradeRank;
        return b.call.at - a.call.at;
      });

      const primary = annotated[0];
      const approvalSet = Array.from(new Set(annotated.map((x) => x.approval))).sort(
        (a, b) => APPROVAL_META[b].tier - APPROVAL_META[a].tier
      );

      const causeCall = list.find((c) => c.cause === "segment" && c.causeSource);
      const causeSource = causeCall?.causeSource ?? null;
      const causeKind = causeSource
        ? causeSource.toLowerCase().includes("web") || causeSource.includes("http")
          ? "web"
          : "tool"
        : null;

      return {
        sessionId,
        mark: marks[sessionId] ?? ("unhandled" as SessionMarkState),
        primaryApproval: primary.approval,
        primaryTier: primary.tier,
        primaryGrade: primary.grade as ToolGrade,
        primaryGradeRank: primary.gradeRank,
        approvals: approvalSet,
        title: meta?.title ?? primary.call.action,
        causeSource,
        causeKind,
        engineMode: meta?.engineMode ?? primary.call.engineMode,
        host: meta?.host ?? primary.call.host,
        employeeName: meta?.employeeName ?? primary.call.employeeName,
        clientId: meta?.clientId ?? primary.call.clientId,
        latestAt,
      };
    });

    return rows.sort((a, b) => {
      if (sortBy === "risk") {
        // 1. 도구 차단(3) > 사용자 승인 허용(2) > 사용자 승인 거부(1)
        if (b.primaryTier !== a.primaryTier) return b.primaryTier - a.primaryTier;
        // 2. 같은 승인 상태 내 도구 위험도 등급 높은 순 (3-2 > 3-1 > 2-2 > 2-1 > 1 > 0)
        if (b.primaryGradeRank !== a.primaryGradeRank) return b.primaryGradeRank - a.primaryGradeRank;
        // 3. 최신 시각 순
        return b.latestAt - a.latestAt;
      }
      return b.latestAt - a.latestAt;
    });
  }, [periodCalls, rankFilter, kpiFilter, sessionMap, marks, sortBy]);

  const handleMarkChange = async (sessionId: string, next: SessionMarkState) => {
    setMarks((prev) => ({ ...prev, [sessionId]: next }));
    await adapter.setSessionMark(sessionId, next, actorName);
  };

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="보안 현황"
        meta={
          <>
            <SourceMeta label={sourceLabel} demo={demo} at={now} error={loadError} />
            {kpiFilter && (
              <FilterChip
                label={KPI_META.find((k) => k.key === kpiFilter)?.label ?? kpiFilter}
                onClear={() => setKpiFilter(null)}
              />
            )}
            {rankFilter && <FilterChip label={rankFilter.label} onClear={() => setRankFilter(null)} />}
          </>
        }
      >
        <div className="inline-flex rounded-lg border bg-secondary p-0.5">
          {PERIODS.map(([d, label]) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={cn(
                "h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors",
                days === d ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </PageHeader>

      <div className="scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        {/* Top row: 4 KPI Trend Chart + Risk Ranking (차단 많은 단말 세션 순) */}
        <div className="grid h-[320px] shrink-0 grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)] gap-3">
          <Panel
            title={
              <div className="flex flex-wrap items-baseline gap-3 font-normal">
                {KPI_META.map((k) => {
                  const n = kpiCounts[k.key];
                  const active = kpiFilter === k.key;
                  return (
                    <button
                      key={k.key}
                      type="button"
                      onClick={() => setKpiFilter(active ? null : k.key)}
                      className={cn(
                        "flex items-baseline gap-1.5 rounded-md px-2 py-0.5 transition-colors hover:bg-accent",
                        active && "bg-accent ring-1 ring-primary/60",
                        kpiFilter && !active && "opacity-45"
                      )}
                    >
                      <span className="text-[12px] text-muted-foreground">{k.label}</span>
                      <span className="tnum text-[19px] leading-none font-semibold" style={{ color: k.color }}>
                        {n}
                      </span>
                    </button>
                  );
                })}
              </div>
            }
            aside={
              <Legend
                items={KPI_META.map((k) => ({
                  label: k.label,
                  color: k.color,
                }))}
              />
            }
          >
            <div className="h-full w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,160,0.14)" vertical={false} />
                  <XAxis dataKey="day" tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  {(!kpiFilter || kpiFilter === "deny") && <Bar dataKey="deny" name="차단" stackId="v" fill="var(--deny)" />}
                  {(!kpiFilter || kpiFilter === "review") && <Bar dataKey="review" name="확인 요청" stackId="v" fill="var(--review)" />}
                  {(!kpiFilter || kpiFilter === "allow") && (
                    <Bar dataKey="allow" name="허용" stackId="v" fill="var(--allow)" radius={[4, 4, 0, 0]} />
                  )}
                  {(!kpiFilter || kpiFilter === "high_risk_ran") && (
                    <Bar dataKey="high_risk_ran" name="고위험 실행" fill="var(--catch)" radius={[4, 4, 0, 0]} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel
            title="위험 순위"
            pad={false}
            aside={
              <div className="inline-flex rounded-md bg-secondary p-0.5 text-[11.5px]">
                {(
                  [
                    ["session", "단말 세션"],
                    ["client", "단말"],
                    ["tool", "도구"],
                  ] as [RankBy, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setRankBy(k);
                      setRankFilter(null);
                    }}
                    className={cn(
                      "rounded px-2 py-0.5 font-medium",
                      rankBy === k ? "bg-card text-foreground" : "text-muted-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
          >
            <div className="scroll flex h-full flex-col gap-1 overflow-y-auto p-2">
              {ranking.map((r) => {
                const total = r.deny + r.review;
                const active = rankFilter?.by === rankBy && rankFilter.key === r.key;
                return (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => setRankFilter(active ? null : { by: rankBy, key: r.key, label: r.label })}
                    className={cn(
                      "flex flex-col gap-1 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent",
                      active && "bg-accent ring-1 ring-primary/60"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="truncate font-medium" title={r.label}>
                        {r.label}
                      </span>
                      <span className="tnum shrink-0 font-mono text-[11px] font-semibold text-deny">
                        차단 {r.deny}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-[10.5px] text-muted-foreground">{r.sub}</span>
                      <div className="flex h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-secondary">
                        <div className="flex h-full gap-px" style={{ width: `${(total / maxRankTotal) * 100}%` }}>
                          {r.deny > 0 && <i style={{ flex: r.deny, background: "var(--deny)" }} />}
                          {r.review > 0 && <i style={{ flex: r.review, background: "var(--review)" }} />}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
              {ranking.length === 0 && (
                <div className="py-10 text-center text-[12px] text-muted-foreground">차단·확인 이력 없음</div>
              )}
            </div>
          </Panel>
        </div>

        {/* Bottom: 세션별 상황 (Allow 제외, 위험도 순 / 시간 순 정렬) */}
        <Panel
          title="세션별 상황"
          count={sessionRows.length}
          pad={false}
          className="min-h-[280px] flex-1"
          aside={
            <div className="inline-flex rounded-md border bg-secondary p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setSortBy("risk")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2.5 py-0.5 font-medium transition-colors",
                  sortBy === "risk" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <ArrowDownWideNarrow className="size-3" />
                위험도 순
              </button>
              <button
                type="button"
                onClick={() => setSortBy("time")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2.5 py-0.5 font-medium transition-colors",
                  sortBy === "time" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Clock className="size-3" />
                시간 순
              </button>
            </div>
          }
        >
          <div className="scroll h-full overflow-auto">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead className="sticky top-0 border-b bg-card text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="py-2.5 pl-4 pr-3 font-medium">처리 상태</th>
                  <th className="px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => setSortBy("risk")}
                      className={cn("inline-flex items-center gap-1 hover:text-foreground", sortBy === "risk" && "font-semibold text-foreground")}
                    >
                      승인 상태
                      {sortBy === "risk" && <ArrowDownWideNarrow className="size-3 text-primary" />}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 font-medium">작업</th>
                  <th className="px-3 py-2.5 font-medium">원인</th>
                  <th className="px-3 py-2.5 font-medium">모드</th>
                  <th className="px-3 py-2.5 font-medium">단말</th>
                  <th className="px-3 py-2.5 font-medium">
                    <button
                      type="button"
                      onClick={() => setSortBy("time")}
                      className={cn("inline-flex items-center gap-1 hover:text-foreground", sortBy === "time" && "font-semibold text-foreground")}
                    >
                      시각
                      {sortBy === "time" && <Clock className="size-3 text-primary" />}
                    </button>
                  </th>
                  <th className="w-10 pr-4" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {sessionRows.map((row) => {
                  const dot = MARK_DOT[row.mark];
                  const gradeInfo = GRADE_META[row.primaryGrade];
                  return (
                    <tr key={row.sessionId} className="hover:bg-accent/50">
                      {/* 1. 처리 상태 (미처리 / 조사중 / 처리) */}
                      <td className="py-2.5 pl-4 pr-3">
                        <span className="inline-flex items-center gap-1.5">
                          <i className="size-2 shrink-0 rounded-full" style={{ background: dot.color }} />
                          <select
                            value={row.mark}
                            onChange={(e) => handleMarkChange(row.sessionId, e.target.value as SessionMarkState)}
                            className="h-6 rounded border border-transparent bg-transparent pr-1 text-[12px] font-medium outline-none hover:border-border focus:border-primary"
                          >
                            <option value="unhandled">미처리</option>
                            <option value="reviewing">조사중</option>
                            <option value="closed">처리</option>
                          </select>
                        </span>
                      </td>

                      {/* 2. 승인 상태 (대표 1개 + 더보기 펼침) + 위험도 라벨 */}
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={cn(
                              "inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold",
                              APPROVAL_META[row.primaryApproval].badgeClass
                            )}
                          >
                            {APPROVAL_META[row.primaryApproval].label}
                          </span>
                          {row.approvals.length > 1 && expandedApprovals.has(row.sessionId) &&
                            row.approvals.slice(1).map((ap) => (
                              <span
                                key={ap}
                                className={cn(
                                  "inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold",
                                  APPROVAL_META[ap].badgeClass
                                )}
                              >
                                {APPROVAL_META[ap].label}
                              </span>
                            ))}
                          {row.approvals.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedApprovals((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(row.sessionId)) next.delete(row.sessionId);
                                  else next.add(row.sessionId);
                                  return next;
                                })
                              }
                              className="inline-flex rounded-md border bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground hover:text-foreground"
                            >
                              {expandedApprovals.has(row.sessionId) ? "접기" : `+${row.approvals.length - 1}`}
                            </button>
                          )}
                          <span
                            title={`엔진 등급 ${gradeInfo.label}`}
                            className={cn(
                              "inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold",
                              gradeInfo.badgeClass
                            )}
                          >
                            {gradeInfo.severityLabel}
                          </span>
                        </div>
                      </td>

                      {/* 3. 작업 */}
                      <td className="max-w-[260px] px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenSession(row.sessionId)}
                          className="block max-w-full truncate text-left font-medium hover:text-primary hover:underline"
                          title={row.title}
                        >
                          {row.title}
                        </button>
                      </td>

                      {/* 4. 원인 */}
                      <td className="px-3 py-2.5">
                        {row.causeSource ? (
                          <span className="inline-flex items-center gap-1.5 text-[12px]">
                            <span className="inline-flex items-center gap-1 rounded bg-review/15 px-1.5 py-0.5 text-[11px] font-semibold text-review">
                              {row.causeKind === "web" ? <Globe className="size-3" /> : <Wrench className="size-3" />}
                              {row.causeKind === "web" ? "웹" : "도구"}
                            </span>
                            <span className="max-w-[160px] truncate font-mono text-[11.5px] text-muted-foreground">
                              {row.causeSource}
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">–</span>
                        )}
                      </td>

                      {/* 5. 모드 */}
                      <td className="px-3 py-2.5">
                        <EngineBadge mode={row.engineMode} />
                      </td>

                      {/* 6. 단말 */}
                      <td className="px-3 py-2.5">
                        <span className="font-mono text-[12px] font-medium">{row.host}</span>
                        <span className="ml-1.5 text-[11.5px] text-muted-foreground">{row.employeeName}</span>
                      </td>

                      {/* 7. 시각 */}
                      <td className="tnum px-3 py-2.5 text-muted-foreground">{clock(row.latestAt)}</td>

                      <td className="pr-4">
                        <button
                          type="button"
                          title="세션 기록에서 열기"
                          onClick={() => onOpenSession(row.sessionId)}
                          className="grid size-6 place-items-center rounded hover:bg-accent"
                        >
                          <ArrowUpRight className="size-3.5 text-muted-foreground" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {sessionRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-muted-foreground">
                      해당 기간에 점검할 세션 없음
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-full bg-primary/15 pr-1 pl-2.5 text-[11.5px] font-medium text-primary">
      {label}
      <button type="button" onClick={onClear} className="grid size-4 place-items-center rounded-full hover:bg-primary/25">
        <X className="size-3" />
      </button>
    </span>
  );
}
