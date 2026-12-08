import { Bot } from "lucide-react";
import { cn } from "@/lib/utils";

const ICON_MAP: Record<string, { src: string; label: string; invertOnDark?: boolean }> = {
  claude: { src: "/icons/claude.svg", label: "Claude Code" },
  cursor: { src: "/icons/cursor.svg", label: "Cursor" },
  codex: { src: "/icons/codex.svg", label: "Codex", invertOnDark: true },
  copilot: { src: "/icons/copilot.svg", label: "GitHub Copilot", invertOnDark: true },
  antigravity: { src: "/icons/antigravity.svg", label: "Antigravity" },
  hermes: { src: "/icons/hermes.svg", label: "Hermes" },
  openclaw: { src: "/icons/openclaw.svg", label: "OpenClaw" },
};

/**
 * Renders the exact official agent brand SVGs from `BobWithHuman/withhuman-viewer`.
 */
export function AgentLogo({ kind, size = 20, className }: { kind: string; size?: number; className?: string }) {
  const k = kind.toLowerCase();
  const key = Object.keys(ICON_MAP).find((name) => k.includes(name));
  const entry = key ? ICON_MAP[key] : null;

  if (!entry) {
    return <Bot style={{ width: size, height: size }} className={cn("shrink-0 text-muted-foreground", className)} />;
  }

  return (
    <img
      src={entry.src}
      alt={entry.label}
      style={{ width: size, height: size }}
      className={cn("shrink-0 rounded-[4px] object-contain", entry.invertOnDark && "dark:invert", className)}
    />
  );
}
