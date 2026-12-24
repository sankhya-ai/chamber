// The conversations you have with your agents in their own apps (Claude Code in a terminal, Codex,
// Antigravity), read from what each keeps on this machine, for My work: which folders you're working
// in, what's open there, and what was said. Read-only, and only for the app on this machine: nothing
// here is copied into Chamber's own files, given to an agent, or sent to the relay.
//
//   Claude Code   ~/.claude/projects/<folder>/<id>.jsonl, and ~/.claude/sessions/<pid>.json while open
//   Codex         ~/.codex/state_*.sqlite (threads), and each thread's rollout file
//   Antigravity   ~/.gemini/antigravity/conversation_summaries.db, and brain/<id>/…/transcript_full.jsonl
//
// These are the apps' own files, not a promised format: anything unexpected reads as "no conversations".

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DAY = 86400_000;
export const TOOLS = ["claude-code", "codex", "antigravity"];
const ID = /^[0-9a-f]{8}-[0-9a-f-]{27,40}$/i;
const PER_FOLDER = 30;

// A Chamber in a home of its own (CHAMBER_HOME: a test, a demo) never reads the real ones.
const appHome = (own, name) => own || join(process.env.CHAMBER_HOME || homedir(), process.env.CHAMBER_HOME ? name : `.${name}`);
const claudeHome = () => appHome(!process.env.CHAMBER_HOME && process.env.CLAUDE_CONFIG_DIR, "claude");
const codexHome = () => appHome(!process.env.CHAMBER_HOME && process.env.CODEX_HOME, "codex");
const geminiHome = () => appHome(process.env.CHAMBER_GEMINI_HOME, "gemini");

