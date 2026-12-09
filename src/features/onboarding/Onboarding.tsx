import {
  Activity,
  Bot,
  Box,
  Check,
  CheckCircle2,
  ChevronLeft,
  CircleAlert,
  Database,
  Eye,
  FileEdit,
  FolderOpen,
  KeyRound,
  Laptop,
  Link2,
  Loader2,
  Rocket,
  Server,
  Shield,
  Sparkles,
  User,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getBackendAdapter, readPemFile } from "@/api/client";
import {
  ApiError,
  type AppConfig,
  type ConnectionTestResult,
  type DepartmentTag,
  type EngineMode,
  type LocalHookAgent,
  type MeInfo,
  type UserRole,
} from "@/api/types";
import { AgentLogo } from "@/components/AgentLogo";
import { cn } from "@/lib/utils";

type Step =
  | "start"
  | "p_jev"
  | "p_agents"
  | "p_mode"
  | "p_ready"
  | "emp_key"
  | "emp_agents"
  | "emp_ready"
  | "dba_db";

const PERSONAL_STEPS: Step[] = ["p_jev", "p_agents", "p_mode", "p_ready"];
const JEV_MODELS = ["jev-latest", "jev-mini"];
const MODE_LABEL: Record<EngineMode, string> = {
  enforce: "막기",
  shadow: "지켜보기",
  record: "기록만",
};

function extractHost(url: string): string {
  try {
    return new URL(url.includes("://") ? url : `https://${url}`).hostname;
  } catch {
    return "";
  }
}

