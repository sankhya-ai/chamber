// Who knows, and what's already known: the two things an agent needs before it asks a teammate.
//
//   whoKnows    `ask to="github.com/acme/api"` or `to="src/billing/invoice.ts"`: agents think in
//               repos and files, not in people. The desks say who works where and who touched what
//               (uncommitted now, edited this task, committed lately), so Chamber picks the agent.
//   answers     every answer an agent gives a teammate's agent is kept in team memory
//               (answers/<owner>/<name>/<id>.md, sealed like all memory), with the files it rests
//               on and the commit it was given at. Before a question goes out, a past answer to the
//               same question is reused when nothing it rests on has changed since: no teammate's
//               agent is woken (or billed) to say the same thing twice.
//
// Everything here is local work over data each machine already syncs (desks, memory's file list):
// one list call, then only answers that are new or changed are read, so it stays cheap as a team grows.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HOME } from "./inbox.mjs";
import { scrubSecrets } from "./protocol.mjs";
import { repoId } from "./desk.mjs";

export const ANSWERS = "answers/";
const EXT = "(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|php|cs|cpp|c|h|sql|json|ya?ml|toml|md|proto|graphql|prisma|sh|css|scss|html|vue|svelte)";
const CODE_FILE = new RegExp(`^[\\w.-]*[\\w-]\\.${EXT}$`, "i");
const KEEP_PER_AGENT = 400; // newest answers each agent keeps in memory
const DAY = 86400_000;
const KEEP_DAYS = 60; // older answers aren't offered, and the index forgets them
const NO_FILES_MS = 12 * 3600_000; // an answer resting on no file is about now ("are you changing X?"): trusted half a day
const MATCH = 0.6; // how alike two questions must be (Dice over their meaningful words)

// ----- where a question should go ---------------------------------------------------------------

/**
 * What `to` names when it isn't an agent or a person: a repo ("github.com/acme/api", a URL), a file
 * in one ("github.com/acme/api/src/x.ts"), or a file in the asker's own repo ("src/x.ts", "file:x.ts").
 * null for an agent, a person or a channel. `known`: owners in the chamber, so nitin/claude.api stays an agent.
 */
