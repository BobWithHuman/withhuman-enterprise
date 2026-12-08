import { Bookmark, CircleAlert, Fingerprint, FolderOpen, RefreshCw, Tag } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BackendAdapter } from "@/api/client";
import { ApiError, type DepartmentTag, type EngineMode, type SessionRecord } from "@/api/types";
import { cn } from "@/lib/utils";
import { attachViewerBridge, renderToViewerFrame } from "./bridge";
import { toViewerRecordData } from "./convert";

const TAGS: DepartmentTag[] = ["개발", "보안", "운영"];
const TAG_STYLE: Record<DepartmentTag, string> = {
  개발: "border-border bg-secondary text-foreground",
  보안: "border-allow/30 bg-allow/10 text-allow",
  운영: "border-send/30 bg-send/10 text-send",
};

function normalizeFolder(p: string): string {
  const trimmed = p.trim().replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

export default function RecordPage({
  adapter,
  employeeMode = false,
  forcedClientId,
  forcedEmployeeName,
  forcedDepartmentTag,
  configuredFolders,
  initialSessionId,
  bookmarkedIds = [],
  onToggleBookmark,
  onOpenDevice,
  onOpenSettings,
  onModeChanged,
  onReauth,
}: {
  adapter: BackendAdapter;
  employeeMode?: boolean;
  forcedClientId?: string;
  forcedEmployeeName?: string;
  forcedDepartmentTag?: DepartmentTag;
  configuredFolders?: string[];
  initialSessionId?: string | null;
  bookmarkedIds?: string[];
  onToggleBookmark?: (sessionId: string) => void;
  onOpenDevice?: (clientId: string) => void;
  onOpenSettings?: () => void;
  onModeChanged?: (mode: EngineMode) => void;
  onReauth?: () => void;
}) {
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [apiError, setApiError] = useState<{ status: number; message: string } | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId ?? null);
  const [tagFilter, setTagFilter] = useState<DepartmentTag | "all">("all");
  const [employeeFilter, setEmployeeFilter] = useState<string>("all");
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [frameReady, setFrameReady] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const lastSigRef = useRef<string>("");
  const pollingRef = useRef<boolean>(false);

  const isDba = !employeeMode && !forcedClientId;

  const reloadSessions = useCallback(async (force = false) => {
    if (pollingRef.current && !force) return null;
    pollingRef.current = true;
    try {
      const list = await adapter.getSessions(forcedClientId ? { clientId: forcedClientId } : undefined);
      setApiError(null);
      const sig = list
        .map((s) => `${s.id}:${s.lastSeenAt}:${s.turns.reduce((n, t) => n + t.calls.length, 0)}:${s.title}`)
        .join("|");
      if (force || sig !== lastSigRef.current) {
        lastSigRef.current = sig;
        setSessions(list);
      }
      return list;
    } catch (e) {
      if (e instanceof ApiError) {
        setApiError({ status: e.status, message: e.message });
      } else {
        setApiError({ status: 503, message: "서버에서 세션을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요." });
      }
      return [];
    } finally {
      pollingRef.current = false;
    }
  }, [adapter, forcedClientId]);

  useEffect(() => {
    lastSigRef.current = "";
    reloadSessions(true).then((list) => {
      if (!list) return;
      const target = (initialSessionId && list.find((s) => s.id === initialSessionId)) || list[0];
      if (target) setSelectedSessionId(target.id);
    });
  }, [reloadSessions, initialSessionId]);

  // Auto-poll every 3 seconds so new sessions and tool calls appear live without flickering
  useEffect(() => {
    const timer = setInterval(() => {
      void reloadSessions(false);
    }, 3000);
    return () => clearInterval(timer);
  }, [reloadSessions]);

  // Folder list for employee view (configured folders + session folders)
  const employeeFolders = useMemo(() => {
    if (isDba) return [];
    const set = new Set<string>();
    for (const f of configuredFolders ?? []) {
      const norm = normalizeFolder(f);
      if (norm) set.add(norm);
    }
    for (const s of sessions) {
      if (s.folder) set.add(normalizeFolder(s.folder));
    }
    return [...set];
  }, [isDba, configuredFolders, sessions]);

  const employeesInTag = useMemo(() => {
    const map = new Map<string, { id: string; name: string; dept: string; tag: DepartmentTag }>();
    for (const s of sessions) {
      if (tagFilter !== "all" && s.departmentTag !== tagFilter) continue;
      map.set(s.clientId, { id: s.clientId, name: s.employeeName, dept: s.department, tag: s.departmentTag });
    }
    return [...map.values()];
  }, [sessions, tagFilter]);

  const filtered = useMemo(() => {
    return sessions.filter((s) => {
      if (!forcedClientId && tagFilter !== "all" && s.departmentTag !== tagFilter) return false;
      if (!forcedClientId && employeeFilter !== "all" && s.clientId !== employeeFilter) return false;
      if (forcedClientId && folderFilter !== "all" && normalizeFolder(s.folder) !== folderFilter) return false;
      return true;
    });
  }, [sessions, forcedClientId, tagFilter, employeeFilter, folderFilter]);

  const currentSession = filtered.find((s) => s.id === selectedSessionId) ?? filtered[0] ?? null;
  const isCurrentBookmarked = currentSession ? bookmarkedIds.includes(currentSession.id) : false;

  const pushToViewer = useCallback(
    (sess: SessionRecord | null, visibleList: SessionRecord[] = filtered) => {
      if (!sess) return;
      renderToViewerFrame(iframeRef.current, toViewerRecordData(sess, visibleList, isDba));
    },
    [filtered, isDba]
  );

  useEffect(() => {
    return attachViewerBridge({
      onOpenSession: (id) => {
        const found = sessions.find((s) => s.id === id);
        if (found) {
          setSelectedSessionId(found.id);
          pushToViewer(found);
        }
      },
      onDeleteSession: async (id) => {
        if (!isDba) return;
        await adapter.deleteSession(id);
        const nextList = (await reloadSessions(true)) ?? [];
        const next = nextList[0] ?? null;
        setSelectedSessionId(next?.id ?? null);
        if (next) pushToViewer(next, nextList);
      },
      onChangeMode: async (mode) => {
        await adapter.setEngineMode(mode);
        onModeChanged?.(mode);
        const nextList = (await reloadSessions(true)) ?? [];
        const target = nextList.find((s) => s.id === selectedSessionId) ?? nextList[0] ?? null;
        if (target) pushToViewer(target, nextList);
      },
      onOpenSettings: () => onOpenSettings?.(),
      onOpenDevice,
    });
  }, [adapter, isDba, sessions, selectedSessionId, reloadSessions, pushToViewer, onOpenDevice, onOpenSettings, onModeChanged]);

  useEffect(() => {
    if (frameReady && currentSession) {
      pushToViewer(currentSession);
    }
  }, [frameReady, currentSession, pushToViewer]);

  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* Top bar: Folder tabs for Employee, Department Tag + Employee filter + Bookmark for DBA */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b bg-card px-4 text-[12px] whitespace-nowrap">
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
          {employeeMode || forcedClientId ? (
            <>
              {forcedEmployeeName && (
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 font-mono text-[11.5px] font-medium text-foreground">
                  <Fingerprint className="size-3 text-muted-foreground" />
                  {forcedEmployeeName}
                </span>
              )}
              {forcedDepartmentTag && (
                <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium", TAG_STYLE[forcedDepartmentTag])}>
                  <Tag className="size-3" />
                  {forcedDepartmentTag}
                </span>
              )}
              <span className="mx-1 h-4 w-px shrink-0 bg-border" />
              <div className="inline-flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setFolderFilter("all")}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-medium transition-colors",
                    folderFilter === "all"
                      ? "border-border bg-secondary font-semibold text-foreground"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  )}
                >
                  전체 폴더
                  <span className="tnum opacity-75">{sessions.length}</span>
                </button>
                {employeeFolders.map((folder) => {
                  const cnt = sessions.filter((s) => normalizeFolder(s.folder) === folder).length;
                  const active = folderFilter === folder;
                  return (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => setFolderFilter(folder)}
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11.5px] font-medium transition-colors",
                        active
                          ? "border-border bg-secondary font-semibold text-foreground"
                          : "border-transparent bg-transparent text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                      )}
                    >
                      <FolderOpen className="size-3" />
                      {folder}
                      <span className="tnum opacity-75">{cnt}</span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setTagFilter("all");
                    setEmployeeFilter("all");
                  }}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors",
                    tagFilter === "all"
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-transparent bg-secondary text-muted-foreground hover:text-foreground"
                  )}
                >
                  전체
                  <span className="tnum opacity-75">{sessions.length}</span>
                </button>
                {TAGS.map((tag) => {
                  const cnt = sessions.filter((s) => s.departmentTag === tag).length;
                  const active = tagFilter === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        setTagFilter(tag);
                        setEmployeeFilter("all");
                      }}
                      className={cn(
                        "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors",
                        active ? TAG_STYLE[tag] : "border-transparent bg-secondary text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Tag className="size-3" />
                      {tag}
                      <span className="tnum opacity-75">{cnt}</span>
                    </button>
                  );
                })}
              </div>

              <select
                value={employeeFilter}
                onChange={(e) => setEmployeeFilter(e.target.value)}
                className="h-7 rounded-md border bg-background px-2 text-[12px] outline-none"
              >
                <option value="all">
                  {tagFilter === "all" ? "전체 직원" : `${tagFilter} 부서 전체`} ({employeesInTag.length}명)
                </option>
                {employeesInTag.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} · {e.dept} ({e.id})
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        {/* Right actions: DBA Bookmark button only (부서별 묶음 / 차단·확인만 removed) */}
        {isDba && currentSession && onToggleBookmark && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleBookmark(currentSession.id)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-semibold transition-colors",
                isCurrentBookmarked
                  ? "border-review/50 bg-review/15 text-review"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              )}
            >
              <Bookmark className={cn("size-3.5", isCurrentBookmarked && "fill-current")} />
              {isCurrentBookmarked ? "찜됨" : "찜하기"}
              {bookmarkedIds.length > 0 && <span className="tnum opacity-75">{bookmarkedIds.length}</span>}
            </button>
          </div>
        )}
      </div>

      {apiError && (
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-[12px] font-medium",
            apiError.status === 403 ? "bg-deny/15 text-deny" : "bg-review/15 text-review"
          )}
        >
          <span className="inline-flex items-center gap-2">
            <CircleAlert className="size-4 shrink-0" />
            [{apiError.status}] {apiError.message}
          </span>
          <div className="flex items-center gap-2">
            {apiError.status === 401 && onReauth && (
              <button type="button" onClick={onReauth} className="rounded-md bg-card px-2.5 py-1 text-[11.5px] font-semibold text-foreground shadow-2xs">
                키 다시 입력
              </button>
            )}
            {apiError.status === 503 && (
              <button type="button" onClick={() => reloadSessions(true)} className="inline-flex items-center gap-1 rounded-md bg-card px-2.5 py-1 text-[11.5px] font-semibold text-foreground shadow-2xs">
                <RefreshCw className="size-3" />
                다시 시도
              </button>
            )}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-hidden bg-background">
        <iframe
          ref={iframeRef}
          src="/langflow.html"
          title="WithHuman Viewer v1.0.11"
          onLoad={() => {
            setFrameReady(true);
            pushToViewer(currentSession);
          }}
          className="h-full w-full border-0"
        />
      </div>
    </div>
  );
}
