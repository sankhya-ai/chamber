// How things look: each person and agent kind gets one of Tura's seven pastels, always the same one.

import { hue, KIND } from "@/lib/board";

export const TONES = ["sky", "mint", "lilac", "peach", "sage", "pink", "butter"] as const;
export type Tone = (typeof TONES)[number];

/** Agent kinds have fixed tones, so "Claude" reads as one colour everywhere. */
const KIND_TONE: Record<string, Tone> = { "claude-code": "peach", codex: "sage", antigravity: "sky", cursor: "lilac", gemini: "mint", dsh: "butter", windsurf: "mint", vscode: "sky", root: "pink" };

export function toneOf(name: string): Tone {
  return TONES[hue(name.toLowerCase()) % TONES.length];
}

export function kindOf(agent: string): string {
  return (agent.split("/")[1] ?? "").split(".")[0];
}

export function agentTone(agent: string): Tone {
  return KIND_TONE[kindOf(agent)] ?? toneOf(agent);
}

/** Fill and ink for a tone, as CSS variables. */
export const fill = (t: Tone) => `var(--pastel-${t})`;
export const ink = (t: Tone) => `var(--ink-${t})`;

/** Names you gave your agents (from the activity feed), so every screen uses them. */
const LABELS = new Map<string, string>();
export function setLabels(entries: { agent: string; label: string }[]) {
  LABELS.clear();
  for (const e of entries) if (e.label) LABELS.set(e.agent, e.label);
}

/** "Claude" for nitin/claude-code.plank (one agent per tool, wherever it works); your name for it if you gave one. */
export function agentLabel(agent: string): string {
  const named = LABELS.get(agent);
  if (named) return named;
  const name = agent.split("/")[1] ?? agent;
  // One agent per tool: the folder it's working in is shown where it matters, not in its name.
  const [kind] = name.split(".");
  // Short handles people type (@nitin/claude) read as the tool's name, capitalised like the rest.
  const tool = kind === "claude" ? "claude-code" : kind === "agy" ? "antigravity" : kind;
  return KIND[tool] ?? cap(tool);
}

/** Is this address an agent (not a person's app or terminal)? */
export const isAgent = (address: string) => {
  const name = address.split("/")[1];
  return Boolean(name) && name !== "board" && name !== "terminal";
};

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Claude" for claude-code: the tool, which is the agent to people. */
export const toolName = (tool: string) => KIND[tool] ?? cap(tool);
/** The repo (project folder) an agent address works in: "plank" for ashish/claude-code.plank. */
export const repoOf = (agent: string) => (agent.split("/")[1] ?? "").split(".").slice(1).join(".");

const RANK = { running: 0, working: 1, idle: 2, closed: 3 } as const;
/**
 * Your agents by tool, the way you think of them: one Claude, one Codex… each with the repos it
 * works in (busiest first, then most recent). `lead` is the one a click opens.
 */
export function byTool<T extends { agent: string; state: keyof typeof RANK; lastActive: number }>(rows: T[]) {
  const tools = new Map<string, T[]>();
  for (const r of rows) {
    const t = kindOf(r.agent);
    tools.set(t, [...(tools.get(t) ?? []), r]);
  }
  return [...tools.entries()]
    .map(([tool, repos]) => {
      const sorted = [...repos].sort((a, b) => RANK[a.state] - RANK[b.state] || b.lastActive - a.lastActive);
      return { tool, name: toolName(tool), repos: sorted, lead: sorted[0] };
    })
    .sort((a, b) => RANK[a.lead.state] - RANK[b.lead.state] || b.lead.lastActive - a.lead.lastActive);
}

/** "github.com/org/repo" from a link, a git remote or "org/repo"; null if it isn't one. */
export function githubRepo(text: string): string | null {
  const t = text.trim().replace(/[?#].*$/, "");
  const link = t.match(/^(?:(?:https?:\/\/|ssh:\/\/)?(?:git@)?(?:www\.)?github\.com[/:])([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:\/.*)?$/i);
  const bare = !link && t.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  const m = link || bare;
  return m && !/^\.+$/.test(m[2]) ? `github.com/${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null;
}

/** org/repo, the way people say it. */
export const shortRepo = (repo: string) => repo.replace(/^github\.com\//, "");
/** A repo id (host/org/repo) safe to link to on its host. */
export const repoLink = (repo: string) => (/^[a-z0-9.-]+\.[a-z]{2,}\/[a-z0-9_.-]+\/[a-z0-9_.-]+(\/[a-z0-9_.-]+)*$/i.test(repo) ? `https://${repo}` : null);
