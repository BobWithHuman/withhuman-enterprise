import { Check, Fingerprint, FolderOpen, KeyRound, Laptop, Loader2, RefreshCw, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { cleanupAllLocalSetup, type BackendAdapter } from "@/api/client";
import type { EmployeeOnboardingConfig, LocalHookAgent } from "@/api/types";
import { AgentLogo } from "@/components/AgentLogo";
import { Chip, EngineBadge, PageHeader, Panel } from "@/components/kit";
import { ago, cn } from "@/lib/utils";

export default function HooksPage({
  adapter,
  config,
  onUpdateConfig,
}: {
  adapter: BackendAdapter;
  config: EmployeeOnboardingConfig;
  onUpdateConfig?: (next: EmployeeOnboardingConfig) => void;
}) {
  const [agents, setAgents] = useState<LocalHookAgent[]>([]);
  const [folderDrafts, setFolderDrafts] = useState<Record<string, string>>(config.agentFolders ?? {});
  const [savedKind, setSavedKind] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hookError, setHookError] = useState<string | null>(null);
  const [hookNotice, setHookNotice] = useState<string | null>(null);
  const [serverPingMs, setServerPingMs] = useState<number | null>(null);
  const [serverDown, setServerDown] = useState(false);

  const showWarnings = () => {
    const warnings = adapter.takeHookWarnings();
    if (warnings.length > 0) setHookError(warnings.join("\n"));
  };

  // The server's answer time and mode as they are now, not as they were at setup.
  useEffect(() => {
    let alive = true;
    adapter.testEmployeeServer(config.serverUrl).then((res) => {
      if (!alive) return;
      setServerDown(!res.ok);
      setServerPingMs(res.ok ? res.latencyMs : null);
    });
    if (config.userKey) {
      adapter
        .getEngineMode(config.serverUrl, config.userKey)
        .then((mode) => {
          if (alive && mode && mode !== config.serverMode) onUpdateConfig?.({ ...config, serverMode: mode });
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, config.serverUrl, config.userKey]);

  useEffect(() => {
    adapter.getLocalHooks().then((list) => {
      setAgents(list);
      setFolderDrafts((prev) => {
        const next = { ...prev };
        for (const a of list) {
          if (next[a.kind] === undefined) {
            next[a.kind] = config.agentFolders?.[a.kind] ?? a.folder ?? "";
          }
        }
        return next;
      });
    });
  }, [adapter, config.agentFolders]);

  const installedCount = agents.filter((a) => a.installed).length;

  const toggleInstall = async (a: LocalHookAgent) => {
    setBusy(a.kind);
    setHookError(null);
    try {
      const folder = (folderDrafts[a.kind] ?? "").trim() || null;
      const next = await adapter.updateLocalHook(
        a.kind,
        { installed: !a.installed, mode: config.serverMode, folder, team: config.departmentTag },
        config.serverUrl,
        config.userKey
      );
      setAgents(next);
      showWarnings();
    } catch (e) {
      setHookError(`${a.name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const saveFolder = async (a: LocalHookAgent) => {
    setBusy(`folder-${a.kind}`);
    setHookError(null);
    try {
      const folder = (folderDrafts[a.kind] ?? "").trim();
      const next = await adapter.updateLocalHook(
        a.kind,
        { installed: true, mode: config.serverMode, folder: folder || null, team: config.departmentTag },
        config.serverUrl,
        config.userKey
      );
      setAgents(next);
      showWarnings();
      const nextFolders = { ...(config.agentFolders ?? {}) };
      if (folder) nextFolders[a.kind] = folder;
      else delete nextFolders[a.kind];
      onUpdateConfig?.({ ...config, agentFolders: nextFolders });
      setSavedKind(a.kind);
      setTimeout(() => setSavedKind((cur) => (cur === a.kind ? null : cur)), 1500);
    } catch (e) {
      setHookError(`${a.name} 폴더 적용 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const installAll = async () => {
    setBusy("all");
    setHookError(null);
    try {
      const next = await adapter.installAllLocalHooks(config.serverMode, config.serverUrl, config.userKey, config.departmentTag);
      setAgents(next);
      showWarnings();
    } catch (e) {
      setHookError(`일괄 설치 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const cleanupAll = async () => {
    setBusy("cleanup-all");
    setHookError(null);
    setHookNotice(null);
    try {
      const res = await cleanupAllLocalSetup(false);
      if (!res.ok) {
        setHookError(res.message);
      } else {
        setHookNotice(res.message);
        const next = await adapter.getLocalHooks();
        setAgents(next);
        onUpdateConfig?.({ ...config, agentFolders: {} });
        setFolderDrafts({});
      }
    } catch (e) {
      setHookError(`일괄 해제 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const pingServer = async () => {
    setBusy("ping");
    const res = await adapter.testEmployeeServer(config.serverUrl);
    setServerDown(!res.ok);
    setServerPingMs(res.ok ? res.latencyMs : null);
    setBusy(null);
  };

  const isPersonal = config.role === "personal";

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="에이전트 훅"
        meta={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-0.5 font-mono text-[11.5px] text-muted-foreground">
              <Fingerprint className="size-3" />
              {isPersonal ? "로컬 엔진" : config.wazuhClientId || "-"}
            </span>
            <span className={cn("font-mono text-[11.5px]", serverDown ? "text-deny" : "text-muted-foreground")}>
              {config.serverUrl} · {serverDown ? "연결 안 됨" : serverPingMs === null ? "…" : `${serverPingMs}ms`}
            </span>
          </>
        }
      >
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void cleanupAll()}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-deny/35 bg-deny/[0.06] px-2.5 text-[12px] font-medium text-deny hover:bg-deny/[0.12] disabled:opacity-50"
        >
          {busy === "cleanup-all" ? <Loader2 className="size-3.5 animate-spin" /> : <Unlink className="size-3.5" />}
          전체 훅 · 환경변수 해제
        </button>
        <button
          type="button"
          onClick={pingServer}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-secondary px-2.5 text-[12px] hover:bg-accent"
        >
          <RefreshCw className={cn("size-3.5", busy === "ping" && "animate-spin")} />
          연결 확인
        </button>
      </PageHeader>

      <div className="scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="mx-auto flex w-full max-w-[780px] flex-col gap-4">
          {hookError && (
            <div className="whitespace-pre-line rounded-lg border border-deny/30 bg-deny/10 px-3.5 py-2.5 text-[12.5px] font-medium text-deny">
              {hookError}
            </div>
          )}
          {hookNotice && (
            <div className="rounded-lg border border-allow/30 bg-allow/10 px-3.5 py-2.5 text-[12.5px] font-medium text-allow">
              {hookNotice}
            </div>
          )}
          {/* Endpoint identity & mode summary */}
          <Panel
            title={
              <span className="flex items-center gap-2">
                <Laptop className="size-4 text-muted-foreground" />
                {config.wazuhAgentName}
              </span>
            }
            aside={<EngineBadge mode={config.serverMode} />}
          >
            <div className="grid grid-cols-4 gap-3 text-[12px]">
              <InfoCell label="사용자" value={isPersonal ? "개인 사용자 (로컬)" : `${config.employeeName} · ${config.departmentTag}`} />
              <InfoCell label={isPersonal ? "엔진" : "인증 키"} value={isPersonal ? "WithHuman" : `${config.userKey.slice(0, 8)}••••`} mono />
              <InfoCell label={isPersonal ? "로컬 주소" : "회사 서버"} value={config.serverUrl.replace(/^https?:\/\//, "")} mono />
              <InfoCell label="설치된 훅" value={`${installedCount} / ${agents.filter((a) => a.found).length}`} mono />
            </div>
          </Panel>

          {/* Per-agent hook list with folder re-configuration */}
          <Panel
            title="코딩 에이전트 · 폴더 설정"
            count={agents.length}
            pad={false}
            aside={
              <button
                type="button"
                disabled={busy !== null}
                onClick={installAll}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-3 text-[12px] font-semibold text-primary-foreground disabled:opacity-40"
              >
                {busy === "all" && <Loader2 className="size-3.5 animate-spin" />}
                전부 설치
              </button>
            }
          >
            <div className="divide-y">
              {agents.map((a) => (
                <div key={a.kind} className={cn("flex flex-col gap-2 px-4 py-3", !a.found && "opacity-45")}>
                  <div className="flex items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary">
                      <AgentLogo kind={a.kind} size={20} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold">{a.name}</span>
                        {a.installed && <Chip className="bg-allow/15 text-allow">설치됨</Chip>}
                        {!a.found && <Chip>미발견</Chip>}
                      </div>
                      <div className="truncate font-mono text-[11.5px] text-muted-foreground">
                        {a.configPath ?? (a.found ? a.folder ?? "모든 폴더" : "로컬 바이너리 없음")}
                        {a.installedAt && ` · ${ago(a.installedAt)}`}
                      </div>
                    </div>

                    {a.found && (
                      <div className="flex items-center gap-2">
                        <EngineBadge mode={config.serverMode} />
                        <button
                          type="button"
                          disabled={busy === a.kind}
                          onClick={() => toggleInstall(a)}
                          className={cn(
                            "h-7 min-w-[56px] rounded-md px-2.5 text-[12px] font-medium transition-colors",
                            a.installed
                              ? "border border-deny/40 bg-deny/10 text-deny hover:bg-deny/20"
                              : "bg-secondary hover:bg-accent"
                          )}
                        >
                          {busy === a.kind ? (
                            <Loader2 className="mx-auto size-3.5 animate-spin" />
                          ) : a.installed ? (
                            "제거"
                          ) : (
                            "설치"
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {a.found && (
                    <div className="flex items-center gap-2 pl-11">
                      <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                      <input
                        type="text"
                        value={folderDrafts[a.kind] ?? ""}
                        onChange={(e) =>
                          setFolderDrafts((prev) => ({
                            ...prev,
                            [a.kind]: e.target.value,
                          }))
                        }
                        placeholder="적용 폴더 경로 또는 폴더명 (비우면 전체)"
                        className="h-7 flex-1 rounded-md border bg-background px-2.5 font-mono text-[11.5px] outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        disabled={busy === `folder-${a.kind}`}
                        onClick={() => saveFolder(a)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border bg-secondary px-2.5 text-[11.5px] font-medium hover:bg-accent disabled:opacity-40"
                      >
                        {savedKind === a.kind ? (
                          <>
                            <Check className="size-3 text-allow" />
                            저장됨
                          </>
                        ) : (
                          <>
                            <KeyRound className="size-3 text-muted-foreground" />
                            폴더 적용
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function InfoCell({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-secondary/60 p-2.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className={cn("truncate font-medium", mono && "font-mono text-[11.5px]")}>{value}</span>
    </div>
  );
}