export default function Onboarding({
  initialConfig,
  onComplete,
  onCancel,
}: {
  initialConfig?: AppConfig | null;
  onComplete: (config: AppConfig) => void;
  onCancel?: () => void;
}) {
  // The personal role installs hooks that post to a local engine (127.0.0.1:47380) this app
  // never starts, so every call would be denied: the company app offers employee and officer only.
  const [role, setRole] = useState<UserRole>(initialConfig?.role === "dba" ? "dba" : "employee");
  const [step, setStep] = useState<Step>("start");
  const [connectionMode] = useState<"demo" | "live">("live");

  // Personal (1.0.11) Jev state
  const [jevMode, setJevMode] = useState<"api" | "local">(
    initialConfig && initialConfig.role === "personal" && initialConfig.jevMode ? initialConfig.jevMode : "api"
  );
  const [jevApiKey, setJevApiKey] = useState(
    initialConfig && initialConfig.role === "personal" && initialConfig.jevApiKey ? initialConfig.jevApiKey : ""
  );
  const [jevUrl, setJevUrl] = useState(
    initialConfig && initialConfig.role === "personal" && initialConfig.jevUrl
      ? initialConfig.jevUrl
      : ""
  );
  const [jevModel, setJevModel] = useState(
    initialConfig && initialConfig.role === "personal" && initialConfig.jevModel
      ? initialConfig.jevModel
      : ""
  );
  const [jevVerified, setJevVerified] = useState<boolean>(false);
  const [jevChecking, setJevChecking] = useState<boolean>(false);
  const [jevError, setJevError] = useState<string | null>(null);
  const [editingFolderAgent, setEditingFolderAgent] = useState<string | null>(null);

  // Server Address & optional CA cert (configured in employee / DBA next step)
  const [serverUrl, setServerUrl] = useState(
    initialConfig && initialConfig.role !== "personal"
      ? initialConfig.serverUrl
      : ""
  );
  const [caCertPath, setCaCertPath] = useState(initialConfig?.caCertPath ?? "");
  const [caCertPem, setCaCertPem] = useState(initialConfig?.caCertPem ?? "");

  const [caPathError, setCaPathError] = useState<string | null>(null);

  // A typed path (the picker gives a bare file name and the content) is read by the app itself.
  useEffect(() => {
    const path = caCertPath.trim();
    if (!/[\\/]/.test(path)) return;
    let alive = true;
    const timer = setTimeout(() => {
      readPemFile(path)
        .then((pem) => {
          if (!alive) return;
          setCaCertPem(pem);
          setCaPathError(null);
        })
        .catch((e) => {
          if (!alive) return;
          setCaCertPem("");
          setCaPathError(e instanceof Error ? e.message : String(e));
        });
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [caCertPath]);

  const handleTypeCaPath = (v: string) => {
    setCaCertPath(v);
    setCaPathError(null);
    if (!v.trim()) setCaCertPem("");
  };

  const handlePickPemFile = (file: File | null | undefined) => {
    if (!file) return;
    setCaPathError(null);
    setCaCertPath(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setCaCertPem(reader.result);
      }
    };
    reader.readAsText(file);
  };

  // Employee state: user key (`whk_…`) verified via GET /v1/me
  const [userKey, setUserKey] = useState(
    initialConfig && initialConfig.role === "employee" ? initialConfig.userKey : ""
  );
  const [meInfo, setMeInfo] = useState<MeInfo | null>(null);
  const [keyError, setKeyError] = useState<{ status: number; message: string } | null>(null);
  const [departmentTag, setDepartmentTag] = useState<DepartmentTag>(
    initialConfig && (initialConfig.role === "employee" || initialConfig.role === "personal")
      ? initialConfig.departmentTag
      : "개발"
  );
  const [localAgents, setLocalAgents] = useState<LocalHookAgent[]>([]);
  const [pickedAgents, setPickedAgents] = useState<Set<string>>(new Set(["claude", "cursor"]));
  const [hookMode, setHookMode] = useState<EngineMode>(
    initialConfig && (initialConfig.role === "employee" || initialConfig.role === "personal")
      ? initialConfig.serverMode
      : "shadow"
  );
  const [agentFolders, setAgentFolders] = useState<Record<string, string>>(
    initialConfig && (initialConfig.role === "employee" || initialConfig.role === "personal") && initialConfig.agentFolders
      ? initialConfig.agentFolders
      : {}
  );
  const [finishing, setFinishing] = useState(false);

  // DBA state: PG DB + admin token (handoff section 2)
  const [dbUrl, setDbUrl] = useState(
    initialConfig?.role === "dba" ? initialConfig.dbUrl : ""
  );
  const [dbUser, setDbUser] = useState(initialConfig?.role === "dba" ? initialConfig.dbUser : "");
  const [dbName, setDbName] = useState(initialConfig?.role === "dba" ? initialConfig.dbName : "");
  const [dbPassword, setDbPassword] = useState(initialConfig?.role === "dba" ? initialConfig.dbPassword : "");
  const [adminToken, setAdminToken] = useState(initialConfig?.role === "dba" ? initialConfig.adminToken : "");
  const [wazuhManagerUrl, setWazuhManagerUrl] = useState(
    initialConfig?.role === "dba" ? initialConfig.wazuhManagerUrl : ""
  );

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const adapter = getBackendAdapter(
    role === "dba"
      ? {
          role: "dba",
          serverUrl,
          dbUrl,
          dbUser,
          dbName,
          dbPassword,
          adminToken,
          caCertPath: caCertPath || undefined,
          caCertPem: caCertPem || undefined,
          engineApiUrl: serverUrl,
          wazuhManagerUrl,
          actorName: "보안담당자",
          connectionMode: "live",
        }
      : {
          role: "employee",
          serverUrl,
          userKey,
          caCertPath: caCertPath || undefined,
          caCertPem: caCertPem || undefined,
          wazuhClientId: "",
          wazuhAgentName: "",
          employeeName: "",
          employeeEmail: "",
          department: "",
          departmentTag,
          serverMode: "enforce",
          selectedAgents: [],
          connectionMode: "live",
        }
  );

  useEffect(() => {
    adapter.getLocalHooks().then((list) => {
      setLocalAgents(list);
      setPickedAgents(new Set(list.filter((a) => a.found).map((a) => a.kind)));
      setAgentFolders((prev) => {
        const next = { ...prev };
        for (const a of list) {
          if (next[a.kind] === undefined && a.folder) {
            next[a.kind] = a.folder;
          }
        }
        return next;
      });
    });
  }, []);

  // The DB and Wazuh addresses follow the server address as it is typed (the officer types it on
  // the same page), until the officer edits the DB address by hand.
  const dbUrlEdited = useRef(Boolean(initialConfig?.role === "dba" && initialConfig.dbUrl));
  useEffect(() => {
    const h = serverUrl.trim() ? extractHost(serverUrl.trim()) : "";
    if (!dbUrlEdited.current) setDbUrl(h ? `postgres://withhuman_viewer@${h}:15432/withhuman?sslmode=verify-full` : "");
    if (h) setWazuhManagerUrl(`https://${h}:55000`);
  }, [serverUrl]);

  const foundAgents = localAgents.filter((a) => a.found);
  const allFoundSelected = foundAgents.length > 0 && foundAgents.every((a) => pickedAgents.has(a.kind));

  const flow: Step[] =
    role === "personal"
      ? ["start", "p_jev", "p_agents", "p_mode", "p_ready"]
      : role === "employee"
        ? ["start", "emp_key", "emp_agents", "emp_ready"]
        : ["start", "dba_db"];
  const stepIdx = flow.indexOf(step);
  const isPersonalWizard = PERSONAL_STEPS.includes(step);
  const personalStepNum = PERSONAL_STEPS.indexOf(step) + 1;

  const verifyJev = async () => {
    setJevChecking(true);
    setJevError(null);
    await new Promise((r) => setTimeout(r, 260));
    if (jevMode === "api" && !jevApiKey.trim()) {
      setJevVerified(false);
      setJevError("Jev API 키를 입력하세요.");
    } else if (jevMode === "local" && !jevUrl.trim()) {
      setJevVerified(false);
      setJevError("로컬 Jev 주소를 입력하세요.");
    } else {
      setJevVerified(true);
    }
    setJevChecking(false);
  };

  const runVerifyUserKey = async () => {
    setTesting(true);
    setKeyError(null);
    setMeInfo(null);
    try {
      const info = await adapter.verifyUserKey(serverUrl, userKey);
      setMeInfo(info);
      // The server names no team; the one picked here stays. Its mode is the engine's own.
      setHookMode(info.serverMode);
    } catch (e) {
      if (e instanceof ApiError) {
        setKeyError({ status: e.status, message: e.message });
      } else {
        const isTauri =
          typeof (window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke ===
          "function";
        const detail = e instanceof Error ? e.message : "네트워크 오류";
        setKeyError({
          status: 0,
          message: isTauri
            ? `서버 연결 실패: ${detail}`
            : `브라우저 미리보기에서는 CORS/자체 CA로 연결할 수 없습니다. 데스크톱 앱(npm run app:run 또는 .exe)에서 실행하세요. (${detail})`,
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const runDbaDbTest = async () => {
    setTesting(true);
    setTestResult(null);
    const res = await adapter.testDbaDatabase({
      dbUrl,
      dbUser,
      dbName,
      dbPassword,
      engineApiUrl: serverUrl,
      wazuhManagerUrl,
      adminToken,
      caCertPem: caCertPem || undefined,
    });
    setTestResult(res);
    setTesting(false);
  };

  const handleFinishPersonal = async () => {
    const chosen = localAgents.filter((a) => a.found && pickedAgents.has(a.kind)).map((a) => a.kind);
    const cleanedFolders: Record<string, string> = {};
    for (const kind of chosen) {
      const f = (agentFolders[kind] ?? "").trim();
      if (f) cleanedFolders[kind] = f;
      await adapter.updateLocalHook(kind, { installed: true, mode: hookMode, folder: f || null }, "http://127.0.0.1:47380");
    }
    onComplete({
      role: "personal",
      serverUrl: "http://127.0.0.1:47380",
      userKey: "",
      wazuhClientId: "wz-0101",
      wazuhAgentName: "LOCAL-PC",
      employeeName: "개인 사용자",
      employeeEmail: "local@localhost",
      department: "로컬",
      departmentTag: "개발",
      serverMode: hookMode,
      selectedAgents: chosen,
      agentFolders: cleanedFolders,
      jevMode,
      jevApiKey: jevMode === "api" ? jevApiKey.trim() : undefined,
      jevUrl: jevMode === "local" ? jevUrl.trim() : undefined,
      jevModel,
      connectionMode: "live",
    });
  };

  const handleFinishEmployee = async () => {
    if (finishing) return;
    setFinishing(true);
    try {
      const chosen = localAgents.filter((a) => a.found && pickedAgents.has(a.kind)).map((a) => a.kind);
      const cleanedFolders: Record<string, string> = {};
      const hookErrors: string[] = [];
      for (const kind of chosen) {
        const f = (agentFolders[kind] ?? "").trim();
        if (f) cleanedFolders[kind] = f;
        try {
          await adapter.updateLocalHook(
            kind,
            { installed: true, mode: hookMode, folder: f || null, team: departmentTag },
            serverUrl.trim(),
            userKey.trim()
          );
        } catch (e) {
          hookErrors.push(`${kind}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      hookErrors.push(...adapter.takeHookWarnings());
      if (hookErrors.length > 0) {
        window.alert(`훅 설치 중 오류:\n${hookErrors.join("\n")}\n\n세션 화면의 '에이전트 훅' 탭에서 다시 설치할 수 있습니다.`);
      }
      const firstClient = meInfo?.clients[0];
      onComplete({
        role: "employee",
        serverUrl: serverUrl.trim(),
        userKey: userKey.trim(),
        caCertPath: caCertPath.trim() || undefined,
        caCertPem: caCertPem || undefined,
        wazuhClientId: firstClient?.id ?? "",
        wazuhAgentName: firstClient?.host ?? "",
        employeeName: meInfo?.employeeName ?? "",
        employeeEmail: meInfo?.user ?? "",
        department: meInfo?.department ?? "사내",
        departmentTag,
        serverMode: hookMode,
        selectedAgents: chosen,
        agentFolders: cleanedFolders,
        connectionMode,
      });
    } finally {
      setFinishing(false);
    }
  };

  const handleFinishDba = () => {
    onComplete({
      role: "dba",
      serverUrl: serverUrl.trim(),
      dbUrl: dbUrl.trim(),
      dbUser: dbUser.trim(),
      dbName: dbName.trim(),
      dbPassword,
      adminToken: adminToken.trim(),
      caCertPath: caCertPath.trim() || undefined,
      caCertPem: caCertPem || undefined,
      engineApiUrl: serverUrl.trim(),
      wazuhManagerUrl: wazuhManagerUrl.trim(),
      actorName: "보안담당자",
      connectionMode,
    });
  };

  const goBack = () => {
    setTestResult(null);
    setKeyError(null);
    if (stepIdx > 0) setStep(flow[stepIdx - 1]);
  };

  const goNext = () => {
    setTestResult(null);
    if (step === "start") {
      if (role === "personal") setStep("p_jev");
      else if (role === "employee") setStep("emp_key");
      else setStep("dba_db");
    } else if (stepIdx < flow.length - 1) {
      setStep(flow[stepIdx + 1]);
    }
  };

  const toggleAllAgents = () => {
    if (allFoundSelected) setPickedAgents(new Set());
    else setPickedAgents(new Set(foundAgents.map((a) => a.kind)));
  };

  // =========================================================================
  // Personal 1.0.11 Wizard Layout (Left 1/4~4/4 Card + Right Live 상태 Panel)
  // =========================================================================
  if (isPersonalWizard) {
    const selectedAgentObjs = localAgents.filter((a) => a.found && pickedAgents.has(a.kind));
    const stepMeta =
      step === "p_jev"
        ? { icon: KeyRound, title: "Jev" }
        : step === "p_agents"
          ? { icon: Bot, title: "에이전트" }
          : step === "p_mode"
            ? { icon: Shield, title: "동작" }
            : { icon: Rocket, title: "준비" };
    const StepIcon = stepMeta.icon;

    return (
      <div className="flex h-screen bg-[#ffffff] text-[#18181b] select-none">
        {/* Left main wizard column */}
        <div className="flex min-w-0 flex-1 flex-col bg-white">
          {/* Header with step progress bar (1/4 ~ 4/4) */}
          <div className="flex h-16 shrink-0 items-center justify-between px-7">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-lg bg-[#f4f4f5] text-[#18181b]">
                <StepIcon className="size-4" />
              </span>
              <span className="text-[16px] font-bold">{stepMeta.title}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#e4e4e7]">
                <div
                  className="h-full rounded-full bg-[#18181b] transition-all"
                  style={{ width: `${(personalStepNum / 4) * 100}%` }}
                />
              </div>
              <span className="tnum text-[12px] font-medium text-[#71717a]">{personalStepNum}/4</span>
            </div>
          </div>

          {/* Step content */}
          <div className="scroll min-h-0 flex-1 overflow-y-auto px-7 pb-6">
            <div className="rounded-2xl border border-[#e4e4e7] bg-[#ffffff] p-5">
              {/* 1/4: Jev API / 로컬 Jev */}
              {step === "p_jev" && (
                <div className="flex flex-col gap-4">
                  <div className="grid grid-cols-2 rounded-xl bg-[#f4f4f5] p-1">
                    {(
                      [
                        ["api", "Jev API"],
                        ["local", "로컬 Jev"],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setJevMode(m);
                          setJevVerified(false);
                          setJevError(null);
                        }}
                        className={cn(
                          "h-9 rounded-lg text-[13px] font-semibold transition-colors",
                          jevMode === m ? "bg-white text-[#18181b] shadow-xs" : "text-[#71717a] hover:text-[#18181b]"
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {jevMode === "api" ? (
                    <div className="flex flex-col gap-2">
                      <label className="text-[12.5px] font-medium text-[#18181b]">키</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          value={jevApiKey}
                          onChange={(e) => {
                            setJevApiKey(e.target.value);
                            setJevVerified(false);
                            setJevError(null);
                          }}
                          placeholder="jev_…"
                          className="h-10 flex-1 rounded-xl border border-[#18181b]/35 bg-white px-3 font-mono text-[13px] text-[#18181b] outline-none focus:border-[#18181b]"
                        />
                        <button
                          type="button"
                          disabled={jevChecking}
                          onClick={verifyJev}
                          className="h-10 rounded-xl border border-[#e4e4e7] bg-white px-4 text-[13px] font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40"
                        >
                          {jevChecking ? <Loader2 className="size-4 animate-spin" /> : "확인"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <label className="text-[12.5px] font-medium text-[#18181b]">주소</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={jevUrl}
                          onChange={(e) => {
                            setJevUrl(e.target.value);
                            setJevVerified(false);
                            setJevError(null);
                          }}
                          placeholder="https://jev.withhuman.org"
                          className="h-10 flex-1 rounded-xl border border-[#18181b]/35 bg-white px-3 font-mono text-[13px] text-[#18181b] outline-none focus:border-[#18181b]"
                        />
                        <button
                          type="button"
                          disabled={jevChecking}
                          onClick={verifyJev}
                          className="h-10 rounded-xl border border-[#e4e4e7] bg-white px-4 text-[13px] font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40"
                        >
                          {jevChecking ? <Loader2 className="size-4 animate-spin" /> : "확인"}
                        </button>
                      </div>
                    </div>
                  )}

                  {jevError && (
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#b91c1c]">
                      <CircleAlert className="size-3.5" />
                      {jevError}
                    </div>
                  )}

                  <div className="flex flex-col gap-2 pt-1">
                    <span className="inline-flex w-fit items-center rounded-md bg-[#15803d]/12 px-2 py-0.5 text-[11.5px] font-semibold text-[#15803d]">
                      모델 {JEV_MODELS.length}
                    </span>
                    <select
                      value={jevModel}
                      onChange={(e) => setJevModel(e.target.value)}
                      className="h-10 w-full rounded-xl border border-[#e4e4e7] bg-white px-3 font-mono text-[13px] text-[#18181b] outline-none focus:border-[#18181b]"
                    >
                      {JEV_MODELS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* 2/4: 에이전트 + 폴더 지정 */}
              {step === "p_agents" && (
                <div className="flex flex-col gap-2">
                  {localAgents.map((a) => {
                    const checked = a.found && pickedAgents.has(a.kind);
                    const customFolder = (agentFolders[a.kind] ?? "").trim();
                    const editing = editingFolderAgent === a.kind;
                    return (
                      <div
                        key={a.kind}
                        className={cn(
                          "flex flex-col gap-2 rounded-xl border border-[#e4e4e7] bg-white px-3.5 py-2.5",
                          !a.found && "opacity-45"
                        )}
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            disabled={!a.found}
                            checked={checked}
                            onChange={() =>
                              setPickedAgents((prev) => {
                                const next = new Set(prev);
                                if (next.has(a.kind)) next.delete(a.kind);
                                else next.add(a.kind);
                                return next;
                              })
                            }
                            className="size-4 accent-[#18181b]"
                          />
                          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#f4f4f5]">
                            <AgentLogo kind={a.kind} size={20} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] font-semibold text-[#18181b]">{a.name}</div>
                            <div className="truncate font-mono text-[11.5px] text-[#71717a]">
                              {!a.found ? "없음" : customFolder || "모든 폴더"}
                            </div>
                          </div>
                          {a.found && (
                            <button
                              type="button"
                              onClick={() => {
                                if (customFolder && !editing) {
                                  setAgentFolders((prev) => {
                                    const next = { ...prev };
                                    delete next[a.kind];
                                    return next;
                                  });
                                } else {
                                  setEditingFolderAgent(editing ? null : a.kind);
                                }
                              }}
                              className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-[#18181b] hover:bg-[#f4f4f5]"
                            >
                              <FolderOpen className="size-3.5 text-[#71717a]" />
                              {customFolder && !editing ? "모든 폴더" : "폴더 지정"}
                            </button>
                          )}
                        </div>
                        {a.found && editing && (
                          <div className="flex items-center gap-2 pl-11">
                            <input
                              type="text"
                              value={agentFolders[a.kind] ?? ""}
                              onChange={(e) =>
                                setAgentFolders((prev) => ({
                                  ...prev,
                                  [a.kind]: e.target.value,
                                }))
                              }
                              placeholder="예: D:\workspace 또는 payment-core"
                              className="h-8 flex-1 rounded-lg border border-[#e4e4e7] bg-[#ffffff] px-2.5 font-mono text-[12px] outline-none focus:border-[#18181b]"
                            />
                            <button
                              type="button"
                              onClick={() => setEditingFolderAgent(null)}
                              className="h-8 rounded-lg bg-[#18181b] px-3 text-[12px] font-medium text-white"
                            >
                              적용
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 3/4: 동작 (막기 / 지켜보기 / 기록만) */}
              {step === "p_mode" && (
                <div className="flex flex-col gap-2.5">
                  {(
                    [
                      { id: "enforce" as EngineMode, title: "막기", desc: "시키지 않은 호출 차단", icon: Shield, recommended: false },
                      { id: "shadow" as EngineMode, title: "지켜보기", desc: "판정해서 기록, 차단 없음", icon: Eye, recommended: true },
                      { id: "record" as EngineMode, title: "기록만", desc: "판정 없이 기록", icon: FileEdit, recommended: false },
                    ] as const
                  ).map(({ id, title, desc, icon: Icon, recommended }) => {
                    const active = hookMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setHookMode(id)}
                        className={cn(
                          "flex items-center gap-3.5 rounded-xl border bg-white px-4 py-3.5 text-left transition-colors",
                          active ? "border-[#18181b] ring-1 ring-[#18181b]/20" : "border-[#e4e4e7] hover:bg-[#f4f4f5]"
                        )}
                      >
                        <span
                          className={cn(
                            "grid size-4.5 shrink-0 place-items-center rounded-full border",
                            active ? "border-[#18181b]" : "border-[#d4d4d8]"
                          )}
                        >
                          {active && <span className="size-2.5 rounded-full bg-[#18181b]" />}
                        </span>
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#f4f4f5] text-[#18181b]">
                          <Icon className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[13.5px] font-semibold text-[#18181b]">{title}</div>
                          <div className="text-[12px] text-[#71717a]">{desc}</div>
                        </div>
                        {recommended && (
                          <span className="rounded-md bg-[#f4f4f5] px-2 py-0.5 text-[11px] font-semibold text-[#71717a]">
                            권장
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 4/4: 준비 (요약) */}
              {step === "p_ready" && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#71717a]">
                    <span>요약</span>
                  </div>
                  <div className="flex flex-col divide-y divide-[#e4e4e7] rounded-xl bg-white px-4 py-1 text-[13px]">
                    <SummaryLine icon={Server} label="엔진" value="이 기기" />
                    <SummaryLine icon={Link2} label="주소" value="127.0.0.1:47380" mono />
                    <SummaryLine icon={Eye} label="동작" value={MODE_LABEL[hookMode]} />
                    <SummaryLine icon={Sparkles} label="Jev" value={jevMode === "api" ? "Jev API" : "로컬 Jev"} />
                    <SummaryLine
                      icon={KeyRound}
                      label={jevMode === "api" ? "Jev 키" : "Jev 주소"}
                      value={jevMode === "api" ? (jevApiKey ? `${jevApiKey.slice(0, 8)}••••` : "미입력") : jevUrl}
                      mono
                    />
                    <div className="flex items-center justify-between py-2.5">
                      <span className="inline-flex items-center gap-2 text-[#71717a]">
                        <Bot className="size-3.5" />
                        에이전트
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#18181b]">
                        {selectedAgentObjs.slice(0, 4).map((a) => (
                          <AgentLogo key={a.kind} kind={a.kind} size={15} />
                        ))}
                        <span className="tnum">{selectedAgentObjs.length}</span>
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom buttons */}
          <div className="flex h-16 shrink-0 items-center justify-end gap-2 border-t border-[#e4e4e7] px-7">
            <button
              type="button"
              onClick={goBack}
              className="h-9 rounded-lg border border-[#e4e4e7] bg-white px-4 text-[13px] font-medium text-[#18181b] hover:bg-[#f4f4f5]"
            >
              이전
            </button>
            {step === "p_ready" ? (
              <button
                type="button"
                onClick={handleFinishPersonal}
                className="h-9 rounded-lg bg-[#18181b] px-5 text-[13px] font-semibold text-white hover:brightness-110"
              >
                시작하기
              </button>
            ) : (
              <button
                type="button"
                disabled={step === "p_jev" && jevMode === "api" && !jevApiKey.trim() && !jevVerified}
                onClick={goNext}
                className="h-9 rounded-lg bg-[#18181b] px-5 text-[13px] font-semibold text-white hover:brightness-110 disabled:opacity-40"
              >
                다음
              </button>
            )}
          </div>
        </div>

        {/* Right live 상태 panel (matches 1.0.11 screenshots) */}
        <aside className="flex w-[260px] shrink-0 flex-col gap-5 border-l border-[#e4e4e7] bg-[#fafafa] p-5">
          <div className="flex items-center gap-2 text-[14px] font-bold text-[#18181b]">
            <span className="grid size-7 place-items-center rounded-lg bg-[#f4f4f5]">
              <Activity className="size-4" />
            </span>
            상태
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[11.5px] font-semibold text-[#71717a]">Jev</span>
            <div className="flex items-center justify-between text-[13px]">
              <span className="inline-flex items-center gap-2 text-[#18181b]">
                <KeyRound className="size-3.5 text-[#71717a]" />
                {jevMode === "api" ? "키" : "주소"}
              </span>
              {jevVerified ? (
                <CheckCircle2 className="size-4 text-[#15803d]" />
              ) : (
                <span className="size-3.5 rounded-full border border-[#d4d4d8]" />
              )}
            </div>
            <div className="flex items-center gap-2 font-mono text-[12.5px] text-[#18181b]">
              <Sparkles className="size-3.5 text-[#71717a]" />
              {jevModel}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[11.5px] font-semibold text-[#71717a]">에이전트</span>
            {selectedAgentObjs.length === 0 ? (
              <span className="text-[12px] text-[#71717a]">선택 없음</span>
            ) : (
              selectedAgentObjs.map((a) => (
                <div key={a.kind} className="flex items-center justify-between text-[13px]">
                  <span className="inline-flex items-center gap-2 font-medium text-[#18181b]">
                    <AgentLogo kind={a.kind} size={15} />
                    {a.name}
                  </span>
                  <CheckCircle2 className="size-3.5 text-[#15803d]" />
                </div>
              ))
            )}
          </div>

          <div className="flex flex-col gap-2.5">
            <span className="text-[11.5px] font-semibold text-[#71717a]">엔진 4/4</span>
            {["기록 저장소", "판정", "원인 추적", "수집"].map((svc) => (
              <div key={svc} className="flex items-center justify-between text-[13px]">
                <span className="inline-flex items-center gap-2 text-[#18181b]">
                  <Box className="size-3.5 text-[#71717a]" />
                  {svc}
                </span>
                <CheckCircle2 className="size-3.5 text-[#15803d]" />
              </div>
            ))}
          </div>
        </aside>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#ffffff] text-[#18181b] select-none">
      {/* Top logo band */}
      <div className="flex h-[100px] shrink-0 flex-col items-center justify-end gap-2">
        <div className="grid size-13 place-items-center rounded-2xl border border-[#e4e4e7] bg-white shadow-[0_6px_24px_rgba(113,75,208,0.14)]">
          <Shield className="size-7 text-[#18181b]" strokeWidth={2.1} />
        </div>
      </div>

      {/* Main step body */}
      <main className="scroll min-h-0 flex-1 overflow-y-auto px-6">
        <div className="mx-auto flex max-w-[580px] flex-col items-center gap-4 pt-5 pb-6">
          {/* Step 1: Role Selection (Personal / Employee / DBA) */}
          {step === "start" && (
            <>
              <div className="text-center">
                <h1 className="text-[24px] font-bold tracking-[-0.02em] text-[#18181b]">WithHuman</h1>
                <p className="mt-1 text-[14px] text-[#71717a]">사용할 모드를 선택하세요</p>
              </div>

              <div className="flex w-full flex-col gap-2 rounded-2xl border border-[#e4e4e7] bg-white p-3 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <RoleChoice
                  selected={role === "employee"}
                  onClick={() => setRole("employee")}
                  icon={<User className="size-5" strokeWidth={2.1} />}
                  title="일반 직원"
                />
                <RoleChoice
                  selected={role === "dba"}
                  onClick={() => setRole("dba")}
                  icon={<Database className="size-5" strokeWidth={2.1} />}
                  title="보안담당자"
                />
              </div>
            </>
          )}

          {/* Employee Step 2: Server Address + CA Cert + User Key (`whk_…`) + Department Tag */}
          {step === "emp_key" && (
            <>
              <div className="text-center">
                <h1 className="text-[23px] font-bold tracking-[-0.02em]">회사 서버 · 사용자 인증</h1>
                <p className="mt-1 text-[13.5px] text-[#71717a]">서버 주소, CA 인증서, 사용자 키와 부서 태그를 입력하세요</p>
              </div>

              <div className="flex w-full flex-col gap-3 rounded-2xl border border-[#e4e4e7] bg-white p-4 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
                  <Label>서버 주소</Label>
                  <InputField mono value={serverUrl} onChange={setServerUrl} placeholder="https://<서버>:8080" />
                  <Label>CA 인증서</Label>
                  <PemFilePicker value={caCertPath} loaded={!!caCertPem} error={caPathError} onChange={handleTypeCaPath} onPickFile={handlePickPemFile} />
                </div>
              </div>

              <div className="flex w-full flex-col gap-3 rounded-2xl border border-[#e4e4e7] bg-white p-4 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <div className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5">
                  <Label>사용자 키</Label>
                  <InputField
                    mono
                    secure
                    value={userKey}
                    onChange={(v) => {
                      setUserKey(v);
                      setMeInfo(null);
                      setKeyError(null);
                    }}
                    placeholder="whk_…"
                  />
                  <button
                    type="button"
                    disabled={testing || !userKey.trim()}
                    onClick={runVerifyUserKey}
                    className="h-8 rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] px-3 text-[12.5px] font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40"
                  >
                    {testing ? <Loader2 className="size-3.5 animate-spin" /> : "키 확인"}
                  </button>
                </div>

                {meInfo && (
                  <div className="flex items-center gap-2 rounded-lg bg-[#15803d]/12 px-3 py-2 text-[12px] font-medium text-[#15803d]">
                    <Check className="size-3.5 shrink-0" />
                    <span>
                      인증됨 · {meInfo.employeeName} ({meInfo.user})
                    </span>
                  </div>
                )}

                {keyError && (
                  <div
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-3 py-2 text-[12px] font-medium",
                      keyError.status === 403 ? "bg-[#b91c1c]/15 text-[#b91c1c]" : "bg-[#d98a06]/15 text-[#b57204]"
                    )}
                  >
                    <CircleAlert className="size-3.5 shrink-0" />
                    <span>
                      [{keyError.status}] {keyError.message}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex w-full flex-col gap-3 rounded-2xl border border-[#e4e4e7] bg-white p-4 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-[12.5px]">
                  <Label>부서 태그</Label>
                  <div className="flex items-center gap-1.5">
                    {(["개발", "보안", "운영"] as DepartmentTag[]).map((tag) => {
                      const active = departmentTag === tag;
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setDepartmentTag(tag)}
                          className={cn(
                            "h-8 flex-1 rounded-lg border text-[12.5px] font-semibold transition-colors",
                            active
                              ? "border-[#18181b] bg-[#18181b]/12 text-[#18181b]"
                              : "border-[#e4e4e7] bg-[#ffffff] text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b]"
                          )}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Employee Step 3: Mode + Agent Hook + Folder Selection */}
          {step === "emp_agents" && (
            <>
              <div className="text-center">
                <h1 className="text-[23px] font-bold tracking-[-0.02em]">모드 · 에이전트 설정</h1>
                <p className="mt-1 text-[13.5px] text-[#71717a]">동작 모드와 에이전트별 작업 폴더를 지정합니다</p>
              </div>

              <div className="flex w-full flex-col gap-2">
                <span className="px-1 text-[12.5px] font-semibold text-[#18181b]">서버 모드</span>
                <div className="grid w-full grid-cols-3 gap-2">
                  {(
                    [
                      ["enforce", "차단 (enforce)", "위험 호출 즉시 차단"],
                      ["shadow", "경고 (shadow)", "판정 기록 · 실행 유지"],
                      ["record", "기록 (record)", "호출 내역만 수집"],
                    ] as [EngineMode, string, string][]
                  ).map(([m, title, desc]) => {
                    const active = hookMode === m;
                    // The engine's mode is the server's (WITHHUMAN_MODE in server.env); shown, not chosen.
                    return (
                      <div
                        key={m}
                        className={cn(
                          "flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left",
                          active
                            ? "border-[#18181b] bg-[#f4f4f5]/70 text-[#18181b]"
                            : "border-[#e4e4e7] bg-white text-[#71717a] opacity-50"
                        )}
                      >
                        <span className="text-[13px] font-semibold text-[#18181b]">{title}</span>
                        <span className="text-[11px] text-[#71717a]">{desc}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex w-full flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[12.5px] font-semibold text-[#18181b]">
                    에이전트 · 폴더 지정 ({pickedAgents.size}/{foundAgents.length})
                  </span>
                  <button
                    type="button"
                    onClick={toggleAllAgents}
                    className="text-[12px] font-medium text-[#18181b] hover:underline"
                  >
                    {allFoundSelected ? "전체 해제" : "전체 선택"}
                  </button>
                </div>
                <div className="flex w-full flex-col gap-1.5 rounded-2xl border border-[#e4e4e7] bg-white p-2.5 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                  {localAgents.map((a) => {
                    const checked = a.found && pickedAgents.has(a.kind);
                    return (
                      <div
                        key={a.kind}
                        className={cn(
                          "flex flex-col gap-2 rounded-xl px-3 py-2 transition-colors",
                          !a.found && "opacity-40",
                          checked ? "bg-[#f4f4f5]/70 ring-1 ring-[#18181b]/40" : "hover:bg-[#f4f4f5]"
                        )}
                      >
                        <button
                          type="button"
                          disabled={!a.found}
                          onClick={() =>
                            setPickedAgents((prev) => {
                              const next = new Set(prev);
                              if (next.has(a.kind)) next.delete(a.kind);
                              else next.add(a.kind);
                              return next;
                            })
                          }
                          className="flex w-full items-center gap-3 text-left"
                        >
                          <AgentLogo kind={a.kind} size={20} />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-semibold text-[#18181b]">{a.name}</div>
                            <div className="truncate font-mono text-[11px] text-[#71717a]">
                              {!a.found ? "미설치" : agentFolders[a.kind]?.trim() || "모든 폴더"}
                            </div>
                          </div>
                          <span
                            className={cn(
                              "grid size-4.5 place-items-center rounded-full border",
                              checked ? "border-[#18181b] bg-[#18181b] text-white" : "border-[#e4e4e7] bg-white"
                            )}
                          >
                            {checked && <Check className="size-2.5" strokeWidth={3} />}
                          </span>
                        </button>
                        {checked && (
                          <div className="flex items-center gap-2 pl-8">
                            <FolderOpen className="size-3.5 shrink-0 text-[#18181b]" />
                            <input
                              type="text"
                              value={agentFolders[a.kind] ?? ""}
                              onChange={(e) =>
                                setAgentFolders((prev) => ({
                                  ...prev,
                                  [a.kind]: e.target.value,
                                }))
                              }
                              placeholder="적용 폴더 경로 또는 폴더명 (비우면 전체)"
                              className="h-7 w-full rounded-md border border-[#e4e4e7] bg-white px-2 font-mono text-[11.5px] text-[#18181b] outline-none focus:border-[#18181b]"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Employee Step 4: Ready */}
          {step === "emp_ready" && (
            <>
              <div className="text-center">
                <h1 className="text-[23px] font-bold tracking-[-0.02em]">준비 완료</h1>
                <p className="mt-1 text-[13.5px] text-[#71717a]">키와 에이전트 훅을 저장하고 내 세션을 엽니다</p>
              </div>
              <div className="flex w-full flex-col gap-3 rounded-2xl border border-[#e4e4e7] bg-white p-4 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <ReadyRow icon={Server} title="회사 서버 (Collector)" detail={serverUrl} />
                <ReadyRow
                  icon={KeyRound}
                  title="사용자 인증 (/v1/me)"
                  detail={`${meInfo?.employeeName || "-"} · ${meInfo?.user || "미인증"} [${departmentTag}]`}
                />
                <ReadyRow icon={Wrench} title="에이전트 훅" detail={`${pickedAgents.size}개 에이전트 · 모드 ${hookMode}`} />
              </div>
            </>
          )}

          {/* DBA Step 2: Server + CA + PostgreSQL DB + Admin Token */}
          {step === "dba_db" && (
            <>
              <div className="text-center">
                <h1 className="text-[23px] font-bold tracking-[-0.02em]">보안담당자 DB · 관리 API 연결</h1>
                <p className="mt-1 text-[13.5px] text-[#71717a]">서버 주소, DB 비밀번호와 admin 토큰을 입력하세요</p>
              </div>

              <div className="flex w-full flex-col gap-3 rounded-2xl border border-[#e4e4e7] bg-white p-4 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
                  <Label>서버 주소</Label>
                  <InputField
                    mono
                    value={serverUrl}
                    onChange={(v) => {
                      setServerUrl(v);
                      setTestResult(null);
                    }}
                    placeholder="예: https://192.168.45.193:8080"
                  />
                  <Label>CA 인증서</Label>
                  <PemFilePicker value={caCertPath} loaded={!!caCertPem} error={caPathError} onChange={handleTypeCaPath} onPickFile={handlePickPemFile} />
                  <Label>DB 주소</Label>
                  <InputField
                    mono
                    value={dbUrl}
                    onChange={(v) => {
                      dbUrlEdited.current = v.trim() !== "";
                      setDbUrl(v);
                      setTestResult(null);
                    }}
                    placeholder="예: postgres://withhuman_viewer@<서버 이름>:15432/withhuman?sslmode=verify-full"
                  />
                  <Label>사용자</Label>
                  <InputField value={dbUser} onChange={setDbUser} placeholder="예: withhuman_viewer" />
                  <Label>데이터베이스</Label>
                  <InputField value={dbName} onChange={setDbName} placeholder="예: withhuman" />
                  <Label>DB 비밀번호</Label>
                  <InputField
                    secure
                    value={dbPassword}
                    onChange={(v) => {
                      setDbPassword(v);
                      setTestResult(null);
                    }}
                    placeholder="서버 설치 시 출력된 DB 비밀번호"
                  />
                </div>
              </div>

              <div className="flex w-full flex-col gap-3 rounded-2xl border border-[#e4e4e7] bg-white p-4 shadow-[0_4px_20px_rgba(42,27,73,0.05)]">
                <div className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5">
                  <Label>Admin 토큰</Label>
                  <InputField
                    mono
                    secure
                    value={adminToken}
                    onChange={(v) => {
                      setAdminToken(v);
                      setTestResult(null);
                    }}
                    placeholder="서버 설치 시 출력된 Admin 토큰"
                  />
                </div>

                <div className="flex items-center justify-between pt-1">
                  {testResult ? (
                    <span className={cn("flex items-center gap-1.5 text-[12px] font-medium", testResult.ok ? "text-[#15803d]" : "text-[#b91c1c]")}>
                      {testResult.ok ? <Check className="size-3.5" /> : <CircleAlert className="size-3.5" />}
                      {testResult.message}
                    </span>
                  ) : (
                    <span className="text-[12px] text-[#71717a]">DB · /v1/admin/* · Wazuh DB 동기화 확인</span>
                  )}
                  <button
                    type="button"
                    disabled={testing || !dbUrl.trim()}
                    onClick={runDbaDbTest}
                    className="h-8 rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] px-3 text-[12.5px] font-medium text-[#18181b] hover:bg-[#f4f4f5] disabled:opacity-40"
                  >
                    {testing ? <Loader2 className="size-3.5 animate-spin" /> : "연결 확인"}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </main>

      {/* Bottom navigation bar */}
      <footer className="flex h-16 shrink-0 items-center justify-between border-t border-[#e4e4e7] bg-white/80 px-7 backdrop-blur-xs">
        <div className="w-32">
          {stepIdx > 0 ? (
            <button
              type="button"
              onClick={goBack}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b]"
            >
              <ChevronLeft className="size-4" />
              이전
            </button>
          ) : onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b]"
            >
              <ChevronLeft className="size-4" />
              돌아가기
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {flow.map((s, i) => (
            <span
              key={s}
              className="size-2 rounded-full transition-colors"
              style={{ background: i === stepIdx ? "#18181b" : "#e4e4e7" }}
            />
          ))}
        </div>

        <div className="flex w-36 justify-end">
          {step === "emp_ready" ? (
            <button
              type="button"
              disabled={finishing}
              onClick={handleFinishEmployee}
              className="h-8 rounded-lg bg-[#18181b] px-4 text-[13px] font-semibold text-white shadow-xs hover:brightness-105 disabled:opacity-60"
            >
              {finishing ? "훅 설치 중..." : "내 세션 열기"}
            </button>
          ) : step === "dba_db" ? (
            <button
              type="button"
              disabled={!testResult?.ok}
              onClick={handleFinishDba}
              className="h-8 rounded-lg bg-[#18181b] px-4 text-[13px] font-semibold text-white shadow-xs hover:brightness-105 disabled:opacity-40"
            >
              보안 콘솔 열기
            </button>
          ) : (
            <button
              type="button"
              disabled={step === "emp_key" && (!serverUrl.trim() || !meInfo)}
              onClick={goNext}
              className="h-8 min-w-[84px] rounded-lg bg-[#18181b] px-4 text-[13px] font-semibold text-white shadow-xs hover:brightness-105 disabled:opacity-40"
            >
              다음
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

function SummaryLine({ icon: Icon, label, value, mono }: { icon: typeof Server; label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <span className="inline-flex items-center gap-2 text-[#71717a]">
        <Icon className="size-3.5" />
        {label}
      </span>
      <span className={cn("font-semibold text-[#18181b]", mono && "font-mono text-[12.5px]")}>{value}</span>
    </div>
  );
}

function RoleChoice({
  selected,
  onClick,
  icon,
  title,
}: {
  selected: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3.5 rounded-xl border px-3.5 py-3 text-left transition-colors",
        selected ? "border-[#18181b] bg-[#f4f4f5]/70" : "border-transparent bg-transparent hover:bg-[#f4f4f5]"
      )}
    >
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-xl",
          selected ? "bg-[#18181b] text-white" : "bg-[#f4f4f5] text-[#71717a]"
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <span className="text-[14px] font-semibold text-[#18181b]">{title}</span>
      </div>
      <span
        className={cn(
          "grid size-5 shrink-0 place-items-center rounded-full border",
          selected ? "border-[#18181b] bg-[#18181b] text-white" : "border-[#e4e4e7] bg-white"
        )}
      >
        {selected && <Check className="size-3" strokeWidth={3} />}
      </span>
    </button>
  );
}

function ReadyRow({ icon: Icon, title, detail }: { icon: typeof Server; title: string; detail: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#15803d]/15 text-[#15803d]">
        <Check className="size-4" strokeWidth={2.8} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#18181b]">
          <Icon className="size-3.5 text-[#71717a]" />
          {title}
        </div>
        <div className="truncate font-mono text-[11.5px] text-[#71717a]">{detail}</div>
      </div>
    </div>
  );
}

function PemFilePicker({
  value,
  loaded,
  error,
  onChange,
  onPickFile,
}: {
  value: string;
  loaded: boolean;
  error?: string | null;
  onChange: (v: string) => void;
  onPickFile: (file: File | null | undefined) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
    <div className="flex items-center gap-2">
      <InputField mono value={value} onChange={onChange} placeholder="ca.pem 파일 선택 또는 경로 입력 (선택)" />
      <label className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] px-3 text-[12px] font-medium text-[#18181b] hover:bg-[#f4f4f5]">
        <FolderOpen className="size-3.5" />
        {loaded ? "로드됨" : "파일 선택"}
        <input
          type="file"
          accept=".pem,.crt,.cer"
          className="hidden"
          onChange={(e) => onPickFile(e.target.files?.[0])}
        />
      </label>
    </div>
    {error && <span className="text-[11.5px] text-[#dc2626]">{error}</span>}
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="text-right text-[12.5px] font-medium text-[#71717a]">{children}</span>;
}

function InputField({
  value,
  onChange,
  placeholder,
  secure,
  mono,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secure?: boolean;
  mono?: boolean;
}) {
  return (
    <input
      type={secure ? "password" : "text"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-[#e4e4e7] bg-white px-2.5 text-[12.5px] text-[#18181b] outline-none focus:border-[#18181b] focus:ring-2 focus:ring-[#18181b]/15",
        mono && "font-mono text-[12px]"
      )}
    />
  );
}
