import { Ban, Check, Copy, KeyRound, Loader2, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import type { UserKeyRecord } from "@/api/types";
import { Chip, PageHeader, Panel, SourceMeta } from "@/components/kit";
import { ago, cn } from "@/lib/utils";

/**
 * DBA User Key Management (`2026-12-08-viewer-handoff.md` section 2):
 * - Issue key: POST /v1/admin/users/{email}/keys -> returns `whk_...`
 * - List keys: GET  /v1/admin/keys
 * - Revoke key: POST /v1/admin/keys/{key_id}/revoke
 */
export default function KeysPage({
  adapter,
  sourceLabel,
  demo,
}: {
  adapter: BackendAdapter;
  sourceLabel: string;
  demo: boolean;
}) {
  const [keys, setKeys] = useState<UserKeyRecord[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [dept, setDept] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issuedKey, setIssuedKey] = useState<{ email: string; key: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  const load = async () => {
    try {
      setKeyError(null);
      const list = await adapter.getUserKeys();
      setKeys(list);
    } catch (e) {
      setKeyError(e instanceof Error ? e.message : "키 목록 조회 실패");
    }
  };

  useEffect(() => {
    load();
  }, [adapter]);

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setIssuing(true);
    setKeyError(null);
    try {
      const { key } = await adapter.issueUserKey(email.trim(), name.trim(), dept.trim());
      setIssuedKey({ email: email.trim(), key });
      setEmail("");
      setName("");
      setDept("");
      setCopied(false);
      await load();
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "키 발급 실패");
    } finally {
      setIssuing(false);
    }
  };

  const handleCopy = () => {
    if (!issuedKey) return;
    navigator.clipboard?.writeText(issuedKey.key);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRevoke = async (keyId: string) => {
    setBusyId(keyId);
    setKeyError(null);
    try {
      await adapter.revokeKey(keyId);
      await load();
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "키 해지 실패");
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = keys.filter((k) => k.status === "active").length;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <PageHeader
        title="키 관리"
        meta={
          <>
            <SourceMeta label={sourceLabel} demo={demo} at={Date.now()} />
            <Chip className="bg-allow/15 text-allow">활성 {activeCount}</Chip>
            <Chip>전체 {keys.length}</Chip>
          </>
        }
      />

      <div className="scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        {keyError && (
          <div className="rounded-lg border border-deny/30 bg-deny/10 px-3.5 py-2.5 text-[12.5px] font-medium text-deny">
            {keyError}
          </div>
        )}
        {/* Issue new employee key */}
        <Panel title="사용자 키 발급 (POST /v1/admin/users/{email}/keys)">
          <form onSubmit={handleIssue} className="flex flex-wrap items-center gap-2.5">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="직원 이메일 (예: minsu.kim@corp.internal)"
              className="h-8 min-w-[240px] flex-1 rounded-lg border bg-background px-2.5 text-[12.5px] outline-none focus:border-primary"
            />
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="이름 (선택)"
              className="h-8 w-32 rounded-lg border bg-background px-2.5 text-[12.5px] outline-none focus:border-primary"
            />
            <input
              value={dept}
              onChange={(e) => setDept(e.target.value)}
              placeholder="부서 (선택)"
              className="h-8 w-36 rounded-lg border bg-background px-2.5 text-[12.5px] outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={issuing || !email.trim()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[12.5px] font-semibold text-primary-foreground hover:brightness-105 disabled:opacity-40"
            >
              {issuing ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              키 발급
            </button>
          </form>

          {issuedKey && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-allow/40 bg-allow/10 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-allow">{issuedKey.email} · 1회 표시 키</div>
                <code className="font-mono text-[13px] font-bold break-all text-foreground">{issuedKey.key}</code>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-card px-3 text-[12px] font-medium shadow-xs hover:bg-accent"
              >
                {copied ? <Check className="size-3.5 text-allow" /> : <Copy className="size-3.5" />}
                {copied ? "복사됨" : "복사"}
              </button>
            </div>
          )}
        </Panel>

        {/* Key list */}
        <Panel title="발급된 키 목록" count={keys.length} pad={false} className="min-h-[280px] flex-1">
          <div className="scroll h-full overflow-auto">
            <table className="w-full border-collapse text-left text-[12.5px]">
              <thead className="sticky top-0 border-b bg-card text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="py-2.5 pl-4 pr-3 font-medium">상태</th>
                  <th className="px-3 py-2.5 font-medium">직원 · 이메일</th>
                  <th className="px-3 py-2.5 font-medium">키</th>
                  <th className="px-3 py-2.5 font-medium">연결 단말</th>
                  <th className="px-3 py-2.5 font-medium">발급</th>
                  <th className="px-3 py-2.5 font-medium">마지막 사용</th>
                  <th className="w-24 pr-4" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {keys.map((k) => (
                  <tr key={k.keyId} className="hover:bg-accent/50">
                    <td className="py-2.5 pl-4 pr-3">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          k.status === "active" ? "bg-allow/15 text-allow" : "bg-deny/15 text-deny"
                        )}
                      >
                        <i className="size-1.5 rounded-full bg-current" />
                        {k.status === "active" ? "활성" : "해지됨"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-semibold">{k.employeeName}</span>
                      <span className="ml-1.5 text-[11.5px] text-muted-foreground">{k.department}</span>
                      <div className="font-mono text-[11px] text-muted-foreground">{k.email}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[12px]">
                        <KeyRound className="size-3.5 text-muted-foreground" />
                        {k.prefix}
                      </span>
                    </td>
                    <td className="tnum px-3 py-2.5 font-mono">{k.clientsCount}</td>
                    <td className="tnum px-3 py-2.5 text-muted-foreground">{ago(k.createdAt)}</td>
                    <td className="tnum px-3 py-2.5 text-muted-foreground">{ago(k.lastUsedAt)}</td>
                    <td className="pr-4 text-right">
                      {k.status === "active" && (
                        <button
                          type="button"
                          disabled={busyId === k.keyId}
                          onClick={() => handleRevoke(k.keyId)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-deny/40 bg-deny/10 px-2.5 text-[11.5px] font-semibold text-deny hover:bg-deny/20 disabled:opacity-40"
                        >
                          <Ban className="size-3" />
                          해지
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}
