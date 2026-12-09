import { Check, CircleAlert, ShieldCheck, Eye, FileText, OctagonX, AlertTriangle, CheckCircle2, Ban } from "lucide-react";
import type { ReactNode } from "react";
import type { DeviceState, EngineMode, Verdict, WazuhStatus } from "@/api/types";
import { cn, ago } from "@/lib/utils";

export const VERDICT_META: Record<Verdict, { label: string; color: string; cls: string }> = {
  deny: { label: "차단", color: "var(--deny)", cls: "bg-deny/15 text-deny" },
  review: { label: "확인", color: "var(--review)", cls: "bg-review/15 text-review" },
  irreversible: { label: "되돌리기 어려움", color: "var(--catch)", cls: "bg-catch/15 text-catch" },
  allow: { label: "허용", color: "var(--allow)", cls: "bg-allow/15 text-allow" },
};

export const ENGINE_META: Record<EngineMode, { label: string; color: string; icon: typeof ShieldCheck }> = {
  enforce: { label: "enforce", color: "var(--allow)", icon: ShieldCheck },
  shadow: { label: "shadow", color: "var(--review)", icon: Eye },
  record: { label: "record", color: "var(--info)", icon: FileText },
};

export const STATE_META: Record<DeviceState, { label: string; cls: string }> = {
  running: { label: "활동 중", cls: "bg-allow/15 text-allow" },
  idle: { label: "쉬는 중", cls: "bg-secondary text-foreground/80" },
  installed: { label: "설치만 됨", cls: "bg-catch/15 text-catch" },
  unregistered: { label: "미등록", cls: "bg-secondary text-muted-foreground" },
};

export const WAZUH_STATUS_META: Record<WazuhStatus, { label: string; color: string }> = {
  active: { label: "Wazuh 활성", color: "var(--allow)" },
  disconnected: { label: "Wazuh 끊김", color: "var(--deny)" },
  never_connected: { label: "미연결", color: "var(--info)" },
  pending: { label: "대기", color: "var(--review)" },
};

export function PageHeader({
  title,
  meta,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b px-6">
      <div className="flex min-w-0 items-center gap-3">
        <h1 className="shrink-0 text-[16px] font-semibold tracking-[-0.01em]">{title}</h1>
        {meta && <div className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">{meta}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </header>
  );
}

export function Panel({
  title,
  count,
  aside,
  pad = true,
  className,
  children,
}: {
  title: ReactNode;
  count?: number;
  aside?: ReactNode;
  pad?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("flex flex-col rounded-xl border bg-card", className)}>
      <div className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
        <div className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
          {title}
          {count !== undefined && (
            <span className="tnum rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
              {count}
            </span>
          )}
        </div>
        {aside && <div className="flex shrink-0 items-center gap-2 text-[12px]">{aside}</div>}
      </div>
      <div className={cn("min-h-0 flex-1", pad && "p-4")}>{children}</div>
    </section>
  );
}

export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground",
        className
      )}
    >
      {children}
    </span>
  );
}

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const m = VERDICT_META[verdict];
  const Icon =
    verdict === "deny"
      ? Ban
      : verdict === "review"
        ? AlertTriangle
        : verdict === "irreversible"
          ? OctagonX
          : CheckCircle2;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold", m.cls)}>
      <Icon className="size-3" strokeWidth={2.2} />
      {m.label}
    </span>
  );
}

export function EngineBadge({ mode }: { mode: EngineMode | null }) {
  if (!mode) return <span className="text-muted-foreground">–</span>;
  const m = ENGINE_META[mode];
  const Icon = m.icon;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] font-medium">
      <Icon className="size-3" style={{ color: m.color }} strokeWidth={2.2} />
      <span>{m.label}</span>
    </span>
  );
}

export function StateBadge({ state }: { state: DeviceState }) {
  const m = STATE_META[state];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", m.cls)}>
      <i className="size-1.5 rounded-full bg-current" />
      {m.label}
    </span>
  );
}

export function SourceMeta({ label, demo, at, error }: { label: string; demo?: boolean; at?: number | null; error?: string | null }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
      <span className={cn("size-1.5 shrink-0 rounded-full", error ? "bg-deny" : demo ? "bg-review" : "bg-allow")} />
      <span className="font-mono text-[11.5px]">{label}</span>
      {demo && <Chip className="bg-review/15 text-review">DEMO</Chip>}
      {error ? (
        <span className="truncate text-deny" title={error}>· {error}</span>
      ) : (
        at && <span className="tnum opacity-75">· {ago(at)}</span>
      )}
    </span>
  );
}

export function Legend({ items }: { items: { label: string; color: string; value?: number }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <i className="size-2 rounded-full" style={{ background: it.color }} />
          <span>{it.label}</span>
          {it.value !== undefined && <b className="tnum font-medium text-foreground">{it.value}</b>}
        </span>
      ))}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sub,
  tone,
  active,
  onClick,
  icon: Icon,
}: {
  label: string;
  value: number | string;
  sub?: string;
  tone?: string;
  active?: boolean;
  onClick?: () => void;
  icon: typeof Check;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border bg-card px-4 py-3.5 text-left transition-colors hover:bg-accent/60",
        active && "border-primary/60 ring-1 ring-primary/40"
      )}
    >
      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
        <span>{label}</span>
        <Icon className="size-3.5" style={tone ? { color: tone } : undefined} />
      </div>
      <div className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em]" style={tone ? { color: tone } : undefined}>
        {typeof value === "number" ? value.toLocaleString("ko-KR") : value}
      </div>
      {sub && <div className="tnum truncate text-[11.5px] text-muted-foreground">{sub}</div>}
    </button>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  width = 500,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  width?: number;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex h-full flex-col border-l bg-popover shadow-2xl"
        style={{ width: `min(100vw, ${width}px)` }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{title}</div>
            {subtitle && <div className="mt-0.5 truncate font-mono text-[11.5px] text-muted-foreground">{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            ✕
          </button>
        </div>
        <div className="scroll min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function StatusPill({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium",
        ok ? "bg-allow/15 text-allow" : "bg-deny/15 text-deny"
      )}
    >
      {ok ? <Check className="size-3.5" strokeWidth={2.5} /> : <CircleAlert className="size-3.5" />}
      {text}
    </span>
  );
}
