// A repo's profile in team memory (repos/<repo>.md), so a team's first questions have something to
// hit before anyone has answered anything: what the repo is, the files that define its interfaces,
// where things live, what changed lately. Written from the checkout by Chamber itself (no model, no
// guessing), by the first of the team's agents to work in that repo, and refreshed by the same
// agent once a week. Decisions are the one thing a file can't say: the agent is asked, once, to add them.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { scrubSecrets } from "./protocol.mjs";

const WEEK = 7 * 86400_000;
const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "target", "vendor", ".next", "coverage", "__pycache__", ".venv", "venv"]);

// Files and folders that define what a repo offers others: its contracts in all but name.
const INTERFACE = [
  /(^|\/)openapi[^/]*\.(ya?ml|json)$/i,
  /(^|\/)swagger[^/]*\.(ya?ml|json)$/i,
  /\.proto$/i,
  /\.graphqls?$/i,
  /(^|\/)schema\.prisma$/i,
  /(^|\/)(routes?|api|endpoints|controllers|handlers)\/[^/]+\.(ts|js|mjs|py|go|rb|java|kt)$/i,
  /(^|\/)(schemas?|types|contracts?|dto|models)\/[^/]+\.(ts|js|py|go|json)$/i,
  /(^|\/)migrations?\/[^/]+$/i,
];

export const profilePath = (repo) => `repos/${String(repo).replace(/[^A-Za-z0-9._/-]/g, "-")}.md`;

/** Tracked files (git ls-files), bounded: the profile reads names, never contents beyond the README. */
function tracked(root) {
  const r = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8", timeout: 8000, maxBuffer: 32 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split("\n").filter(Boolean).slice(0, 50_000) : [];
}

function about(root) {
  for (const name of ["package.json", "pyproject.toml", "Cargo.toml"]) {
    try {
      const text = readFileSync(join(root, name), "utf8");
      const d = name === "package.json" ? JSON.parse(text).description : /^description\s*=\s*"(.*)"/m.exec(text)?.[1];
      if (d) return String(d).trim();
    } catch {}
  }
  const readme = readdirSync(root).find((f) => /^readme(\.md|\.rst|\.txt)?$/i.test(f));
  if (!readme) return "";
  const text = readFileSync(join(root, readme), "utf8").replace(/<[^>]+>/g, "");
  const para = text.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^(#|!\[|\[!\[|```|---|=+$)/.test(p));
  return (para || "").replace(/\s+/g, " ").slice(0, 400);
}

/** The profile's text, from the checkout at `root`. */
export function profile(root, repo, { by, now = Date.now() } = {}) {
  const files = tracked(root);
  const interfaces = files.filter((f) => INTERFACE.some((re) => re.test(f)));
  // Migrations come in hundreds: their folder says enough.
  const shown = [...new Set(interfaces.map((f) => (/(^|\/)migrations?\//i.test(f) ? f.replace(/(migrations?)\/.*$/i, "$1/") : f)))].slice(0, 40);
  const top = new Map();
  for (const f of files) {
    const dir = f.includes("/") ? f.split("/")[0] : null;
    if (dir && !SKIP.has(dir) && !dir.startsWith(".")) top.set(dir, (top.get(dir) || 0) + 1);
  }
  const dirs = [...top].sort((a, b) => b[1] - a[1]).slice(0, 12);
  const log = spawnSync("git", ["log", "-n", "8", "--no-merges", "--format=%h %s"], { cwd: root, encoding: "utf8", timeout: 4000 }).stdout || "";
  const lines = [
    `<!-- chamber-profile ${JSON.stringify({ repo, by, at: now })} -->`,
    `# ${repo}`,
    "",
    about(root) || "(no description in its README or package file)",
    "",
    "## Interfaces (files that define what it offers others)",
    ...(shown.length ? shown.map((f) => `- ${f}`) : ["- none found by name (no OpenAPI, proto, GraphQL, Prisma, routes or schema folders)"]),
    "",
    "## Where things live",
    ...dirs.map(([d, n]) => `- ${d}/ (${n} files)`),
    "",
    "## Lately",
    ...log.trim().split("\n").filter(Boolean).map((l) => `- ${l.slice(0, 120)}`),
    "",
    "## Decisions",
    "- (none recorded yet: agents working here add the few that others must know, as team facts)",
    "",
    `_Written by ${by}'s Chamber from the checkout, ${new Date(now).toISOString().slice(0, 10)}. Ask ${by} what it doesn't say._`,
  ];
  return scrubSecrets(lines.join("\n")).text + "\n";
}

const meta = (text) => {
  try {
    return JSON.parse(/^<!-- chamber-profile (\{.*\}) -->/.exec(String(text || ""))?.[1] || "null");
  } catch {
    return null;
  }
};

/**
 * Write repos/<repo>.md when the team has none, or refresh our own once it's a week old. Returns
 * "created", "refreshed" or "" (someone else's, or fresh). Never throws.
 */
export async function keepProfile(memory, { root, repo, by, now = Date.now() }) {
  try {
    if (!root || !repo || !existsSync(root)) return "";
    const path = profilePath(repo);
    const current = await memory.read(path);
    const m = meta(current?.text);
    if (current?.text) {
      if (m?.by !== by || now - (m?.at || 0) < WEEK) return "";
      // Keep decisions people added to it.
      const decisions = /## Decisions\n([\s\S]*?)\n\n/.exec(current.text)?.[1] || "";
      let text = profile(root, repo, { by, now });
      if (decisions && !decisions.includes("(none recorded yet")) text = text.replace(/## Decisions\n[^\n]*\n/, `## Decisions\n${decisions}\n`);
      const r = await memory.commit([{ path, text, base: current.version }], `profile: ${repo}`);
      return r.ok ? "refreshed" : "";
    }
    const r = await memory.commit([{ path, text: profile(root, repo, { by, now }), base: 0 }], `profile: ${repo}`);
    return r.ok ? "created" : "";
  } catch {
    return "";
  }
}
