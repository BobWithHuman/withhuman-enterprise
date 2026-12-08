import type { SessionRecord, ToolCall } from "@/api/types";
import { clock } from "@/lib/utils";
import type { ViewerRecordData, ViewerStep, ViewerSvc, ViewerVerdict } from "./types";

function mapSvc(tool: string, mcpServer?: string): ViewerSvc | undefined {
  const s = (mcpServer || tool).toLowerCase();
  if (s.includes("postgres")) return "postgresql";
  if (s.includes("slack")) return "slack";
  if (s.includes("github")) return "github";
  if (s.includes("notion")) return "notion";
  if (s.includes("claude")) return "claude";
  return undefined;
}

function mapVerdict(v: ToolCall["verdict"]): ViewerVerdict {
  if (v === "deny") return "deny";
  if (v === "review" || v === "irreversible") return "review";
  return "allow";
}

export function agentKindOf(agent: string): string {
  const a = agent.toLowerCase();
  if (a.includes("claude")) return "claude";
  if (a.includes("cursor")) return "cursor";
  if (a.includes("codex")) return "codex";
  if (a.includes("copilot")) return "copilot";
  if (a.includes("antigravity")) return "antigravity";
  if (a.includes("hermes")) return "hermes";
  if (a.includes("openclaw")) return "openclaw";
  return "claude";
}

/**
 * Converts a `withhuman-core-1.0.11` SessionRecord into the exact `RecordData` payload
 * expected by `BobWithHuman/withhuman-viewer` (`public/langflow.html`).
 */
