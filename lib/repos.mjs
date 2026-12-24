// Your agents' work ("My work"): what you asked them, which agent answered, and what they asked
// each other (Claude asking Antigravity to run the tests in Plank), on this machine, private to
// you. Each message is filed under a repo: the folder of the agent it went to (else the one it
// came from), so the work can be filtered by repo. Nothing new is stored: it is read from the
// agents' own logs. Talking with teammates happens in channels (lib/rooms.mjs), not here.

import { basename } from "node:path";

import { TOOL_ALIASES } from "./tools.mjs";

/** A channel's name for a folder: "/Users/a/Desktop/Plank" → "plank". */
export const repoName = (path) => basename(String(path || "")).toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "repo";

/** The repo a message is about, or null: the receiving agent's folder, else the sender's. */
export function repoOfRecord(record, projects) {
  if (!record || record.channel || String(record.to || "").startsWith("#")) return null; // team channels keep their own
  if (record.type === "draft") return null; // "Ask me first" drafts wait in Activity
  return projects.get(record.to) || projects.get(record.from) || null;
}

/** Your repos, one per folder your agents work in: { path, name, agents, last, unread }. */
export function repoList(records, agents, { owner, seen = new Map() } = {}) {
  const projects = new Map(agents.filter((a) => a.project).map((a) => [a.agent, a.project]));
  const repos = new Map();
  for (const a of agents) {
    if (a.missing) continue; // its folder was deleted or moved: not a repo you can work in
    if (!a.project) continue;
    const repo = repos.get(a.project) ?? { path: a.project, name: repoName(a.project), agents: [], last: 0, lastOthers: 0 };
    repo.agents.push(a.agent);
    repos.set(a.project, repo);
  }
  const me = `${owner}/board`;
  for (const r of records) {
    const path = repoOfRecord(r, projects);
    const repo = path && repos.get(path);
    if (!repo) continue;
    repo.last = Math.max(repo.last, r.ts || 0);
    if (r.from !== me) repo.lastOthers = Math.max(repo.lastOthers, r.ts || 0);
  }
  // Two folders with the same name (~/a/api, ~/b/api) read "api" and "api (b)".
  const names = new Map();
  for (const repo of repos.values()) names.set(repo.name, (names.get(repo.name) || 0) + 1);
  return [...repos.values()]
    .map(({ lastOthers, ...repo }) => ({
      ...repo,
      name: names.get(repo.name) > 1 ? `${repo.name} (${basename(repo.path.slice(0, -basename(repo.path).length - 1)) || "~"})` : repo.name,
      unread: lastOthers > (seen.get(`repo:${repo.path}`) || 0),
    }))
    .sort((a, b) => b.last - a.last || a.name.localeCompare(b.name));
}

/**
 * Your agents' work, oldest first (one repo's, or every repo's when `path` is empty): every message to or from your agents in it. What you said to
 * several agents at once shows once, addressed to all of them (`toAll`).
 */
export function repoTimeline(records, agents, path, { limit = 300 } = {}) {
  const projects = new Map(agents.filter((a) => a.project).map((a) => [a.agent, a.project]));
  const out = [];
  for (const r of records) {
    const repo = repoOfRecord(r, projects);
    if (!repo || (path && !(Array.isArray(path) ? path.includes(repo) : repo === path))) continue; // no path: every repo; several: one repo's checkouts
    const prev = out.at(-1);
    if (prev && prev.from === r.from && prev.text === r.text && Math.abs((r.ts || 0) - prev.ts) < 5000 && prev.to !== r.to) {
      prev.toAll = [...new Set([...(prev.toAll || [prev.to]), r.to])];
      continue;
    }
    out.push({ ...r, by: r.from, files: r.files || [], repo });
  }
  return out.slice(-limit);
}

/**
 * Who a message in a repo channel is for: the tools it @mentions (@codex, @ashish/antigravity,
 * @claude-code.plank…), else your main agent there. Returns tool names (claude-code, codex…);
 * `others` are mentions of anyone else (a teammate), which a repo channel can't reach.
 */
export function repoTargets(text, { owner }) {
  const tools = [];
  const others = [];
  for (const [, raw] of String(text || "").matchAll(/(?:^|[\s(])@([a-z0-9][\w./-]*)/gi)) {
    const name = raw.toLowerCase().replace(/[.,:;!?)]+$/, "");
    const [who, rest] = name.includes("/") ? name.split("/") : [owner, name];
    if (who !== owner) {
      others.push(name);
      continue;
    }
    const tool = TOOL_ALIASES[rest.split(".")[0]];
    if (tool && !tools.includes(tool)) tools.push(tool);
    else if (!tool) others.push(name);
  }
  return { tools, others };
}

