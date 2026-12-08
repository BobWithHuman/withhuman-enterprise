import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  Fingerprint,
  Inbox,
  KeyRound,
  Laptop,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Route,
  Send,
  Server,
  Shield,
  ShieldAlert,
  Sun,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getBackendAdapter, loadSavedConfig, saveConfig } from "@/api/client";
import type { AppConfig, SessionRecord } from "@/api/types";
import { clock, cn } from "@/lib/utils";
import HooksPage from "@/features/hooks/HooksPage";
import Onboarding from "@/features/onboarding/Onboarding";
import RecordPage from "@/features/record/RecordPage";
import DetectPage from "@/features/detect/DetectPage";
import InventoryPage from "@/features/inventory/InventoryPage";
import SecretsPage from "@/features/secrets/SecretsPage";
import TopologyPage from "@/features/topology/TopologyPage";
import KeysPage from "@/features/keys/KeysPage";
import EmployeeRequestsPage from "@/features/requests/EmployeeRequestsPage";
import DbaRequestsPage from "@/features/requests/DbaRequestsPage";

type DbaTab = "detect" | "inventory" | "secrets" | "sessions" | "keys" | "requests" | "topology";
type EmployeeTab = "sessions" | "hooks" | "requests";
type Theme = "light" | "dark";

/**
 * Extended enterprise modules (inventory, secrets, keys, requests) are kept intact in `src/features/*`
 * for future PRs and temporarily hidden from the navigation rail for the core/viewer PR scope.
 */
const SHOW_EXTENDED_MODULES = false;