export function parseTarget(to, { known = new Set(), root = "" } = {}) {
  let t = String(to || "").trim();
  if (!t || t.startsWith("#") || t.startsWith("@")) return null;
  if (/^repo:/i.test(t)) return { repo: repoId(t.slice(5)), file: null };
  if (/^file:/i.test(t)) return { repo: null, file: t.slice(5).replace(/^\.?\//, "") };
  if (known.has(t.split("/")[0].toLowerCase())) return null; // owner/name: an agent
  t = t.replace(/^(?:https?:\/\/|ssh:\/\/)/i, "").replace(/^git@([^:]+):/, "$1/").replace(/\.git$/, "");
  const parts = t.split("/").filter(Boolean);
  // host/org/repo[/path…]: a host has a dot (github.com, gitlab.acme.io)
  if (parts.length >= 3 && /\.[a-z]{2,}$/i.test(parts[0])) {
    const repo = repoId(parts.slice(0, 3).join("/"));
    const file = parts.slice(3).join("/") || null;
    return { repo, file };
  }
  // a path to a source file, or one that exists in the asker's checkout: a file in the asker's repo.
  // Source extensions only: "nitin/claude-code.api" stays an agent even when nitin's desk isn't known here.
  const path = parts.join("/");
  if (root && existsSync(join(root, path))) return { repo: null, file: path };
  if (CODE_FILE.test(parts.at(-1) || "")) return { repo: null, file: path };
  return null;
}

/**
 * The agents that know `repo` (and `file` in it), best first, each with why: changing that file now,
 * committed it lately, or works in that repo. Online agents first within a reason. Never `me`.
 */
export function whoKnows(desks, { repo, file = null }, { me = "", online = null, now = Date.now() } = {}) {
  const out = [];
  for (const d of Object.values(desks || {})) {
    if (!d?.agent || d.agent === me || !repo || d.repo !== repo) continue;
    let score = 1;
    let why = `works in ${repo}`;
    if (file) {
      const editing = [...(d.dirty || []), ...(d.task?.edited || [])].includes(file);
      const commit = (d.commits || []).filter((c) => (c.files || []).includes(file)).sort((a, b) => b.ts - a.ts)[0];
      if (editing) (score = 3), (why = `is changing ${file} right now`);
      else if (commit) (score = 2 + Math.max(0, 1 - (now - commit.ts) / (30 * DAY)) * 0.5), (why = `committed ${file} (${commit.sha} "${commit.subject}")`);
    }
    const live = online ? online.has(d.agent) : d.state !== "offline";
    out.push({ agent: d.agent, why, score: score + (live ? 0.25 : 0) + Math.min(0.2, (d.lastActive || 0) / now / 5), online: live });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ----- answers that outlive their thread --------------------------------------------------------

export const answerPath = (by, id) => `${ANSWERS}${by}/${id}.md`;

const STOP = new Set("the a an and or but if of to in on at by for with from is are was were be been do does did can could should would will what which who whom whose when where why how this that these those it its it's there their our your my we you they i me he she them as not no yes any all some into than then so such about up out over just also only very use used using get got have has had".split(" "));

/** The words that make a question this question: identifiers kept whole (expires_at, /v2/invoices). */
export function terms(text) {
  const words = String(text || "").toLowerCase().match(/[a-z0-9_./-]*[a-z0-9_]/g) || [];
  return new Set(words.map((w) => w.replace(/^[./-]+/, "")).filter((w) => w.length >= 3 && !STOP.has(w)));
}

export function similarity(a, b) {
  const A = a instanceof Set ? a : terms(a);
  const B = b instanceof Set ? b : terms(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return (2 * both) / (A.size + B.size);
}

/** Paths a question or answer names (src/x.ts, x.py), for checking later whether they changed. */
export function pathsIn(text) {
  return [...new Set(String(text || "").match(/(?:[\w.-]+\/)*[\w-]+\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|php|cs|cpp|c|h|sql|json|ya?ml|toml|md|proto|graphql|prisma|sh|css|scss|html|vue|svelte)\b/g) || [])];
}

/** An answer as kept in memory: readable, its data in the first line. */
export function answerDoc(a) {
  return `<!-- answer ${JSON.stringify(a)} -->\n# ${String(a.q).split("\n")[0].slice(0, 120)}\n\n${a.a}\n`;
}

export function parseAnswer(text) {
  const m = /^<!-- answer (\{.*\}) -->/.exec(String(text || ""));
  if (!m) return null;
  try {
    const a = JSON.parse(m[1]);
    return a && typeof a.q === "string" && typeof a.a === "string" && a.by ? a : null;
  } catch {
    return null;
  }
}

/**
 * Whether an answer still holds: a file it rests on was committed to after it was given (by any agent
 * whose desk is in that repo, or in `localTs` for a checkout of it here) makes it stale, and says which.
 * One that names no file is trusted for a few days.
 */
export function freshness(answer, desks, { now = Date.now(), localTs = null } = {}) {
  if (now - answer.ts > KEEP_DAYS * DAY) return { fresh: false, why: "it's too old to trust" };
  const files = answer.files || [];
  if (!files.length) return now - answer.ts < NO_FILES_MS ? { fresh: true } : { fresh: false, why: "it names no file to check, and it's from more than half a day ago" };
  for (const d of Object.values(desks || {})) {
    if (d?.repo !== answer.repo) continue;
    for (const c of d.commits || []) {
      const hit = (c.files || []).find((f) => files.includes(f));
      if (hit && c.ts > answer.ts) return { fresh: false, why: `${hit} changed since (${c.sha} "${c.subject}", by ${d.agent})` };
    }
    const open = [...(d.dirty || []), ...(d.task?.edited || [])].find((f) => files.includes(f));
    if (open && (d.lastActive || 0) > answer.ts) return { fresh: false, why: `${d.agent} is changing ${open} now` };
  }
  for (const f of files) {
    const ts = localTs?.(f);
    if (ts && ts > answer.ts) return { fresh: false, why: `${f} changed since` };
  }
  return { fresh: true };
}

/**
 * The best past answer to `question` in `repo`, or null. One resting on files is a fact about the
 * code: anyone's answer serves. One resting on none is about its giver ("are you changing X?"):
 * it serves only a question to that same person (`owner`).
 */
export function findAnswer(answers, question, { repo, owner = null, now = Date.now() } = {}) {
  if (!repo) return null;
  const q = terms(question);
  let best = null;
  for (const a of answers) {
    if (now - a.ts > KEEP_DAYS * DAY || a.repo !== repo) continue;
    if (!a.files?.length && (!owner || a.by.split("/")[0] !== owner)) continue;
    const score = similarity(q, terms(a.q));
    if (score >= MATCH && (!best || score > best.score || (score === best.score && a.ts > best.answer.ts))) best = { answer: a, score };
  }
  return best;
}

// ----- the local index: answers read once, then only what's new ---------------------------------

const indexPath = () => join(HOME, "answers.json");

function loadIndex() {
  try {
    return JSON.parse(readFileSync(indexPath(), "utf8"));
  } catch {
    return {};
  }
}

/** Every kept answer, read from memory only where new or changed since last time. */
export async function syncAnswers(memory, { now = Date.now() } = {}) {
  const index = loadIndex();
  // Newest first, and a bounded number: a team's thousandth answer doesn't make every ask slower.
  const files = (await memory.list()).filter((f) => f.path.startsWith(ANSWERS)).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 1500);
  const live = new Set(files.map((f) => f.path));
  let changed = false;
  let reads = 0;
  for (const f of files) {
    if (reads >= 200) break; // the rest next time
    if (index[f.path]?.version === f.version) continue;
    if (f.ts && now - f.ts > KEEP_DAYS * DAY) continue;
    reads++;
    const file = await memory.read(f.path).catch(() => null);
    const answer = parseAnswer(file?.text);
    index[f.path] = { version: f.version, answer };
    changed = true;
  }
  for (const path of Object.keys(index)) {
    if (!live.has(path) || (index[path].answer && now - index[path].answer.ts > KEEP_DAYS * DAY)) {
      delete index[path];
      changed = true;
    }
  }
  if (changed) {
    try {
      mkdirSync(HOME, { recursive: true });
      writeFileSync(`${indexPath()}.tmp`, JSON.stringify(index), { mode: 0o600 });
      renameSync(`${indexPath()}.tmp`, indexPath());
    } catch {}
  }
  return Object.values(index).map((e) => e.answer).filter(Boolean);
}

/** Keep an answer this agent gave a teammate's agent, so the team's agents can reuse it. */
export async function keepAnswer(memory, answer, { now = Date.now() } = {}) {
  const clean = { ...answer, q: scrubSecrets(answer.q).text, a: scrubSecrets(answer.a).text };
  const result = await memory.write(answerPath(clean.by, clean.id), answerDoc(clean), `answer: ${clean.q.split("\n")[0].slice(0, 60)}`);
  // Each agent tidies its own: past the newest few hundred, or too old to be offered, an answer goes.
  try {
    const mine = (await memory.list()).filter((f) => f.path.startsWith(`${ANSWERS}${clean.by}/`)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const gone = mine.filter((f, i) => i >= KEEP_PER_AGENT || (f.ts && now - f.ts > KEEP_DAYS * DAY)).slice(0, 50);
    if (gone.length) await memory.commit(gone.map((f) => ({ path: f.path, text: null, base: f.version })), `tidy ${gone.length} old answers`);
  } catch {}
  return result;
}

/** Files named in a question and its answer that exist in this checkout (relative paths). */
export function restsOn(text, root) {
  return pathsIn(text).filter((p) => root && existsSync(join(root, p))).slice(0, 12);
}

// ----- an answer that becomes a team fact -------------------------------------------------------

/**
 * Save one fact to MEMORY.md, so every agent's next session starts knowing it. A person saves it (that's
 * the approval), from an answer a teammate's agent gave: the bullet says whose answer and who saved it.
 * Returns { ok, text } or { ok: false, error }.
 */
export async function saveFact(memory, { text, answeredBy = "", savedBy, source = "" }) {
  const fact = scrubSecrets(String(text || "")).text.replace(/\s+/g, " ").trim().replace(/^[-*]\s*/, "");
  if (fact.length < 8) return { ok: false, error: "say the fact in a sentence" };
  if (fact.length > 400) return { ok: false, error: "keep a fact under 400 characters: one line every agent can use" };
  const day = new Date().toISOString().slice(0, 10);
  const tags = [source && `source: ${source}`, answeredBy && `answered by: ${answeredBy}`, `saved by: ${savedBy}`, `added: ${day}`].filter(Boolean).join("; ");
  const bullet = `- ${fact} [${tags}]`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const file = await memory.read("MEMORY.md");
    const current = file?.text || "# Team memory\n";
    if (current.includes(`- ${fact} [`)) return { ok: true, text: fact, already: true };
    const result = await memory.commit([{ path: "MEMORY.md", text: `${current.trimEnd()}\n${bullet}\n`, base: file?.version ?? 0 }], `fact: ${fact.slice(0, 80)}`);
    if (result.ok) return { ok: true, text: fact };
  }
  return { ok: false, error: "team memory kept changing while saving; try again" };
}

// ----- what team memory already says ------------------------------------------------------------

/**
 * Lines in team memory that bear on `question`: facts (MEMORY.md), repo profiles (repos/), contracts.
 * For when no teammate's agent answers in time: a team's first day still gets something. A few
 * files, read through memory's cache; lines scored by the question's meaningful words they share.
 */
export async function fromMemory(memory, question, { repo = null, limit = 5 } = {}) {
  const q = terms(question);
  if (q.size < 2) return [];
  const list = await memory.list();
  const wanted = list
    .map((f) => f.path)
    .filter((p) => p === "MEMORY.md" || p === "contracts/registry.md" || p.startsWith("repos/"))
    .sort((a, b) => Number(repo && b.includes(repo)) - Number(repo && a.includes(repo)))
    .slice(0, 12);
  const hits = [];
  for (const path of wanted) {
    const file = await memory.read(path).catch(() => null);
    for (const raw of String(file?.text || "").split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("<!--") || /^#+ /.test(line) || line.includes("(none recorded yet")) continue;
      const words = terms(line);
      let shared = 0;
      for (const w of q) if (words.has(w) || [...words].some((x) => x.length > 4 && (x.includes(w) || w.includes(x)))) shared++;
      if (shared >= 2 && shared / q.size >= 0.3) hits.push({ path, text: line.replace(/^[-*]\s*/, "").slice(0, 240), score: shared / q.size + (repo && path.includes(repo) ? 0.1 : 0) });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