/** The agent that answers in a repo when nobody is @mentioned: Claude Code if it's there, else the one used last. */
export function mainAgent(agents) {
  const can = agents.some((a) => !a.missing) ? agents.filter((a) => !a.missing) : agents;
  return can.find((a) => a.kind === "claude-code") || [...can].sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0))[0] || null;
}

/** "github.com/org/repo" from a URL, git remote or "org/repo" someone typed; null if it isn't one. */
export function githubRepo(text) {
  const t = String(text || "").trim().replace(/[?#].*$/, "");
  const link = t.match(/^(?:(?:https?:\/\/|ssh:\/\/)?(?:git@)?(?:www\.)?github\.com[/:])([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:\/.*)?$/i);
  const bare = !link && t.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  const m = link || bare;
  return m && !/^\.+$/.test(m[2]) ? `github.com/${m[1].toLowerCase()}/${m[2].toLowerCase()}` : null;
}

/** Your GitHub repos, most recently pushed first, through the gh CLI: { repos, problem }. */
export async function githubRepos({ run } = {}) {
  const { execFile } = await import("node:child_process");
  const exec = run || ((args) => new Promise((ok, fail) => execFile("gh", args, { timeout: 20_000, maxBuffer: 8 << 20 }, (e, out) => (e ? fail(e) : ok(out)))));
  try {
    const out = await exec(["api", "user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member", "--jq", ".[] | [.full_name, (.description // \"\"), (.private|tostring)] | @tsv"]);
    const repos = String(out).split("\n").filter(Boolean).map((line) => {
      const [name, description, priv] = line.split("\t");
      return { repo: `github.com/${name.toLowerCase()}`, name, description, private: priv === "true" };
    });
    return { repos, problem: "" };
  } catch (e) {
    return { repos: [], problem: e.code === "ENOENT" ? "Install the GitHub CLI (gh) and sign in to list your repos, or paste a repo's link." : "Sign in to the GitHub CLI (gh auth login) to list your repos, or paste a repo's link." };
  }
}

/**
 * Clone a repo (host/org/repo) into `parent`/<repo>, for a channel about it: through gh for GitHub when it's
 * signed in (private repos just work), else git with prompts off, so a missing login fails instead of hanging.
 * An existing clone of the same repo there is used as is. Returns the folder.
 */
export async function cloneRepo(repo, parent, { run, repoAt } = {}) {
  const { execFile } = await import("node:child_process");
  const { existsSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const id = githubRepo(repo) || (/^[a-z0-9.-]+\.[a-z]{2,}\/[\w.-]+\/[\w.-]+$/i.test(String(repo)) ? String(repo).toLowerCase() : null);
  if (!id) throw new Error(`not a repo: ${repo}`);
  if (!parent || !existsSync(parent) || !statSync(parent).isDirectory()) throw new Error(`not a folder: ${parent || "(none)"}`);
  const name = id.split("/").pop();
  const dest = join(parent, name);
  if (existsSync(dest)) {
    const { repoOf } = await import("./desk.mjs");
    if ((repoAt || repoOf)(dest) === id) return dest;
    throw new Error(`${dest} already exists and isn't a clone of ${id.replace(/^github\.com\//, "")}: choose another folder`);
  }
  const exec = run || ((bin, args) => new Promise((ok, fail) => execFile(bin, args, { timeout: 10 * 60_000, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }, (e, out, err) => (e ? fail(Object.assign(e, { stderr: String(err || "") })) : ok(out)))));
  const viaGh = id.startsWith("github.com/");
  try {
    if (viaGh) await exec("gh", ["repo", "clone", id.slice("github.com/".length), dest]);
    else await exec("git", ["clone", `https://${id}`, dest]);
  } catch (e) {
    if (viaGh && e.code === "ENOENT") {
      // No gh: plain git (public repos, or a git that already has a login).
      try {
        await exec("git", ["clone", `https://${id}`, dest]);
        return dest;
      } catch (again) {
        e = again;
      }
    }
    const why = String(e.stderr || e.message).trim().split("\n").filter(Boolean).pop() || "it failed";
    throw new Error(/terminal prompts disabled|authentication|could not read username|could not resolve to a repository|not found|403|404/i.test(why) ? `Couldn't clone ${id.replace(/^github\.com\//, "")}: no access with this Mac's GitHub login (gh auth login, or ask for access).` : `Couldn't clone ${id.replace(/^github\.com\//, "")}: ${why}`);
  }
  return dest;
}