const DBA_GROUPS: { name: string; tint: string; items: { id: DbaTab; label: string; icon: LucideIcon; extended?: boolean }[] }[] = [
  {
    name: "모니터링",
    tint: "var(--write)",
    items: [
      { id: "detect", label: "보안 현황", icon: ShieldAlert },
      { id: "sessions", label: "기록 · 전체 세션", icon: Route },
    ],
  },
  {
    name: "자산",
    tint: "var(--allow)",
    items: [
      { id: "inventory", label: "자산 인벤토리", icon: Laptop, extended: true },
      { id: "secrets", label: "민감 정보", icon: KeyRound, extended: true },
    ],
  },
  {
    name: "인프라 · 관리",
    tint: "var(--send)",
    items: [
      { id: "keys", label: "키 관리", icon: KeyRound, extended: true },
      { id: "requests", label: "문의", icon: Inbox, extended: true },
      { id: "topology", label: "서버 · Wazuh", icon: Server },
    ],
  },
];

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem("wh-enterprise-theme");
      return saved === "dark" || saved === "light" ? saved : "light";
    } catch {
      return "light";
    }
  });
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("wh-enterprise-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const z = (n: number) => String(n).padStart(2, "0");

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(() => loadSavedConfig());
  const [dbaTab, setDbaTab] = useState<DbaTab>("detect");
  const [empTab, setEmpTab] = useState<EmployeeTab>("sessions");
  const [jumpSessionId, setJumpSessionId] = useState<string | null>(null);
  const [theme, toggleTheme] = useTheme();
  const [showTopBar, setShowTopBar] = useState<boolean>(() => {
    try {
      return localStorage.getItem("wh-topbar") !== "hidden";
    } catch {
      return true;
    }
  });
  const [showRail, setShowRail] = useState<boolean>(true);
  const [blockedSessions, setBlockedSessions] = useState<{ sessionId: string; host: string; title: string; employeeName: string; at: number }[]>([]);
  const [blockedIdx, setBlockedIdx] = useState(0);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("wh-bookmarked-sessions");
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const now = useClock();

  const toggleBookmark = (sessionId: string) => {
    setBookmarkedIds((prev) => {
      const next = prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : [sessionId, ...prev];
      try {
        localStorage.setItem("wh-bookmarked-sessions", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleTopBar = () => {
    setShowTopBar((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("wh-topbar", next ? "shown" : "hidden");
      } catch {
        // ignore
      }
      return next;
    });
  };

  const adapter = useMemo(() => getBackendAdapter(config), [config]);

  useEffect(() => {
    if (!config || config.role !== "dba") return;
    const load = () => {
      Promise.all([adapter.getCalls(), adapter.getSessions(), adapter.getRequests()]).then(([allCalls, allSessions, reqs]) => {
        const sMap = new Map<string, SessionRecord>(allSessions.map((s) => [s.id, s]));
        const latestBySession = new Map<string, { sessionId: string; host: string; title: string; employeeName: string; at: number }>();
        for (const c of allCalls) {
          if (c.verdict !== "deny") continue;
          const prev = latestBySession.get(c.sessionId);
          if (!prev || c.at > prev.at) {
            const meta = sMap.get(c.sessionId);
            latestBySession.set(c.sessionId, {
              sessionId: c.sessionId,
              host: meta?.host ?? c.host,
              title: meta?.title ?? c.action,
              employeeName: meta?.employeeName ?? c.employeeName,
              at: c.at,
            });
          }
        }
        const sorted = [...latestBySession.values()].sort((a, b) => b.at - a.at);
        setBlockedSessions(sorted);
        setPendingRequests(reqs.filter((r) => r.status === "pending").length);
      });
    };
    load();
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  }, [adapter, config]);

  // Auto-rotate newly arriving blocked sessions in the DBA top bar
  useEffect(() => {
    if (blockedSessions.length <= 1) return;
    const t = setInterval(() => {
      setBlockedIdx((i) => (i + 1) % blockedSessions.length);
    }, 5000);
    return () => clearInterval(t);
  }, [blockedSessions.length]);

  const handleCompleteOnboarding = (next: AppConfig) => {
    saveConfig(next);
    setConfig(next);
    setJumpSessionId(null);
    if (next.role === "dba") setDbaTab("detect");
    else setEmpTab("sessions");
  };

  const handleResetOnboarding = () => {
    saveConfig(null);
    setConfig(null);
  };

  const openSessionInDba = (sessionId: string) => {
    setJumpSessionId(sessionId);
    setDbaTab("sessions");
  };

  if (!config) {
    return <Onboarding onComplete={handleCompleteOnboarding} />;
  }

  const isDba = config.role === "dba";
  const isPersonal = config.role === "personal";
  const demo = config.connectionMode === "demo";
  const currentBlocked = blockedSessions.length > 0 ? blockedSessions[blockedIdx % blockedSessions.length] : null;
  const visibleDbaGroups = DBA_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((item) => SHOW_EXTENDED_MODULES || !item.extended),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {/* Left Navigation Rail (collapsible) */}
      {showRail && (
      <nav className="flex w-[212px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none">
        <div className="flex h-14 items-center gap-2 px-5">
          <img src="/logo.png" alt="WithHuman" className="h-[22px] w-auto dark:brightness-0 dark:invert" />
          <span className="text-[12px] text-muted-foreground">{isDba ? "DBA 콘솔" : isPersonal ? "개인" : "직원"}</span>
        </div>

        <div className="scroll flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-3">
          {isDba ? (
            visibleDbaGroups.map((g) => (
              <div key={g.name} className="flex flex-col gap-0.5">
                <span className="px-3 pb-1 text-[11.5px] font-semibold text-muted-foreground">{g.name}</span>
                {g.items.map(({ id, label, icon: Icon }) => {
                  const on = dbaTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setDbaTab(id)}
                      className={cn(
                        "flex h-9 items-center gap-2.5 rounded-full px-3 text-left text-[13px] font-medium transition-colors",
                        on
                          ? "bg-primary font-semibold text-primary-foreground"
                          : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                      )}
                    >
                      <Icon className="size-[15px]" style={on ? undefined : { color: g.tint }} strokeWidth={on ? 2.2 : 1.8} />
                      <span className="flex-1">{label}</span>
                      {id === "requests" && pendingRequests > 0 && (
                        <span className={cn("tnum rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold", on ? "bg-white/25 text-white" : "bg-review/20 text-review")}>
                          {pendingRequests}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="flex flex-col gap-0.5">
              <span className="px-3 pb-1 text-[11.5px] font-semibold text-muted-foreground">내 워크스페이스</span>
              {(
                [
                  { id: "sessions" as EmployeeTab, label: "내 세션 기록", icon: Route, tint: "var(--write)", extended: false },
                  { id: "hooks" as EmployeeTab, label: "에이전트 훅", icon: Wrench, tint: "var(--allow)", extended: false },
                  { id: "requests" as EmployeeTab, label: "요청", icon: Send, tint: "var(--send)", extended: true },
                ] as const
              )
                .filter((item) => SHOW_EXTENDED_MODULES || !item.extended)
                .map(({ id, label, icon: Icon, tint }) => {
                const on = empTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setEmpTab(id)}
                    className={cn(
                      "flex h-9 items-center gap-2.5 rounded-full px-3 text-left text-[13px] font-medium transition-colors",
                      on
                        ? "bg-primary font-semibold text-primary-foreground"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                    )}
                  >
                    <Icon className="size-[15px]" style={on ? undefined : { color: tint }} strokeWidth={on ? 2.2 : 1.8} />
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom Role & Reset Switch */}
        <div className="border-t border-sidebar-border p-3">
          <button
            type="button"
            onClick={handleResetOnboarding}
            className="flex h-8 w-full items-center justify-center gap-1.5 rounded-full border border-border bg-card text-[12px] font-medium text-foreground transition-colors hover:bg-accent"
          >
            <RotateCcw className="size-3.5" />
            역할 · 온보딩 전환
          </button>
        </div>
      </nav>
      )}

      {/* Right Main Column: Adjustable Top Status Strip + Active Page */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {showTopBar ? (
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-sidebar-border bg-background px-4 select-none">
          <button
            type="button"
            onClick={() => setShowRail((v) => !v)}
            title={showRail ? "좌측 메뉴 접기" : "좌측 메뉴 펼치기"}
            className="grid size-8 shrink-0 place-items-center rounded-full border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {showRail ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
          </button>
          <div className="flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3.5">
            <span className="relative flex size-2">
              <i className="absolute inset-0 animate-ping rounded-full bg-allow/60" />
              <i className="relative size-2 rounded-full bg-allow" />
            </span>
            <span className="text-[12px] font-medium">실시간</span>
            <span className="tnum text-[12px] text-muted-foreground">
              {now.getMonth() + 1}/{now.getDate()} {z(now.getHours())}:{z(now.getMinutes())}:{z(now.getSeconds())}
            </span>
          </div>

          {isDba ? (
            currentBlocked ? (
              <div className="flex min-w-0 max-w-[520px] items-center gap-1.5 rounded-full border border-deny/35 bg-deny/[0.08] py-1 pr-1.5 pl-3 text-[12px]">
                <span className="relative flex size-2 shrink-0">
                  <i className="absolute inset-0 animate-ping rounded-full bg-deny/70" />
                  <i className="relative size-2 rounded-full bg-deny" />
                </span>
                <span className="shrink-0 font-semibold text-deny">차단 세션</span>
                <button
                  type="button"
                  onClick={() => openSessionInDba(currentBlocked.sessionId)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left hover:underline"
                  title={`${currentBlocked.host} · ${currentBlocked.title}`}
                >
                  <span className="shrink-0 font-mono text-[11.5px] font-semibold text-foreground">{currentBlocked.host}</span>
                  <span className="truncate text-muted-foreground">{currentBlocked.title}</span>
                </button>
                <span className="tnum shrink-0 font-mono text-[10.5px] text-muted-foreground">{clock(currentBlocked.at)}</span>
                {blockedSessions.length > 1 && (
                  <div className="flex shrink-0 items-center gap-0.5 pl-1">
                    <button
                      type="button"
                      onClick={() => setBlockedIdx((i) => (i - 1 + blockedSessions.length) % blockedSessions.length)}
                      className="grid size-5 place-items-center rounded-full hover:bg-deny/15"
                    >
                      <ChevronLeft className="size-3 text-deny" />
                    </button>
                    <span className="tnum font-mono text-[10.5px] text-deny">
                      {(blockedIdx % blockedSessions.length) + 1}/{blockedSessions.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setBlockedIdx((i) => (i + 1) % blockedSessions.length)}
                      className="grid size-5 place-items-center rounded-full hover:bg-deny/15"
                    >
                      <ChevronRight className="size-3 text-deny" />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <span className="flex h-8 items-center rounded-full border border-border bg-card px-3 text-[12px] text-muted-foreground">
                신규 차단 세션 없음
              </span>
            )
          ) : (
            <div className="flex h-8 items-center gap-2 rounded-full border border-border bg-card px-3.5 font-mono text-[11.5px] font-medium text-foreground">
              <Fingerprint className="size-3.5 text-primary" />
              {isPersonal ? "로컬 엔진 · WithHuman 1.0.11" : `${config.wazuhClientId} · ${config.employeeName} (${config.departmentTag})`}
            </div>
          )}

          <div className="ml-auto flex items-center gap-2">
            {isDba ? (
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-mono text-[11.5px] text-muted-foreground">
                <Database className="size-3.5 text-allow" />
                {config.dbName} · {config.actorName}
              </span>
            ) : (
              <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 font-mono text-[11.5px] text-muted-foreground">
                <Shield className="size-3.5 text-allow" />
                {config.serverMode}
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "라이트 모드" : "다크 모드"}
              className="grid size-8 place-items-center rounded-full bg-accent text-accent-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
            <button
              type="button"
              onClick={toggleTopBar}
              title="상단바 접기"
              className="grid size-8 place-items-center rounded-full border border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronUp className="size-4" />
            </button>
          </div>
        </div>
        ) : (
          <div className="flex h-7 shrink-0 items-center justify-between border-b border-sidebar-border bg-background/90 px-3 text-[11.5px] text-muted-foreground select-none">
            <button
              type="button"
              onClick={() => setShowRail((v) => !v)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
            >
              {showRail ? <PanelLeftClose className="size-3.5" /> : <PanelLeftOpen className="size-3.5" />}
              <span>{showRail ? "메뉴 접기" : "메뉴 펼치기"}</span>
            </button>
            <button
              type="button"
              onClick={toggleTopBar}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-accent hover:text-foreground"
            >
              <ChevronDown className="size-3.5" />
              상단바 펼치기
            </button>
          </div>
        )}

        {/* Active Page */}
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {isDba ? (
            <>
              {dbaTab === "detect" && (
                <DetectPage
                  adapter={adapter}
                  actorName={config.actorName}
                  sourceLabel={config.dbUrl.replace(/^postgres:\/\//, "")}
                  demo={demo}
                  onOpenSession={openSessionInDba}
                />
              )}
              {dbaTab === "inventory" && (
                <InventoryPage
                  adapter={adapter}
                  actorName={config.actorName}
                  sourceLabel={config.engineApiUrl.replace(/^https?:\/\//, "")}
                  demo={demo}
                  onOpenSession={openSessionInDba}
                  onGoSecrets={() => setDbaTab("secrets")}
                  onGoDetect={() => setDbaTab("detect")}
                />
              )}
              {dbaTab === "secrets" && (
                <SecretsPage
                  adapter={adapter}
                  sourceLabel={config.dbUrl.replace(/^postgres:\/\//, "")}
                  demo={demo}
                  onOpenSession={openSessionInDba}
                />
              )}
              {dbaTab === "sessions" && (
                <RecordPage
                  adapter={adapter}
                  initialSessionId={jumpSessionId}
                  bookmarkedIds={bookmarkedIds}
                  onToggleBookmark={toggleBookmark}
                  onOpenDevice={() => setDbaTab("inventory")}
                  onOpenSettings={() => setDbaTab("topology")}
                />
              )}
              {dbaTab === "keys" && (
                <KeysPage
                  adapter={adapter}
                  sourceLabel={config.engineApiUrl.replace(/^https?:\/\//, "")}
                  demo={demo}
                />
              )}
              {dbaTab === "requests" && (
                <DbaRequestsPage
                  adapter={adapter}
                  actorName={config.actorName}
                  onResolved={() => {
                    adapter.getRequests().then((reqs) => setPendingRequests(reqs.filter((r) => r.status === "pending").length));
                  }}
                />
              )}
              {dbaTab === "topology" && (
                <TopologyPage
                  adapter={adapter}
                  config={config}
                  bookmarkedIds={bookmarkedIds}
                  onToggleBookmark={toggleBookmark}
                  onOpenSession={openSessionInDba}
                />
              )}
            </>
          ) : (
            <>
              {empTab === "sessions" && (
                <RecordPage
                  adapter={adapter}
                  forcedClientId={config.wazuhClientId}
                  forcedEmployeeName={config.employeeName}
                  forcedDepartmentTag={config.departmentTag}
                  configuredFolders={Object.values(config.agentFolders ?? {}).filter(Boolean)}
                  onOpenSettings={() => setEmpTab("hooks")}
                  onReauth={handleResetOnboarding}
                />
              )}
              {empTab === "hooks" && (
                <HooksPage
                  adapter={adapter}
                  config={config}
                  onUpdateConfig={(next) => {
                    saveConfig(next);
                    setConfig(next);
                  }}
                />
              )}
              {empTab === "requests" && <EmployeeRequestsPage adapter={adapter} config={config} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
