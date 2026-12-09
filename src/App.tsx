import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  Database,
  Fingerprint,
  KeyRound,
  Loader2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Power,
  RefreshCw,
  RotateCcw,
  Route,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  Unlink,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cleanupAllLocalSetup, clearSavedConfig, exitDesktopApp, getBackendAdapter, loadSavedConfig, saveConfig } from "@/api/client";
import { ApiError, type AppConfig, type SessionRecord } from "@/api/types";
import { clock, cn } from "@/lib/utils";
import HooksPage from "@/features/hooks/HooksPage";
import JevPage from "@/features/jev/JevPage";
import KeysPage from "@/features/keys/KeysPage";
import Onboarding from "@/features/onboarding/Onboarding";
import RecordPage from "@/features/record/RecordPage";
import DetectPage from "@/features/detect/DetectPage";
import TopologyPage from "@/features/topology/TopologyPage";

type DbaTab = "detect" | "sessions" | "topology" | "keys" | "jev";
type EmployeeTab = "sessions" | "hooks";
type Theme = "light" | "dark";

const DBA_GROUPS: { name: string; tint: string; items: { id: DbaTab; label: string; icon: LucideIcon }[] }[] = [
  {
    name: "모니터링",
    tint: "var(--write)",
    items: [
      { id: "detect", label: "보안 현황", icon: ShieldAlert },
      { id: "sessions", label: "기록 · 전체 세션", icon: Route },
    ],
  },
  {
    name: "인프라 · 관리",
    tint: "var(--send)",
    items: [
      { id: "topology", label: "서버 · Wazuh", icon: Server },
      { id: "keys", label: "키 관리", icon: KeyRound },
      { id: "jev", label: "Jev 엔진", icon: Cpu },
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
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(true);
  const [configLoaded, setConfigLoaded] = useState(false);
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
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitingMode, setExitingMode] = useState<null | "keep" | "cleanup" | "full">(null);
  const [engineAlert, setEngineAlert] = useState<null | "unreachable" | "revoked">(null);
  const [engineCleanupBusy, setEngineCleanupBusy] = useState(false);
  const [engineCleanupNotice, setEngineCleanupNotice] = useState<string | null>(null);
  const [blockedSessions, setBlockedSessions] = useState<{ sessionId: string; host: string; title: string; employeeName: string; at: number }[]>([]);
  const [blockedIdx, setBlockedIdx] = useState(0);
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

  // The setup of the last run: the app opens on its screens instead of asking again.
  useEffect(() => {
    let alive = true;
    loadSavedConfig()
      .then((saved) => {
        if (!alive || !saved) return;
        setConfig(saved);
        setShowOnboarding(false);
      })
      .finally(() => {
        if (alive) setConfigLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!config || config.role !== "dba") return;
    const load = () => {
      Promise.all([
        adapter.getCalls().catch(() => []),
        adapter.getSessions().catch(() => []),
      ]).then(([allCalls, allSessions]) => {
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
      });
    };
    load();
    const timer = setInterval(load, 15000);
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
    void saveConfig(next);
    setConfig(next);
    setShowOnboarding(false);
    setJumpSessionId(null);
    if (next.role === "dba") setDbaTab("detect");
    else setEmpTab("sessions");
  };

  const handleResetOnboarding = () => {
    setShowOnboarding(true);
  };

  const openSessionInDba = (sessionId: string) => {
    setJumpSessionId(sessionId);
    setDbaTab("sessions");
  };

  const checkEmployeeEngineHealth = useCallback(async () => {
    if (!config || config.role === "dba") {
      setEngineAlert(null);
      return;
    }
    const ping = await adapter.testEmployeeServer(config.serverUrl);
    if (!ping.ok) {
      setEngineAlert("unreachable");
      return;
    }
    if (config.role === "employee" && config.userKey) {
      try {
        await adapter.verifyUserKey(config.serverUrl, config.userKey);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          setEngineAlert("revoked");
          return;
        }
      }
    }
    setEngineAlert(null);
  }, [adapter, config]);

  useEffect(() => {
    if (!config || config.role === "dba" || showOnboarding) {
      setEngineAlert(null);
      return;
    }
    let cancelled = false;
    const run = async () => {
      if (!cancelled) await checkEmployeeEngineHealth();
    };
    const initial = setTimeout(() => void run(), 4000);
    const timer = setInterval(() => void run(), 15000);
    return () => {
      cancelled = true;
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [checkEmployeeEngineHealth, config, showOnboarding]);

  const handleEmergencyCleanup = async (clearCredentials: boolean) => {
    setEngineCleanupBusy(true);
    try {
      const res = await cleanupAllLocalSetup(clearCredentials);
      if (clearCredentials) {
        await clearSavedConfig();
        setConfig(null);
        setShowOnboarding(true);
        setEngineAlert(null);
      } else {
        setEngineCleanupNotice(
          res.ok
            ? "로컬 훅과 환경변수를 해제했습니다. 엔진 서버가 다시 켜지면 '에이전트 훅' 탭에서 바로 재연동할 수 있습니다."
            : res.message
        );
      }
    } finally {
      setEngineCleanupBusy(false);
    }
  };

  useEffect(() => {
    const onCloseRequested = () => {
      setShowExitModal(true);
    };
    window.addEventListener("withhuman-close-requested", onCloseRequested);
    return () => window.removeEventListener("withhuman-close-requested", onCloseRequested);
  }, []);

  useEffect(() => {
    if (!showExitModal || exitingMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowExitModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showExitModal, exitingMode]);

  const handleConfirmExit = async (mode: "keep" | "cleanup" | "full") => {
    if (exitingMode) return;
    setExitingMode(mode);
    try {
      if (mode === "full") {
        await clearSavedConfig();
      }
      await exitDesktopApp(mode !== "keep", mode === "full");
    } catch {
      setExitingMode(null);
    }
  };

  const exitModal = showExitModal ? (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!exitingMode) setShowExitModal(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wh-exit-modal-title"
        className="w-full max-w-[460px] rounded-xl border border-border bg-card p-5 text-foreground shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-secondary text-foreground">
              <Power className="size-4" />
            </span>
            <div>
              <h2 id="wh-exit-modal-title" className="text-[14.5px] font-semibold leading-snug">
                WithHuman Enterprise 종료
              </h2>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                종료 시 로컬 에이전트 훅과 환경변수 처리 방식을 선택하세요.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!!exitingMode}
            onClick={() => setShowExitModal(false)}
            aria-label="닫기"
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mt-3 rounded-lg border border-border bg-secondary/45 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground">
          엔진 서버를 함께 끌 예정이거나 사용을 중단한다면 <strong className="font-semibold text-foreground">훅 · 환경설정 해제</strong>를 선택하세요.
          연동이 남은 채 서버가 종료되면 TLS 인증서·훅 오류로 에이전트가 멈출 수 있습니다.
        </p>

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={!!exitingMode}
            onClick={() => void handleConfirmExit("keep")}
            className="flex w-full items-start gap-3 rounded-lg border border-border bg-background p-3 text-left transition-colors hover:bg-secondary/70 disabled:opacity-60"
          >
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-border bg-card text-foreground">
              {exitingMode === "keep" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="size-3.5" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-foreground">
                연동 유지하고 종료
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                뷰어 창만 닫습니다. 엔진 서버가 계속 켜져 있다면 에이전트 감시가 그대로 유지됩니다.
              </span>
            </span>
          </button>

          <button
            type="button"
            disabled={!!exitingMode}
            onClick={() => void handleConfirmExit("cleanup")}
            className="flex w-full items-start gap-3 rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-3 text-left transition-colors hover:bg-amber-500/[0.12] disabled:opacity-60"
          >
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-amber-500/30 bg-card text-amber-600 dark:text-amber-400">
              {exitingMode === "cleanup" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Unlink className="size-3.5" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-foreground">
                {exitingMode === "cleanup" ? "훅 · 환경설정 해제 중..." : "훅 · 환경설정 해제하고 종료 (일시 중단)"}
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                모든 에이전트 훅과 TLS·키 환경변수를 제거합니다. 저장된 서버·키 설정은 유지되어 엔진 재가동 시 바로 다시 연동할 수 있습니다.
              </span>
            </span>
          </button>

          <button
            type="button"
            disabled={!!exitingMode}
            onClick={() => void handleConfirmExit("full")}
            className="flex w-full items-start gap-3 rounded-lg border border-deny/35 bg-deny/[0.06] p-3 text-left transition-colors hover:bg-deny/[0.12] disabled:opacity-60"
          >
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-deny/30 bg-card text-deny">
              {exitingMode === "full" ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold text-deny">
                {exitingMode === "full" ? "키 · 인증서 포함 완전 초기화 중..." : "키 · 인증서까지 완전 해제하고 종료"}
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                에이전트 훅·환경변수·로컬 키·CA 인증서·저장 설정을 모두 삭제하고 단말을 초기 상태로 되돌립니다.
              </span>
            </span>
          </button>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={!!exitingMode}
            onClick={() => setShowExitModal(false)}
            className="h-8 rounded-md border border-border bg-card px-3.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
          >
            취소
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (!configLoaded) return null;

  if (!config || showOnboarding) {
    return (
      <>
        <Onboarding
          initialConfig={config}
          onComplete={handleCompleteOnboarding}
        />
        {exitModal}
      </>
    );
  }

  const isDba = config.role === "dba";
  const isPersonal = config.role === "personal";
  const demo = false;
  const currentBlocked = blockedSessions.length > 0 ? blockedSessions[blockedIdx % blockedSessions.length] : null;

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      {/* Left Navigation Rail (collapsible) */}
      {showRail && (
      <nav className="flex w-[212px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none">
        <div className="flex h-14 items-center gap-2 px-5">
          <img src="/logo.png" alt="WithHuman" className="h-[22px] w-auto dark:brightness-0 dark:invert" />
          <span className="text-[12px] text-muted-foreground">{isDba ? "보안담당자" : isPersonal ? "개인" : "직원"}</span>
        </div>

        <div className="scroll flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-3">
          {isDba ? (
            DBA_GROUPS.map((g) => (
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
                        "flex h-8.5 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] font-medium transition-colors",
                        on
                          ? "bg-secondary font-semibold text-foreground"
                          : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                      )}
                    >
                      <Icon className={cn("size-[15px]", on ? "text-foreground" : "text-muted-foreground")} strokeWidth={on ? 2 : 1.75} />
                      <span className="flex-1">{label}</span>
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
                  { id: "sessions" as EmployeeTab, label: "내 세션 기록", icon: Route, tint: "var(--write)" },
                  { id: "hooks" as EmployeeTab, label: "에이전트 훅", icon: Wrench, tint: "var(--allow)" },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const on = empTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setEmpTab(id)}
                    className={cn(
                      "flex h-8.5 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] font-medium transition-colors",
                      on
                        ? "bg-secondary font-semibold text-foreground"
                        : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                    )}
                  >
                    <Icon className={cn("size-[15px]", on ? "text-foreground" : "text-muted-foreground")} strokeWidth={on ? 2 : 1.75} />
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
            className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-card text-[12px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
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
        <div className="flex h-12 shrink-0 items-center gap-2 overflow-x-auto border-b border-sidebar-border bg-background px-4 whitespace-nowrap select-none">
          <button
            type="button"
            onClick={() => setShowRail((v) => !v)}
            title={showRail ? "좌측 메뉴 접기" : "좌측 메뉴 펼치기"}
            className="grid size-7.5 shrink-0 place-items-center rounded-md border border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            {showRail ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
          </button>
          <div className="flex h-7.5 shrink-0 items-center gap-2 rounded-md border border-border bg-card px-2.5">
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
              <span className="flex h-7.5 shrink-0 items-center rounded-md border border-border bg-card px-3 text-[12px] text-muted-foreground">
                신규 차단 세션 없음
              </span>
            )
          ) : (
            <div className="flex h-7.5 shrink-0 items-center gap-2 rounded-md border border-border bg-card px-3 font-mono text-[11.5px] font-medium text-foreground">
              <Fingerprint className="size-3.5 shrink-0 text-muted-foreground" />
              {isPersonal
                ? "로컬 엔진 · WithHuman"
                : `${[config.wazuhClientId, config.employeeName || config.employeeEmail || "사용자"].filter(Boolean).join(" · ")} (${config.departmentTag})`}
            </div>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {isDba ? (
              <span className="inline-flex h-7.5 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 font-mono text-[11.5px] text-muted-foreground">
                <Database className="size-3.5 shrink-0 text-allow" />
                {[config.dbName, config.actorName].filter(Boolean).join(" · ")}
              </span>
            ) : (
              <span className="inline-flex h-7.5 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 font-mono text-[11.5px] text-muted-foreground">
                <Shield className="size-3.5 shrink-0 text-allow" />
                {config.serverMode}
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "라이트 모드" : "다크 모드"}
              className="grid size-7.5 shrink-0 place-items-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
            <button
              type="button"
              onClick={toggleTopBar}
              title="상단바 접기"
              className="grid size-7.5 shrink-0 place-items-center rounded-md border border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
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

        {/* Engine Unreachable / Key Revoked Warning Strip (Employee & Personal) */}
        {!isDba && (engineAlert || engineCleanupNotice) && (
          <div
            className={cn(
              "flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-[12px]",
              engineCleanupNotice
                ? "border-allow/30 bg-allow/[0.07] text-foreground"
                : engineAlert === "revoked"
                  ? "border-deny/35 bg-deny/[0.08] text-foreground"
                  : "border-amber-500/35 bg-amber-500/[0.08] text-foreground"
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle
                className={cn(
                  "size-4 shrink-0",
                  engineCleanupNotice
                    ? "text-allow"
                    : engineAlert === "revoked"
                      ? "text-deny"
                      : "text-amber-600 dark:text-amber-400"
                )}
              />
              <span className="leading-snug">
                {engineCleanupNotice
                  ? engineCleanupNotice
                  : engineAlert === "revoked"
                    ? "보안 담당자가 키를 회수했거나 인증이 만료되었습니다. 로컬 훅·환경변수를 해제해야 에이전트 오류를 방지할 수 있습니다."
                    : "엔진 서버에 연결할 수 없습니다. 서버가 종료된 상태라면 로컬 훅·환경변수를 일시 해제해 에이전트를 정상 사용하세요."}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {engineCleanupNotice ? (
                <button
                  type="button"
                  onClick={() => setEngineCleanupNotice(null)}
                  className="h-7 rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium hover:bg-secondary"
                >
                  닫기
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={engineCleanupBusy}
                    onClick={() => void checkEmployeeEngineHealth()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium hover:bg-secondary disabled:opacity-50"
                  >
                    <RefreshCw className="size-3" />
                    재확인
                  </button>
                  <button
                    type="button"
                    disabled={engineCleanupBusy}
                    onClick={() => void handleEmergencyCleanup(engineAlert === "revoked")}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold text-white transition-opacity disabled:opacity-60",
                      engineAlert === "revoked" ? "bg-deny hover:opacity-90" : "bg-amber-600 hover:opacity-90"
                    )}
                  >
                    {engineCleanupBusy ? <Loader2 className="size-3 animate-spin" /> : <Unlink className="size-3" />}
                    {engineAlert === "revoked" ? "로컬 훅 · 키 모두 해제" : "훅 · 환경변수 일시 해제"}
                  </button>
                </>
              )}
            </div>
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
              {dbaTab === "sessions" && (
                <RecordPage
                  adapter={adapter}
                  initialSessionId={jumpSessionId}
                  bookmarkedIds={bookmarkedIds}
                  onToggleBookmark={toggleBookmark}
                  onOpenSettings={() => setDbaTab("topology")}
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
              {dbaTab === "keys" && (
                <KeysPage
                  adapter={adapter}
                  sourceLabel={config.engineApiUrl.replace(/^https?:\/\//, "")}
                  demo={false}
                />
              )}
              {dbaTab === "jev" && (
                <JevPage
                  adapter={adapter}
                  sourceLabel={config.engineApiUrl.replace(/^https?:\/\//, "")}
                />
              )}
            </>
          ) : (
            <>
              {empTab === "sessions" && (
                <RecordPage
                  adapter={adapter}
                  employeeMode
                  forcedClientId={config.wazuhClientId}
                  forcedEmployeeName={config.employeeName || config.employeeEmail || "사용자"}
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
                    void saveConfig(next);
                    setConfig(next);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
      {exitModal}
    </div>
  );
}