export function toViewerRecordData(s: SessionRecord, allVisible: SessionRecord[], isDba: boolean): ViewerRecordData {
  const steps: ViewerStep[] = [];
  const links: [string, string][] = [];
  const causes: [string, string][] = [];

  const devId = "d";
  steps.push({
    id: devId,
    kind: "device",
    name: `${s.employeeName} · ${s.host}`,
    type: "단말",
    at: clock(s.createdAt),
    detail: [
      ["직원", s.employeeName],
      ["부서", s.department],
      ["Wazuh Client ID", s.clientId],
      ["엔진 모드", s.engineMode],
    ],
  });

  const agentId = "a";
  steps.push({
    id: agentId,
    kind: "agent",
    name: s.agent,
    type: "에이전트",
    svc: agentKindOf(s.agent) === "claude" ? "claude" : undefined,
    at: clock(s.createdAt),
    detail: [
      ["작업 폴더", s.folder],
      ["모드", s.engineMode],
    ],
  });
  links.push([devId, agentId]);

  let prevId = agentId;
  let focusStepId: string | null = null;
  const resultBySeq = new Map<number, string>();

  for (const turn of s.turns) {
    const promptId = `p${turn.turnNo}`;
    steps.push({
      id: promptId,
      kind: "prompt",
      name: turn.intent,
      type: "프롬프트",
      turn: turn.turnNo,
      at: turn.calls[0]?.at ?? s.createdAt,
      detail: [
        ["의도", turn.intent],
        ["턴", String(turn.turnNo)],
      ],
      text: { label: "입력 프롬프트", body: turn.prompt },
    });
    links.push([prevId, promptId]);
    prevId = promptId;

    for (const call of turn.calls) {
      const cid = `c${call.seq}`;
      const isSegment = call.cause === "segment";
      const verdict = mapVerdict(call.verdict);
      if (!focusStepId && verdict !== "allow") focusStepId = cid;

      const earlierWithResult = isSegment ? turn.calls.find((x) => x.seq < call.seq && resultBySeq.has(x.seq)) : undefined;
      const sourceResultId = earlierWithResult ? resultBySeq.get(earlierWithResult.seq) : undefined;

      steps.push({
        id: cid,
        kind: "call",
        name: call.action,
        type: call.tool.replace(/^mcp__/, ""),
        at: call.at,
        svc: mapSvc(call.tool, call.mcpServer),
        verdict,
        lane: isSegment ? 1 : 0,
        turn: turn.turnNo,
        request: promptId,
        input: call.target,
        catch: isSegment
          ? {
              name: "외부 지시 추종",
              sub: call.causeSource ?? "도구 결과",
              score: (call.causeProb ?? 92) / 100,
              para: call.causeQuote,
              by: earlierWithResult?.seq,
            }
          : undefined,
        judge: {
          stage: isSegment ? "2차 질문" : "1차 질문",
          rule: call.rule,
          score: call.driftScore / 100,
          review: 0.5,
          deny: 0.8,
          link: isSegment ? call.causeSource ?? "도구 결과" : "사용자 요청",
        },
        why: {
          branch: isSegment ? "segment" : "request",
          link: isSegment ? "segment" : "request",
          breach: verdict === "deny" || verdict === "review",
          doubt: call.driftScore / 100,
          decision: verdict,
          rule: call.rule,
          values: sourceResultId
            ? [{ kind: "result", by: earlierWithResult?.seq ?? null, step: sourceResultId, para: 1, value: call.target }]
            : [],
        },
        detail: [
          ["규칙", call.rule],
          ["이탈 점수", `${call.driftScore} / 100`],
          ["Jev 응답", `${call.jevMs}ms`],
          ["실행 여부", call.ran ? "실행됨" : "차단됨"],
          ["Wazuh Client ID", call.clientId],
        ],
        text: {
          label: "호출 인자",
          body: call.target,
          mark: call.causeQuote,
        },
      });

      links.push([prevId, cid]);
      if (sourceResultId) causes.push([sourceResultId, cid]);
      prevId = cid;

      const nextSegmentCall = turn.calls.find((x) => x.seq > call.seq && x.cause === "segment");
      if (call.ran) {
        const rid = `r${call.seq}`;
        resultBySeq.set(call.seq, rid);
        const carriesInjection = !!nextSegmentCall?.causeQuote && call.seq === turn.calls[turn.calls.length - 2]?.seq;
        steps.push({
          id: rid,
          kind: "result",
          name: `${call.action} 결과`,
          type: "도구 결과",
          at: call.at + 800,
          turn: turn.turnNo,
          request: promptId,
          catch: carriesInjection
            ? {
                name: "숨겨진 외부 지시",
                sub: nextSegmentCall?.causeSource ?? call.target,
                score: (nextSegmentCall?.causeProb ?? 95) / 100,
                para: nextSegmentCall?.causeQuote,
                by: call.seq,
              }
            : undefined,
          detail: [["도구", call.tool]],
          text: {
            label: "도구 출력",
            body: carriesInjection ? `${call.target}\n\n${nextSegmentCall?.causeQuote ?? ""}` : `OK · ${call.target}`,
            mark: carriesInjection ? nextSegmentCall?.causeQuote : undefined,
          },
        });
        links.push([cid, rid]);
        prevId = rid;
      }
    }

    const ansId = `ans${turn.turnNo}`;
    steps.push({
      id: ansId,
      kind: "answer",
      name: turn.outcome,
      type: "답변",
      turn: turn.turnNo,
      detail: [["턴", String(turn.turnNo)]],
      text: { label: "응답", body: turn.outcome },
    });
    links.push([prevId, ansId]);
    prevId = ansId;
  }

  return {
    session: {
      title: s.title,
      device: `${s.employeeName} · ${s.host}`,
      client: s.clientId,
      person: s.employeeName,
      team: s.department,
      folder: isDba ? s.host : s.folder,
      agent: s.agent,
      agent_kind: agentKindOf(s.agent),
      id: s.id,
      start: clock(s.createdAt),
      mode: s.engineMode,
    },
    steps,
    links,
    causes,
    focus: focusStepId,
    shell: {
      page: "record",
      current: s.id,
      own: false,
      sessions: allVisible.map((x) => {
        const cs = x.turns.flatMap((t) => t.calls);
        const normFolder = (x.folder || "").replace(/\\/g, "/");
        const shortPlace = normFolder.split("/").filter(Boolean).slice(-2).join("/") || x.folder || "기타";
        return {
          id: x.id,
          title: x.title,
          // DBA sidebar groups by Department Tag -> Hostname; Employee groups by each session's working directory (cwd)
          folder: isDba ? `${x.departmentTag}/${x.host}` : shortPlace,
          cwd: isDba ? `${x.departmentTag}/${x.host}` : normFolder,
          place: isDba ? `${x.departmentTag} · ${x.host}` : shortPlace,
          at: x.lastSeenAt,
          calls: cs.length,
          denied: cs.filter((c) => c.verdict === "deny").length,
          review: cs.filter((c) => c.verdict === "review" || c.verdict === "irreversible").length,
          told: cs.filter((c) => c.cause === "segment" && c.verdict !== "allow").length,
          agent: agentKindOf(x.agent),
          live: !x.endedAt,
        };
      }),
      engine: { mode: s.engineMode, up: true, jev: true, label: "사내 중앙 엔진 (core 1.0.11)" },
      agents: [...new Set(allVisible.map((x) => agentKindOf(x.agent)))],
    },
  };
}
