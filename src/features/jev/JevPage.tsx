import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  FileKey2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type { JevConfigView, TestJevResponse, UpdateJevPayload } from "@/api/types";
import { Chip, PageHeader, Panel, SourceMeta } from "@/components/kit";
import { cn } from "@/lib/utils";

type JevModeChoice = "custom" | "typesafe";

const MODEL_PRESETS: Record<JevModeChoice, { id: string; label: string; note: string }[]> = {
  custom: [
    { id: "winnow:e4b", label: "winnow:e4b", note: "권장 (실운영 GPU)" },
    { id: "d3:mini", label: "d3:mini", note: "경량 GPU" },
    { id: "laya:en", label: "laya:en", note: "연동 테스트용" },
  ],
  typesafe: [{ id: "jev-1.14.0", label: "jev-1.14.0", note: "TypeSafe 기본" }],
};

/**
 * Security Officer runtime Jev management (`/v1/admin/jev`, `/v1/admin/jev/test`):
 * - View active Jev mode/URL/model/timeout/key/CA flags (never exposes plaintext API keys).
 * - Probe connectivity against TypeSafe API or local/on-prem GPU Jev servers before applying.
 * - Hot-swap active Jev configuration without restarting `withhuman-server` (persisted to `jev.json`).
 * - Reset back to `/etc/withhuman/server.env` startup defaults.
 */