const names = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};
const stat = (path) => {
  try {
    return statSync(path);
  } catch {
    return null;
  }
};
const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/** Part of a file: its first `bytes`, or its last. Whole lines only. */
function part(path, bytes, { tail = false } = {}) {
  let fd;
  try {
    fd = openSync(path, "r");
    const { size } = statSync(path);
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    const from = tail ? size - length : 0;
    readSync(fd, buffer, 0, length, from);
    let text = buffer.toString("utf8");
    if (tail && from > 0) text = text.slice(text.indexOf("\n") + 1);
    else if (!tail && length < size) text = text.slice(0, text.lastIndexOf("\n") + 1);
    return { text, whole: length === size };
  } catch {
    return { text: "", whole: true };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** One line for a title: no tags, no markdown, not long. */
export function titleOf(text) {
  const t = clean(text).replace(/\[(?:Image|Pasted)[^\]]*\]/gi, " ").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

/** What a person typed, without what their app put around it. */
export function clean(text) {
  return String(text || "")
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<(command-message|local-command-stdout|local-command-caveat|command-args)>[\s\S]*?<\/\1>/g, "")
    .replace(/<command-name>\s*([\s\S]*?)\s*<\/command-name>/g, "$1")
    .replace(/<\/?pasted_content[^>]*>/g, "")
    .trim();
}

// ----- Claude Code ----------------------------------------------------------------------------

const claudeDir = (folder) => join(claudeHome(), "projects", folder.replace(/[^A-Za-z0-9]/g, "-"));

/** Claude Code sessions open right now: id -> { cwd, busy, name }. */
function claudeOpen() {
  const open = new Map();
  const dir = join(claudeHome(), "sessions");
  for (const name of names(dir)) {
    if (!/^\d+\.json$/.test(name)) continue;
    let s;
    try {
      s = JSON.parse(readFileSync(join(dir, name), "utf8"));
    } catch {
      continue;
    }
    if (s?.sessionId && s.cwd && s.kind !== "print" && alive(Number(s.pid))) open.set(s.sessionId, { cwd: s.cwd, busy: s.status === "busy", name: s.name || "" });
  }
  return open;
}

const heads = new Map(); // transcript path -> { size, cwd, headless, title }
/** Which folder a transcript is from, whether a person had it, and what it's called. */
function claudeHead(path, size) {
  const known = heads.get(path);
  if (known && known.size === size) return known;
  let cwd = known?.cwd || "";
  let headless = known?.headless ?? null;
  let first = known?.first || "";
  if (!cwd || headless === null || !first) {
    for (const line of part(path, 256 << 10).text.split("\n")) {
      const d = line.includes('"cwd"') ? parse(line) : null;
      if (!d?.cwd) continue;
      cwd ||= d.cwd;
      if (headless === null && d.entrypoint) headless = String(d.entrypoint).startsWith("sdk");
      if (!first && d.type === "user" && !d.isMeta && !d.isSidechain) first = titleOf(wordsOf(d.message?.content));
      if (cwd && headless !== null && first) break;
    }
  }
  // Its name is written again as it goes: the last one counts.
  let title = "";
  for (const line of part(path, 256 << 10, { tail: true }).text.split("\n").reverse()) {
    if (!/"type":"(custom-title|ai-title|summary)"/.test(line.slice(0, 200))) continue;
    const d = parse(line);
    title = d?.customTitle || d?.aiTitle || d?.summary || "";
    if (title) break;
  }
  const head = { size, cwd, headless: Boolean(headless), first, title: title || known?.title || first };
  heads.set(path, head);
  return head;
}

const wordsOf = (content) => (typeof content === "string" ? content : (Array.isArray(content) ? content : []).filter((b) => b?.type === "text").map((b) => b.text).join("\n\n"));

function claudeList(since) {
  const open = claudeOpen();
  const out = [];
  const root = join(claudeHome(), "projects");
  for (const dir of names(root)) {
    for (const file of names(join(root, dir))) {
      const id = file.slice(0, -6);
      if (!file.endsWith(".jsonl") || !ID.test(id)) continue;
      const path = join(root, dir, file);
      const s = stat(path);
      const now = open.get(id);
      if (!s || (!now && s.mtimeMs < since)) continue;
      const head = claudeHead(path, s.size);
      const folder = now?.cwd || head.cwd;
      if (!folder || (head.headless && !now) || !(now?.name || head.title)) continue;
      out.push({ tool: "claude-code", id, folder, title: titleOf(now?.name || head.title), updated: s.mtimeMs, open: Boolean(now), busy: Boolean(now?.busy) });
    }
  }
  return out;
}

/** What was said in a Claude Code transcript: what you typed, what it answered, and how much it did between. */
export function claudeMessages(text) {
  const out = [];
  let steps = 0;
  let last = "";
  for (const line of text.split("\n")) {
    const queued = line.includes('"queued_command"'); // typed while it was working
    if (!queued && !line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    const d = parse(line);
    if (queued && d?.attachment?.type === "queued_command") {
      const a = d.attachment;
      const words = a.commandMode === "prompt" && (a.origin?.kind ?? "human") === "human" && !d.isSidechain ? clean(wordsOf(a.prompt)) : "";
      if (words) out.push({ id: d.uuid, who: "you", text: words, ts: Date.parse(d.timestamp) || 0, steps });
      if (words) steps = 0;
      continue;
    }
    if (!d || d.isSidechain || d.isMeta || d.isCompactSummary || !d.message) continue;
    const ts = Date.parse(d.timestamp) || 0;
    const content = d.message.content;
    if (d.type === "user") {
      if (d.origin?.kind && d.origin.kind !== "human") continue;
      const words = clean(wordsOf(content));
      if (!words || /^<task-notification>|^This session is being continued from a previous/.test(words)) continue;
      out.push({ id: d.uuid, who: "you", text: words, ts, steps });
      steps = 0;
    } else if (d.type === "assistant") {
      for (const b of Array.isArray(content) ? content : []) {
        if (b.type === "tool_use") {
          steps++;
          last = stepName(b.name, b.input);
        } else if (b.type === "text" && b.text?.trim()) {
          out.push({ id: `${d.uuid}`, who: "agent", text: b.text.trim(), ts, steps });
          steps = 0;
        }
      }
    }
  }
  return { messages: out, doing: steps ? last : "", steps };
}

const base = (p) => String(p || "").split(/[\\/]/).pop();
function stepName(name, input = {}) {
  const file = base(input.file_path || input.notebook_path);
  if (name === "Bash") return input.description || "Running a command";
  if (name === "Read") return `Reading ${file}`;
  if (name === "Write" || name === "Edit" || name === "MultiEdit") return `Editing ${file}`;
  if (name === "Grep" || name === "Glob") return "Searching the code";
  if (/^mcp__/.test(name)) return `Using ${name.split("__")[1].replace(/_/g, " ")}`;
  return `Using ${name}`;
}

// ----- Codex ----------------------------------------------------------------------------------

let sqlite;
/** Another app's database, read-only, even while it's in use. */
async function database(path) {
  if (!existsSync(path)) return null;
  sqlite ??= await import("node:sqlite").catch(() => false);
  if (!sqlite) return null;
  try {
    const db = new sqlite.DatabaseSync(path, { readOnly: true });
    db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get();
    return db;
  } catch {}
  try {
    const url = pathToFileURL(path);
    url.searchParams.set("immutable", "1");
    return new sqlite.DatabaseSync(url, { readOnly: true });
  } catch {
    return null;
  }
}

async function query(path, sql, ...args) {
  const db = await database(path);
  if (!db) return [];
  try {
    return db.prepare(sql).all(...args);
  } catch {
    return []; // a version that keeps them differently
  } finally {
    db.close();
  }
}

const codexDb = () => names(codexHome()).map((n) => /^state_(\d+)\.sqlite$/.exec(n)).filter(Boolean).sort((a, b) => b[1] - a[1]).map((m) => join(codexHome(), m[0]))[0] || "";

async function codexList(since) {
  const rows = await query(codexDb(), "SELECT id, cwd, title, source, updated_at, rollout_path FROM threads WHERE archived = 0 AND updated_at > ? ORDER BY updated_at DESC LIMIT 200", Math.floor(since / 1000));
  return rows
    // A thread a person had: not one Chamber or a script ran, nor a helper it started itself.
    .filter((r) => r.source !== "exec" && !String(r.source).startsWith("{") && ID.test(r.id) && !/^You are \S+\/\S+[ ,]/.test(r.title))
    .map((r) => {
      const wrote = stat(r.rollout_path)?.mtimeMs || 0;
      return { tool: "codex", id: r.id, folder: r.cwd, title: titleOf(r.title), updated: r.updated_at * 1000, open: false, busy: Date.now() - wrote < 20_000 };
    })
    .filter((c) => c.title && !c.title.startsWith("/clear"));
}

export function codexMessages(text) {
  const out = [];
  let steps = 0;
  let n = 0;
  for (const line of text.split("\n")) {
    const d = line ? parse(line) : null;
    const p = d?.payload;
    if (!p) continue;
    const ts = Date.parse(d.timestamp) || 0;
    if (d.type === "event_msg" && (p.type === "user_message" || p.type === "agent_message")) {
      const words = clean(p.message);
      if (!words) continue;
      out.push({ id: `${ts}-${n++}`, who: p.type === "user_message" ? "you" : "agent", text: words, ts, steps });
      steps = 0;
    } else if (d.type === "response_item" && /_call$/.test(p.type || "")) steps++;
  }
  return { messages: out, doing: steps ? "Working" : "", steps };
}

// ----- Antigravity ----------------------------------------------------------------------------

const agyHome = () => join(geminiHome(), "antigravity");
const agyLog = (id) => join(agyHome(), "brain", id, ".system_generated", "logs", "transcript_full.jsonl");

async function antigravityList(since) {
  // Untitled ones are what a script ran through it (thousands, for a batch job), and "Chamber: …" are
  // the tasks Chamber gave it, whose words are in the repo's timeline already.
  const rows = await query(
    join(agyHome(), "conversation_summaries.db"),
    "SELECT conversation_id AS id, title, workspace_uris AS folders, last_modified_time AS at FROM conversation_summaries WHERE parent_conversation_id = '' AND title != '' AND title NOT LIKE 'Chamber: %' AND last_modified_time > ? ORDER BY last_modified_time DESC LIMIT 300",
    new Date(since).toISOString().replace("T", " ").slice(0, 19),
  );
  return rows.flatMap((r) => {
    let folder = "";
    try {
      folder = fileURLToPath(JSON.parse(r.folders)[0]);
    } catch {}
    if (!folder || !ID.test(r.id)) return [];
    const wrote = stat(agyLog(r.id))?.mtimeMs || 0;
    const busy = Date.now() - wrote < 20_000;
    return [{ tool: "antigravity", id: r.id, folder, title: titleOf(r.title), updated: wrote || Date.parse(String(r.at).replace(" ", "T")) || 0, open: busy, busy }];
  });
}

export function antigravityMessages(text) {
  const out = [];
  let steps = 0;
  let last = "";
  for (const line of text.split("\n")) {
    if (!line.includes('"USER_INPUT"') && !line.includes('"PLANNER_RESPONSE"')) continue;
    const d = parse(line);
    if (!d) continue;
    const ts = Date.parse(d.created_at) || 0;
    if (d.type === "USER_INPUT") {
      const words = clean(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(d.content)?.[1] ?? d.content);
      if (!words) continue;
      out.push({ id: `a${d.step_index}`, who: "you", text: words, ts, steps });
      steps = 0;
    } else if (d.type === "PLANNER_RESPONSE") {
      if (String(d.content || "").trim()) {
        out.push({ id: `a${d.step_index}`, who: "agent", text: d.content.trim(), ts, steps });
        steps = 0;
      }
      for (const c of d.tool_calls || []) {
        steps++;
        last = String(c.args?.toolSummary || c.args?.toolAction || "").replace(/^"|"$/g, "") || `Using ${String(c.name || "a tool").replace(/_/g, " ")}`;
      }
    }
  }
  return { messages: out, doing: steps ? last : "", steps };
}

// ----- all of them ----------------------------------------------------------------------------

let kept = { at: 0, list: null };
/** Conversations you've had lately with your agents in their apps, newest first (kept for 2s: the app asks often). */
export async function conversations({ days = 14, now = Date.now(), fresh = false } = {}) {
  if (!fresh && kept.list && now - kept.at < 2000) return kept.list;
  const since = now - days * DAY;
  const list = Promise.all([Promise.resolve().then(() => claudeList(since)), codexList(since), antigravityList(since)].map((p) => p.catch(() => []))).then((all) =>
    all.flat().map((c) => ({ ...c, folder: real(c.folder) })).sort((a, b) => Number(b.open) - Number(a.open) || b.updated - a.updated),
  );
  kept = { at: now, list };
  return list;
}

/** Not a place someone works in: your home folder, the system's temporary folders, one that's gone. */
function workFolder(path) {
  const temporary = ["/tmp", "/private/tmp", "/private/var/folders", tmpdir(), real(tmpdir())];
  if (path === real(homedir()) || path === sep || (temporary.some((t) => path === t || path.startsWith(t + sep)) && !process.env.CHAMBER_HOME)) return false;
  return Boolean(stat(path)?.isDirectory());
}

/**
 * My work's repos: the ones your agents are set up in (`repos`, lib/repos.mjs), and any other you've used
 * one of them in this week, each with its conversations. `repoAt(path)` is a folder's repo, if it's in
 * one: every checkout and worktree of a repo (~/Plank, ~/Plank-courses) is one entry, worked in at `path`.
 */
export function workFolders(repos, list, { nameOf, repoAt = () => null, now = Date.now(), recent = 7 * DAY } = {}) {
  const folders = new Map();
  const keyOf = (path) => repoAt(path) || path;
  for (const r of repos) {
    const path = real(r.path);
    const kept = folders.get(keyOf(path));
    if (!kept) folders.set(keyOf(path), { ...r, paths: [...new Set([r.path, path])], conversations: [] });
    else {
      kept.paths.push(...new Set([r.path, path]));
      kept.agents = [...kept.agents, ...r.agents];
      kept.last = Math.max(kept.last, r.last);
      kept.unread ||= r.unread;
    }
  }
  for (const c of list) {
    if (!workFolder(c.folder)) continue;
    let folder = folders.get(keyOf(c.folder));
    if (!folder) {
      if (!c.open && now - c.updated > recent) continue;
      folder = { path: c.folder, name: nameOf(c.folder), agents: [], last: 0, unread: false, paths: [c.folder], conversations: [] };
      folders.set(keyOf(c.folder), folder);
    }
    if (!folder.paths.includes(c.folder)) folder.paths.push(c.folder);
    folder.last = Math.max(folder.last, c.updated);
    if (folder.conversations.length < PER_FOLDER) folder.conversations.push(c);
  }
  const all = [...folders.values()];
  // A folder that only holds the others (~/Desktop) isn't one more project.
  return all
    .filter((f) => f.agents.length || f.conversations.some((c) => c.open) || !all.some((o) => o !== f && o.path.startsWith(f.path + sep)))
    // The last day's by name, so two you're busy in don't keep swapping places; then the latest first.
    .sort((a, b) => Math.min(b.last, now - DAY) - Math.min(a.last, now - DAY) || a.name.localeCompare(b.name));
}

const READERS = { "claude-code": claudeMessages, codex: codexMessages, antigravity: antigravityMessages };
async function fileOf(c) {
  if (!ID.test(String(c.id))) return "";
  if (c.tool === "claude-code") {
    // Kept under the folder it started in, which isn't always the one it's in now.
    const here = join(claudeDir(c.folder), `${c.id}.jsonl`);
    if (existsSync(here)) return here;
    const root = join(claudeHome(), "projects");
    return names(root).map((d) => join(root, d, `${c.id}.jsonl`)).find((f) => existsSync(f)) || "";
  }
  if (c.tool === "codex") return (await query(codexDb(), "SELECT rollout_path FROM threads WHERE id = ?", c.id))[0]?.rollout_path || "";
  return c.tool === "antigravity" ? agyLog(c.id) : "";
}

/** Read everything from the apps' files again: what "Sync" does. */
export function forget() {
  kept = { at: 0, list: null };
  heads.clear();
  said.clear();
}

const FIRST_READ = 8 << 20;
const said = new Map(); // `${file}:${pages}` -> { size, ...what was said }
/**
 * What was said in one conversation: { messages, doing, more }. A long one is read from its end, going
 * back until there's a screenful of words (big files are mostly what tools returned); `pages` goes further.
 */
export async function conversation(c, { pages = 1, most = 256 << 20 } = {}) {
  const file = await fileOf(c);
  const s = file && stat(file);
  if (!s) return { messages: [], doing: "", more: false };
  const key = `${file}:${pages}`;
  let got = said.get(key);
  if (got?.size !== s.size) {
    let bytes = FIRST_READ * 4 ** (Math.min(Math.max(pages, 1), 4) - 1);
    let read = part(file, bytes, { tail: true });
    let words = READERS[c.tool](read.text);
    while (!read.whole && words.messages.length < 20 && bytes < most) {
      bytes *= 4;
      read = part(file, bytes, { tail: true });
      words = READERS[c.tool](read.text);
    }
    got = { size: s.size, ...words, more: !read.whole };
    said.delete(key);
    said.set(key, got);
    if (said.size > 60) said.delete(said.keys().next().value);
  }
  return { messages: got.messages, doing: c.busy ? got.doing || "Thinking" : "", more: got.more };
}

/** A conversation in brief: what you said, and where each of the agent's turns ended up (not every "let me check…"). */
export function inBrief(messages) {
  const out = [];
  let steps = 0;
  messages.forEach((m, i) => {
    steps += m.steps;
    if (m.who === "agent" && messages[i + 1]?.who === "agent") return;
    out.push({ ...m, steps });
    steps = 0;
  });
  return out;
}
