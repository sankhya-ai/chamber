import { agentTone, fill, ink, isAgent, kindOf, toneOf } from "@/lib/look";
import { cn } from "@/lib/utils";

/** Two letters for an agent kind, set in its tone. */
const MARK: Record<string, string> = { "claude-code": "Cl", codex: "Cx", antigravity: "Ag", cursor: "Cu", gemini: "Ge", dsh: "Ds", windsurf: "Ws", vscode: "VS", root: "R" };

export type Presence = "running" | "working" | "idle" | "online" | "closed" | "offline";

/**
 * People are circles, agents are squircles, each filled with its pastel.
 * `name` is a person ("nitin"), an agent address ("nitin/codex.api") or a channel ("#tura").
 */
export function Avatar({
  name,
  agent,
  size = 28,
  online,
  presence,
  className,
}: {
  name: string;
  agent?: string;
  harness?: string;
  size?: number;
  online?: boolean;
  presence?: Presence | "away";
  className?: string;
}) {
  const address = agent ?? name;
  const robot = isAgent(address);
  const channel = name.startsWith("#");
  const tone = robot ? agentTone(address) : toneOf(name.replace(/^@/, "").split("/")[0]);
  const letter = channel ? "#" : robot ? MARK[kindOf(address)] ?? kindOf(address).slice(0, 2) : (name.replace(/^@/, "")[0] ?? "?").toUpperCase();
  const state: Presence | "away" | null = presence ?? (online === undefined ? null : online ? "online" : "offline");
  const dot = Math.max(8, Math.round(size * 0.3));

  return (
    <span className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      <span
        className={cn("inline-flex size-full items-center justify-center font-medium select-none", robot ? "squircle" : "rounded-full")}
        style={{
          background: channel ? "var(--affordance-subtle)" : fill(tone),
          color: channel ? "var(--text-subtle)" : ink(tone),
          fontSize: Math.round(size * (robot ? 0.36 : 0.42)),
          letterSpacing: robot ? "-0.02em" : undefined,
          boxShadow: "inset 0 0 0 1px color-mix(in oklab, currentColor 12%, transparent)",
        }}
      >
        {letter}
      </span>
      {state && state !== "closed" ? (
        <span
          title={state}
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full ring-2 ring-[var(--surface-raised)]",
            state === "running" || state === "working" ? "bg-status-working" : state === "online" || state === "idle" ? "bg-status-online" : "bg-[var(--border-prominent)]",
            state === "running" && "animate-pulse",
          )}
          style={{ width: dot, height: dot }}
        />
      ) : null}
    </span>
  );
}

/** A row of overlapping avatars, "+3" past `max`. */
export function AvatarStack({ names, max = 4, size = 24 }: { names: string[]; max?: number; size?: number }) {
  const shown = names.slice(0, max);
  return (
    <span className="flex items-center">
      {shown.map((n, i) => (
        <span key={n} className="rounded-full ring-2 ring-[var(--surface-raised)]" style={{ marginLeft: i ? -size * 0.3 : 0, borderRadius: isAgent(n) ? "32%" : 9999 }}>
          <Avatar name={n} size={size} />
        </span>
      ))}
      {names.length > max ? <span className="ml-1 text-caption text-text-metadata">+{names.length - max}</span> : null}
    </span>
  );
}
