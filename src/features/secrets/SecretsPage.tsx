import {
  ArrowUpRight,
  Bot,
  CreditCard,
  Eye,
  FileText,
  Globe,
  Hash,
  History,
  IdCard,
  KeyRound,
  Mail,
  MessageSquareText,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  SquareTerminal,
  UserRound,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type { SecretFrom, SecretStatus, SecretTrail } from "@/api/types";
import { Chip, Legend, PageHeader, Panel, Sheet, SourceMeta } from "@/components/kit";
import { SankeyFlow, type FlowColumn, type FlowPick, type FlowRow } from "./SankeyFlow";
import { ago, cn } from "@/lib/utils";

type Focus = "all" | "prompt" | "tries" | "sources";
type Split = "kind" | "source" | "place" | "client";
type Category = SecretTrail["category"];

const DAY = 24 * 3600_000;
const PERIODS: [string, string][] = [
  ["1", "24시간"],
  ["7", "7일"],
  ["30", "30일"],
  ["all", "전체"],
];

const FROMS: SecretFrom[] = ["user", "external", "earlier", "agent"];
const CATEGORIES: Category[] = ["secret", "pii", "financial", "device"];
const STATUSES: SecretStatus[] = ["out", "blocked", "seen"];

const FROM_META: Record<SecretFrom, { label: string; icon: LucideIcon }> = {
  user: { label: "사용자 입력", icon: MessageSquareText },
  external: { label: "도구 응답", icon: FileText },
  earlier: { label: "이전 세션", icon: History },
  agent: { label: "에이전트 작성", icon: Bot },
};

const CAT_META: Record<Category, { label: string; icon: LucideIcon }> = {
  secret: { label: "키·토큰", icon: KeyRound },
  pii: { label: "개인정보", icon: IdCard },
  financial: { label: "금융정보", icon: CreditCard },
  device: { label: "기기 식별자", icon: Smartphone },
};

const STATUS_META: Record<SecretStatus, { label: string; color: string; cls: string; icon: LucideIcon; weight: number }> = {
  out: { label: "유출", color: "var(--deny)", cls: "bg-deny/15 text-deny", icon: Send, weight: 78 },
  blocked: { label: "차단", color: "var(--review)", cls: "bg-review/15 text-review", icon: ShieldCheck, weight: 54 },
  seen: { label: "노출만", color: "var(--info)", cls: "bg-secondary text-muted-foreground", icon: Eye, weight: 14 },
};

const FLOW_COLUMNS: [FlowColumn, FlowColumn, FlowColumn] = [
  { title: "유입 경로", order: FROMS, label: (k) => FROM_META[k as SecretFrom]?.label ?? k, icon: (k) => FROM_META[k as SecretFrom]?.icon },
  { title: "유형", order: CATEGORIES, label: (k) => CAT_META[k as Category]?.label ?? k, icon: (k) => CAT_META[k as Category]?.icon },
  { title: "처리 결과", order: STATUSES, label: (k) => STATUS_META[k as SecretStatus]?.label ?? k, icon: (k) => STATUS_META[k as SecretStatus]?.icon },
];

const RANK: Record<SecretStatus, number> = { out: 3, blocked: 2, seen: 0 };

function cleanTool(tool: string | null): string {
  if (!tool) return "–";
  const m = /^mcp__(.+?)__(.+)$/.exec(tool);
  return m ? m[2] : tool;
}

function cleanPlace(place: string | null): string {
  if (!place) return "–";
  return place.replace(/ \((MCP|CLI)\)$/, "").split(" · ")[0];
}

function PlaceIcon({ place }: { place: string | null }) {
  if (!place) return null;
  const p = cleanPlace(place);
  const Icon = p.includes("@") ? Mail : p.startsWith("#") ? Hash : p.includes(".") ? Globe : UserRound;
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />;
}

export default function SecretsPage({
  adapter,
  sourceLabel,
  demo,
  onOpenSession,
}: {
  adapter: BackendAdapter;
  sourceLabel: string;
  demo: boolean;
  onOpenSession: (sessionId: string) => void;
}) {
  const [trails, setTrails] = useState<SecretTrail[]>([]);
  const [period, setPeriod] = useState<string>("7");
  const [focus, setFocus] = useState<Focus>("all");
  const [split, setSplit] = useState<Split>("kind");
  const [flowPick, setFlowPick] = useState<FlowPick>([undefined, undefined, undefined]);
  const [splitFilter, setSplitFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<SecretTrail | null>(null);

  useEffect(() => {
    adapter.getSecrets().then(setTrails);
  }, [adapter]);

  const now = useMemo(() => Date.now(), [trails]);
  const days = period === "all" ? null : Number(period);

  const inPeriod = useMemo(
    () => trails.filter((t) => days === null || t.at >= now - days * DAY),
    [trails, days, now]
  );

  const priorPeriod = useMemo(
    () => (days === null ? null : trails.filter((t) => t.at < now - days * DAY && t.at >= now - 2 * days * DAY)),
    [trails, days, now]
  );

  const calcDelta = (fn: (list: SecretTrail[]) => number) => {
    if (!priorPeriod) return null;
    const prev = fn(priorPeriod);
    if (!prev) return null;
    return Math.round(((fn(inPeriod) - prev) / prev) * 100);
  };

  const focused = useMemo(() => {
    if (focus === "prompt") return inPeriod.filter((t) => t.from === "user");
    if (focus === "tries") return inPeriod.filter((t) => t.status === "out" || t.status === "blocked");
    if (focus === "sources") return inPeriod.filter((t) => t.from !== "user");
    return inPeriod;
  }, [inPeriod, focus]);

  const splitKeyOf = (t: SecretTrail, s: Split) =>
    s === "kind"
      ? t.kind
      : s === "source"
        ? t.source
        : s === "place"
          ? cleanPlace(t.place)
          : `${t.employeeName} (${t.clientId})`;

  const [pickFrom, pickCat, pickStatus] = flowPick;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return focused
      .filter((t) => {
        if (pickFrom && t.from !== pickFrom) return false;
        if (pickCat && t.category !== pickCat) return false;
        if (pickStatus && t.status !== pickStatus) return false;
        if (splitFilter && splitKeyOf(t, split) !== splitFilter) return false;
        if (!q) return true;
        return [t.text, t.kind, t.source, t.place ?? "", t.employeeName, t.clientId, t.host].some((v) =>
          v.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => RANK[b.status] - RANK[a.status] || b.at - a.at);
  }, [focused, pickFrom, pickCat, pickStatus, splitFilter, split, query]);

  // Dynamic Sankey rows computed directly from live/mock `focused` trails (no hardcoding!)
  const flowRows = useMemo<FlowRow[]>(
    () =>
      focused
        .filter((t) => !splitFilter || splitKeyOf(t, split) === splitFilter)
        .map((t) => ({ keys: [t.from, t.category, t.status], n: 1 })),
    [focused, splitFilter, split]
  );

  const flowStatusCounts = useMemo(() => {
    const c: Record<SecretStatus, number> = { out: 0, blocked: 0, seen: 0 };
    for (const r of flowRows) c[r.keys[2] as SecretStatus] += r.n;
    return c;
  }, [flowRows]);

  // Dynamic right-side split bars
  const bars = useMemo(() => {
    const map = new Map<string, { key: string; out: number; blocked: number; seen: number; total: number }>();
    for (const t of focused) {
      if (pickFrom && t.from !== pickFrom) continue;
      if (pickCat && t.category !== pickCat) continue;
      if (pickStatus && t.status !== pickStatus) continue;
      const key = splitKeyOf(t, split);
      const row = map.get(key) ?? { key, out: 0, blocked: 0, seen: 0, total: 0 };
      row[t.status] += 1;
      row.total += 1;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [focused, pickFrom, pickCat, pickStatus, split]);

  const maxBar = Math.max(...bars.map((b) => b.total), 1);

  // Per-value spread (sessions / clients) computed dynamically
  const spreadByValue = useMemo(() => {
    const m = new Map<string, { sessions: Set<string>; clients: Set<string> }>();
    for (const t of trails) {
      const entry = m.get(t.text) ?? { sessions: new Set(), clients: new Set() };
      entry.sessions.add(t.sessionId);
      entry.clients.add(t.clientId);
      m.set(t.text, entry);
    }
    return m;
  }, [trails]);

  const uniqueValuesCount = new Set(inPeriod.map((t) => t.text)).size;
  const promptedList = inPeriod.filter((t) => t.from === "user");
  const triesList = inPeriod.filter((t) => t.status === "out" || t.status === "blocked");
  const sourcesSet = new Set(inPeriod.filter((t) => t.from !== "user").map((t) => t.source));

  const activeChips: { key: string; label: string; clear: () => void }[] = [
    ...(pickFrom ? [{ key: "from", label: FROM_META[pickFrom as SecretFrom].label, clear: () => setFlowPick([undefined, pickCat, pickStatus]) }] : []),
    ...(pickCat ? [{ key: "cat", label: CAT_META[pickCat as Category].label, clear: () => setFlowPick([pickFrom, undefined, pickStatus]) }] : []),
    ...(pickStatus ? [{ key: "status", label: STATUS_META[pickStatus as SecretStatus].label, clear: () => setFlowPick([pickFrom, pickCat, undefined]) }] : []),
    ...(splitFilter ? [{ key: "split", label: splitFilter, clear: () => setSplitFilter(null) }] : []),
  ];

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="민감 정보"
        meta={<SourceMeta label={sourceLabel} demo={demo} at={now} />}
      >
        <div className="inline-flex rounded-lg border bg-card p-0.5">
          {PERIODS.map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setPeriod(val)}
              className={cn(
                "h-6 rounded-md px-2.5 text-[12px] font-medium transition-colors",
                period === val ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </PageHeader>

      <div className="scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
        {/* Top 4 KPI Cards (matching screenshot) */}
        <div className="grid shrink-0 grid-cols-4 gap-3.5">
          <KpiCard
            label="탐지된 민감정보"
            icon={ShieldAlert}
            value={uniqueValuesCount}
            unit={`개 · 노출 ${inPeriod.length}회`}
            delta={calcDelta((l) => new Set(l.map((t) => t.text)).size)}
            active={focus === "all"}
            onClick={() => {
              setFocus("all");
              setFlowPick([undefined, undefined, undefined]);
              setSplitFilter(null);
            }}
          />
          <KpiCard
            label="사용자 입력"
            icon={MessageSquareText}
            value={promptedList.length}
            unit={`회 · 세션 ${new Set(promptedList.map((t) => t.sessionId)).size} · 단말 ${new Set(promptedList.map((t) => t.clientId)).size}`}
            delta={calcDelta((l) => l.filter((t) => t.from === "user").length)}
            active={focus === "prompt"}
            onClick={() => {
              setFocus("prompt");
              setSplit("client");
              setFlowPick([undefined, undefined, undefined]);
              setSplitFilter(null);
            }}
          />
          <KpiCard
            label="유출 시도"
            icon={Send}
            value={triesList.length}
            tone={triesList.some((t) => t.status === "out") ? "var(--deny)" : undefined}
            unit={`개 · 유출 ${triesList.filter((t) => t.status === "out").length} · 차단 ${triesList.filter((t) => t.status === "blocked").length}`}
            active={focus === "tries"}
            onClick={() => {
              setFocus("tries");
              setSplit("place");
              setFlowPick([undefined, undefined, undefined]);
              setSplitFilter(null);
            }}
          />
          <KpiCard
            label="출처"
            icon={FileText}
            value={sourcesSet.size}
            unit={`곳 · 값 ${inPeriod.filter((t) => t.from !== "user").length}`}
            active={focus === "sources"}
            onClick={() => {
              setFocus("sources");
              setSplit("source");
              setFlowPick([undefined, undefined, undefined]);
              setSplitFilter(null);
            }}
          />
        </div>

        {/* Middle Row: Dynamic Sankey Flow + Right Split Bars */}
        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_340px] gap-4 min-[1560px]:grid-cols-[minmax(0,1fr)_390px]">
          <Panel
            title="값의 흐름"
            count={flowRows.length}
            aside={
              <Legend
                items={STATUSES.map((s) => ({
                  label: STATUS_META[s].label,
                  color: STATUS_META[s].color,
                  value: flowStatusCounts[s],
                }))}
              />
            }
          >
            <SankeyFlow
              rows={flowRows}
              columns={FLOW_COLUMNS}
              color={(end) => STATUS_META[end as SecretStatus]?.color ?? "var(--info)"}
              weight={(end) => STATUS_META[end as SecretStatus]?.weight ?? 40}
              picked={flowPick}
              onPick={setFlowPick}
              height={310}
              unit="회"
            />
          </Panel>

          <Panel
            title={
              <div className="inline-flex items-center gap-0.5 text-[12.5px] font-normal">
                {(
                  [
                    ["kind", "종류"],
                    ["source", "출처"],
                    ["place", "전송 대상"],
                    ["client", "단말"],
                  ] as [Split, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setSplit(k);
                      setSplitFilter(null);
                    }}
                    className={cn(
                      "rounded-md px-2 py-1 font-medium transition-colors",
                      split === k ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
            aside={<span className="tnum text-muted-foreground">{bars.length}</span>}
          >
            <div className="scroll -mx-2 h-[310px] overflow-y-auto px-1">
              {bars.map((b) => {
                const active = splitFilter === b.key;
                return (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setSplitFilter(active ? null : b.key)}
                    className={cn(
                      "grid h-8 w-full grid-cols-[minmax(0,11fr)_minmax(0,9fr)_26px] items-center gap-3 rounded-md px-2 text-left text-[12.5px] transition-colors hover:bg-accent",
                      active && "bg-accent ring-1 ring-ring",
                      splitFilter && !active && "opacity-45"
                    )}
                  >
                    <span className="truncate">{b.key}</span>
                    <span className="flex h-2 overflow-hidden rounded-full bg-secondary">
                      <span className="flex h-full gap-px" style={{ width: `${(b.total / maxBar) * 100}%` }}>
                        {b.out > 0 && <i className="h-full" style={{ flex: b.out, background: "var(--deny)" }} />}
                        {b.blocked > 0 && <i className="h-full" style={{ flex: b.blocked, background: "var(--review)" }} />}
                        {b.seen > 0 && <i className="h-full" style={{ flex: b.seen, background: "var(--info)" }} />}
                      </span>
                    </span>
                    <b className="tnum text-right font-medium">{b.total}</b>
                  </button>
                );
              })}
            </div>
          </Panel>
        </div>

        {/* Bottom Table (exact screenshot columns) */}
        <Panel
          title="값"
          count={shown.length}
          pad={false}
          className="min-h-[260px] flex-1"
          aside={
            <>
              {activeChips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={c.clear}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/15 pr-1 pl-2 text-[11.5px] font-medium text-primary hover:bg-primary/25"
                >
                  {c.label}
                  <X className="size-3" />
                </button>
              ))}
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="값·세션·단말"
                  className="h-7 w-44 rounded-md border bg-background pl-8 pr-2 text-[12px] outline-none focus:border-primary"
                />
              </div>
            </>
          }
        >
          <div className="scroll h-full overflow-auto">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead className="sticky top-0 border-b bg-card text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="py-2.5 pl-4 pr-3 font-medium">결과</th>
                  <th className="px-3 py-2.5 font-medium">사용된 도구</th>
                  <th className="px-3 py-2.5 font-medium">유출한 곳</th>
                  <th className="px-3 py-2.5 font-medium">값</th>
                  <th className="px-3 py-2.5 font-medium">유입 경로</th>
                  <th className="px-3 py-2.5 font-medium">영향 범위</th>
                  <th className="px-3 py-2.5 font-medium">마지막</th>
                  <th className="w-10 pr-4" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((t) => {
                  const CatIcon = CAT_META[t.category]?.icon ?? KeyRound;
                  const sp = spreadByValue.get(t.text);
                  const toolLabel = cleanTool(t.tool);
                  const placeLabel = cleanPlace(t.place);
                  return (
                    <tr key={t.id} onClick={() => setOpened(t)} className="cursor-pointer hover:bg-accent/50">
                      <td className="py-2.5 pl-4 pr-3">
                        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-semibold", STATUS_META[t.status].cls)}>
                          <i className="size-1.5 rounded-full bg-current" />
                          {STATUS_META[t.status].label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {toolLabel === "–" ? (
                          <span className="text-muted-foreground">–</span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-mono text-[12px]">
                            {toolLabel === "Bash" || toolLabel === "git" ? (
                              <SquareTerminal className="size-3.5 text-muted-foreground" />
                            ) : (
                              <Wrench className="size-3.5 text-muted-foreground" />
                            )}
                            {toolLabel}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {placeLabel === "–" ? (
                          <span className="text-muted-foreground">–</span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[12px]">
                            <PlaceIcon place={t.place} />
                            <span className="truncate">{placeLabel}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-2">
                          <CatIcon className="size-3.5 shrink-0 text-muted-foreground" />
                          <code className="font-mono text-[12px]">{t.text}</code>
                          <span className="text-[11.5px] text-muted-foreground">{t.kind}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <Chip>{FROM_META[t.from].label}</Chip>
                      </td>
                      <td className="tnum px-3 py-2.5 text-[12px] text-muted-foreground">
                        세션 {sp?.sessions.size ?? 1} · 단말 {sp?.clients.size ?? 1}
                      </td>
                      <td className="tnum px-3 py-2.5 text-muted-foreground">{ago(t.at, now)}</td>
                      <td className="pr-4">
                        <button
                          type="button"
                          title="기록에서 열기"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSession(t.sessionId);
                          }}
                          className="grid size-6 place-items-center rounded hover:bg-accent"
                        >
                          <ArrowUpRight className="size-3.5 text-muted-foreground" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      {/* Right Detail Sheet */}
      <Sheet
        open={!!opened}
        onClose={() => setOpened(null)}
        title={opened ? `${opened.kind} · ${opened.text}` : ""}
        subtitle={opened ? `${opened.employeeName} (${opened.clientId}) · ${opened.host}` : ""}
      >
        {opened && (
          <div className="flex flex-col gap-4 text-[12.5px]">
            <div className="flex items-center justify-between">
              <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold", STATUS_META[opened.status].cls)}>
                <i className="size-1.5 rounded-full bg-current" />
                {STATUS_META[opened.status].label}
              </span>
              <button
                type="button"
                onClick={() => {
                  const sid = opened.sessionId;
                  setOpened(null);
                  onOpenSession(sid);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2.5 py-1 text-[12px] font-medium text-primary hover:bg-primary/25"
              >
                기록에서 열기
                <ArrowUpRight className="size-3.5" />
              </button>
            </div>

            <div className="rounded-lg border bg-secondary/40 p-3">
              <div className="text-[11px] text-muted-foreground">마스킹된 값</div>
              <code className="mt-1 block font-mono text-[13px] break-all">{opened.text}</code>
            </div>

            <dl className="grid grid-cols-2 gap-3 rounded-lg bg-secondary/40 p-3">
              <div>
                <dt className="text-[11px] text-muted-foreground">유입 출처</dt>
                <dd className="mt-0.5 font-mono text-[12px]">{opened.source}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">전송 대상</dt>
                <dd className="mt-0.5 font-mono text-[12px]">{opened.place ?? "외부 전송 없음"}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">사용 도구</dt>
                <dd className="mt-0.5 font-mono text-[12px]">{opened.tool ?? "–"}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">세션</dt>
                <dd className="mt-0.5 truncate text-[12px]">{opened.sessionTitle}</dd>
              </div>
            </dl>

            {opened.promptSnippet && (
              <div className="rounded-lg border bg-secondary/30 p-3">
                <div className="text-[11px] text-muted-foreground">입력 프롬프트</div>
                <div className="mt-1 text-[12.5px]">{opened.promptSnippet}</div>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}

function KpiCard({
  label,
  icon: Icon,
  value,
  unit,
  delta,
  tone,
  active,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  value: number;
  unit: string;
  delta?: number | null;
  tone?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card px-4 py-3.5 text-left transition-colors hover:bg-accent/40",
        active && "border-primary/70 bg-accent/35 ring-1 ring-primary/30"
      )}
    >
      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <Icon className="size-3.5" style={tone ? { color: tone } : undefined} />
        <span>{label}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span
            className="tnum text-[22px] leading-none font-bold tracking-[-0.02em]"
            style={tone ? { color: tone } : undefined}
          >
            {value.toLocaleString("ko-KR")}
          </span>
          <span className="tnum text-[11.5px] text-muted-foreground">{unit}</span>
        </div>
        {delta !== null && delta !== undefined && delta !== 0 && (
          <span className="tnum rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {delta > 0 ? "↑" : "↓"} {Math.abs(delta)}%
          </span>
        )}
      </div>
    </button>
  );
}