export default function JevPage({
  adapter,
  sourceLabel,
}: {
  adapter: BackendAdapter;
  sourceLabel: string;
}) {
  const [current, setCurrent] = useState<JevConfigView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<JevModeChoice>("custom");
  const [url, setUrl] = useState("http://127.0.0.1:11435");
  const [model, setModel] = useState("winnow:e4b");
  const [apiKey, setApiKey] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("5000");
  const [caCertPem, setCaCertPem] = useState("");
  const [clearCa, setClearCa] = useState(false);
  const [showCaInput, setShowCaInput] = useState(false);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [testResult, setTestResult] = useState<TestJevResponse | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const syncFormFromView = (view: JevConfigView) => {
    const isCustom = view.mode === "custom";
    setMode(isCustom ? "custom" : "typesafe");
    setUrl(isCustom && view.url ? view.url : "http://127.0.0.1:11435");
    setModel(view.model || (isCustom ? "winnow:e4b" : "jev-1.14.0"));
    setTimeoutMs(String(view.timeout_ms ?? 3000));
    setApiKey("");
    setCaCertPem("");
    setClearCa(false);
  };

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const view = await adapter.getJevConfig();
      setCurrent(view);
      syncFormFromView(view);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Jev 설정을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [adapter]);

  const buildPayload = (): UpdateJevPayload => {
    const parsedTimeout = Number.parseInt(timeoutMs.trim(), 10);
    const payload: UpdateJevPayload = {
      url: mode === "typesafe" ? null : url.trim(),
      model: model.trim() || null,
      timeout_ms: Number.isFinite(parsedTimeout) ? parsedTimeout : null,
    };
    if (apiKey.trim()) {
      payload.api_key = apiKey.trim();
    }
    if (clearCa) {
      payload.ca_cert_pem = "";
    } else if (caCertPem.trim()) {
      payload.ca_cert_pem = caCertPem.trim();
    }
    return payload;
  };

  const handleSelectMode = (next: JevModeChoice) => {
    setMode(next);
    setTestResult(null);
    setActionError(null);
    setActionSuccess(null);
    if (next === "typesafe") {
      if (model === "winnow:e4b" || model === "d3:mini" || model === "laya:en") {
        setModel("jev-1.14.0");
      }
    } else {
      if (model === "jev-1.14.0" || !model.trim()) {
        setModel("winnow:e4b");
      }
    }
  };

  const handleCaFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCaCertPem(text);
    setClearCa(false);
    setShowCaInput(true);
    e.target.value = "";
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await adapter.testJevConfig(buildPayload());
      setTestResult(res);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "연결 테스트에 실패했습니다.");
    } finally {
      setTesting(false);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const updated = await adapter.updateJevConfig(buildPayload());
      setCurrent(updated);
      syncFormFromView(updated);
      setActionSuccess(
        `즉시 적용 완료: ${updated.mode === "typesafe" ? "TypeSafe API" : updated.url} (${updated.model})`
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Jev 설정 적용에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    setActionError(null);
    setActionSuccess(null);
    setTestResult(null);
    try {
      const restored = await adapter.resetJevConfig();
      setCurrent(restored);
      syncFormFromView(restored);
      setActionSuccess("서버 초기 설정(server.env)으로 복구했습니다.");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "초기화에 실패했습니다.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-[980px] space-y-5">
        <PageHeader
          title="Jev 판정 엔진 관리"
          meta={<SourceMeta label={`Admin API · ${sourceLabel}`} demo={false} />}
        >
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-[12px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            새로고침
          </button>
        </PageHeader>

        {loadError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-deny/30 bg-deny-bg/60 px-4 py-3 text-[12.5px] text-deny">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div>
              <div className="font-semibold">현재 Jev 설정을 조회하지 못했습니다</div>
              <div className="mt-0.5 text-[12px] opacity-90">{loadError}</div>
            </div>
          </div>
        )}

        {/* Current active status */}
        <Panel
          title="현재 적용 중인 엔진"
          aside={
            current && (
              <div className="flex items-center gap-1.5">
                <Chip
                  className={cn(
                    current.mode === "custom"
                      ? "border-allow/30 bg-allow-bg text-allow"
                      : current.mode === "typesafe"
                        ? "border-info/30 bg-info-bg text-info"
                        : "border-border bg-muted text-muted-foreground"
                  )}
                >
                  {current.mode === "custom"
                    ? "로컬 · 사내 GPU Jev"
                    : current.mode === "typesafe"
                      ? "TypeSafe API"
                      : current.provider}
                </Chip>
                <Chip
                  className={cn(
                    current.source === "override"
                      ? "border-review/30 bg-review-bg text-review"
                      : "border-border bg-muted text-muted-foreground"
                  )}
                >
                  {current.source === "override" ? "앱에서 변경됨 (jev.json)" : "server.env 기본값"}
                </Chip>
              </div>
            )
          }
        >
          {loading && !current ? (
            <div className="flex items-center gap-2 py-4 text-[12.5px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              서버 Jev 상태 조회 중…
            </div>
          ) : current ? (
            <div className="grid grid-cols-2 gap-3 text-[12.5px] sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">엔드포인트 URL</div>
                <div className="mt-1 truncate font-mono text-[12px] font-medium text-foreground" title={current.url ?? "-"}>
                  {current.url ?? "-"}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">모델</div>
                <div className="mt-1 font-mono text-[12px] font-medium text-foreground">{current.model}</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">타임아웃</div>
                <div className="mt-1 font-mono text-[12px] font-medium text-foreground">
                  {current.timeout_ms ? `${current.timeout_ms} ms` : "-"}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">인증 · TLS CA</div>
                <div className="mt-1 flex items-center gap-1.5 text-[11.5px]">
                  <span className={cn("font-medium", current.api_key_set ? "text-allow" : "text-muted-foreground")}>
                    {current.api_key_set ? "키 등록됨" : "키 없음"}
                  </span>
                  <span className="text-border">·</span>
                  <span className={cn("font-medium", current.ca_cert_set ? "text-info" : "text-muted-foreground")}>
                    {current.ca_cert_set ? "사내 CA 적용" : "기본 루트"}
                  </span>
                </div>
              </div>
            </div>
          ) : null}
        </Panel>

        {/* Configuration form */}
        <Panel title="Jev 서버 등록 · 전환">
          <form onSubmit={handleApply} className="space-y-4">
            {/* Mode selector */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => handleSelectMode("custom")}
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors",
                  mode === "custom"
                    ? "border-primary bg-accent/60"
                    : "border-border bg-card hover:bg-muted/40"
                )}
              >
                <div
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-lg",
                    mode === "custom" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  )}
                >
                  <Cpu className="size-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-foreground">로컬 · 사내 GPU Jev</div>
                  <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                    같은 서버(<code>http://127.0.0.1:11435</code>) 또는 별도 사내 GPU 서버(<code>https://...</code>)
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleSelectMode("typesafe")}
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 text-left transition-colors",
                  mode === "typesafe"
                    ? "border-primary bg-accent/60"
                    : "border-border bg-card hover:bg-muted/40"
                )}
              >
                <div
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-lg",
                    mode === "typesafe" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  )}
                >
                  <Cloud className="size-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-foreground">TypeSafe API</div>
                  <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                    기본 클라우드 엔드포인트(<code>https://api.typesafe.ai</code>) + API 키
                  </div>
                </div>
              </button>
            </div>

            {/* URL */}
            {mode === "custom" && (
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-foreground">
                  Jev 서버 URL
                </label>
                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11435 또는 https://gpu-jev.corp.internal:8443"
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-[12.5px] text-foreground focus:border-primary focus:outline-none"
                  required
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  프로덕션 보안 정책상 외부 서버는 <code>https://</code>만 허용되며, <code>http://</code>는 중앙 서버 루프백(<code>127.0.0.1</code> / <code>localhost</code>)만 허용됩니다.
                </p>
              </div>
            )}

            {/* Model & Timeout */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-[12px] font-medium text-foreground">모델 이름</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={mode === "custom" ? "winnow:e4b" : "jev-1.14.0"}
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-[12.5px] text-foreground focus:border-primary focus:outline-none"
                />
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {MODEL_PRESETS[mode].map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setModel(preset.id)}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                        model === preset.id
                          ? "border-primary bg-accent font-medium text-foreground"
                          : "border-border bg-muted/40 text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <span className="font-mono">{preset.id}</span> · {preset.note}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-foreground">
                  타임아웃 (ms)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  step={500}
                  value={timeoutMs}
                  onChange={(e) => setTimeoutMs(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-[12.5px] text-foreground focus:border-primary focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">1 ~ 10000 ms</p>
              </div>
            </div>

            {/* API Key */}
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-foreground">
                API 키 {mode === "custom" ? "(선택 — 키 없는 로컬 서버면 비워 두세요)" : "(필수 — 기존 TypeSafe 키 유지 시 생략 가능)"}
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  mode === "typesafe" && current?.mode === "typesafe" && current.api_key_set
                    ? "비워 두면 기존 등록된 TypeSafe 키 유지"
                    : mode === "custom"
                      ? "필요할 때만 입력 (기본값: local)"
                      : "TypeSafe API 키 입력"
                }
                className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-[12.5px] text-foreground focus:border-primary focus:outline-none"
              />
            </div>

            {/* Optional Private CA PEM for internal GPU server */}
            {mode === "custom" && (
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCaInput((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[12px] font-medium text-foreground hover:text-primary"
                  >
                    <FileKey2 className="size-3.5" />
                    별도 사내 GPU 서버용 CA 인증서 (PEM, 선택)
                    {current?.ca_cert_set && !clearCa && (
                      <span className="rounded bg-info-bg px-1.5 py-0.5 text-[10.5px] text-info">적용 중</span>
                    )}
                  </button>
                  <div className="flex items-center gap-2">
                    <label className="cursor-pointer rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground">
                      PEM 파일 선택
                      <input type="file" accept=".pem,.crt,.cer" onChange={handleCaFileChange} className="hidden" />
                    </label>
                    {current?.ca_cert_set && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearCa((v) => !v);
                          if (!clearCa) setCaCertPem("");
                        }}
                        className={cn(
                          "rounded-md border px-2 py-1 text-[11px]",
                          clearCa
                            ? "border-deny/40 bg-deny-bg text-deny"
                            : "border-border bg-card text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {clearCa ? "CA 제거 예정" : "기존 CA 제거"}
                      </button>
                    )}
                  </div>
                </div>
                {showCaInput && (
                  <textarea
                    rows={4}
                    value={caCertPem}
                    onChange={(e) => {
                      setCaCertPem(e.target.value);
                      if (e.target.value.trim()) setClearCa(false);
                    }}
                    placeholder={"-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"}
                    className="mt-2.5 w-full rounded-lg border border-border bg-background p-2.5 font-mono text-[11.5px] text-foreground focus:border-primary focus:outline-none"
                  />
                )}
              </div>
            )}

            {/* Feedback banners */}
            {testResult && (
              <div
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px]",
                  testResult.ok
                    ? "border-allow/30 bg-allow-bg/60 text-allow"
                    : "border-deny/30 bg-deny-bg/60 text-deny"
                )}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold">
                    {testResult.ok
                      ? `연결 성공 · ${testResult.latency_ms}ms (${testResult.model})`
                      : `연결 실패 · ${testResult.latency_ms}ms`}
                  </div>
                  <div className="mt-0.5 font-mono text-[11.5px] opacity-90">
                    {testResult.ok ? testResult.url : testResult.error || "응답을 확인하지 못했습니다."}
                  </div>
                </div>
              </div>
            )}

            {actionError && (
              <div className="flex items-start gap-2 rounded-xl border border-deny/30 bg-deny-bg/60 px-3.5 py-2.5 text-[12.5px] text-deny">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {actionSuccess && (
              <div className="flex items-start gap-2 rounded-xl border border-allow/30 bg-allow-bg/60 px-3.5 py-2.5 text-[12.5px] text-allow">
                <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                <span>{actionSuccess}</span>
              </div>
            )}

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing || saving || resetting}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-[12.5px] font-medium text-foreground hover:bg-accent disabled:opacity-50"
              >
                {testing ? <Loader2 className="size-3.5 animate-spin" /> : <Zap className="size-3.5 text-primary" />}
                연결 테스트
              </button>

              <button
                type="submit"
                disabled={saving || testing || resetting}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
                즉시 적용 (무중단)
              </button>

              <button
                type="button"
                onClick={handleReset}
                disabled={resetting || saving || testing || current?.source !== "override"}
                className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
              >
                {resetting ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                server.env 기본값 복구
              </button>
            </div>
          </form>
        </Panel>
      </div>
    </div>
  );
}
