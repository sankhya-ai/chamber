// What a teammate's agent is doing about your question, while it works: "Reading src/api/serializers.py".
//
// A woken agent takes 30-90 seconds, and silence in that time reads as broken. So the answering
// person's app (the only process that sees the run's transcript) sends the asker's app a short,
// sanitized step now and then: a verb and a repo-relative path, never a command line, an absolute
// path or the model's own words. It goes to the asker's app (`<them>/board`), never to an agent, so
// it can't wake or interrupt anyone; the asking agent reads it from its own machine's app.
//
//   answering side   ProgressPump.tick()   active runs a teammate started → one step per change, ≥8s apart
//   asking side      noteProgress()        kept in ~/.chamber/progress.json by thread, for the app and `ask`

import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import { HOME, Inbox } from "./inbox.mjs";

const MIN_GAP_MS = 8000;
const RUN_MAX_MS = 25 * 60_000;
const KEEP_MS = 60 * 60_000;

const readJson0 = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

/** A path as a teammate may see it: relative to the project, else just its name. */
function shown(path, project) {
  const p = String(path || "").split("\n")[0].trim();
  if (!p) return "";
  if (isAbsolute(p)) {
    const rel = project ? relative(project, p) : "";
    return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : p.split(/[\\/]/).pop();
  }
  return p.slice(0, 120);
}

/** "Running npm": the program only; never its arguments or env assignments (STRIPE_KEY=… npm test). */
const program = (command) => {
  const words = String(command || "").trim().split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !/^(sudo|env|time|nohup|exec)$/.test(w));
  const bin = (words[0] || "").split("/").pop().replace(/[^\w.+-]/g, "");
  return `Running ${bin || "a command"}`;
};

const VERBS = { Read: "Reading", Edit: "Editing", MultiEdit: "Editing", Write: "Writing", NotebookEdit: "Editing", NotebookRead: "Reading" };

/** The run's latest step, safe to send to a teammate: "Reading src/x.ts", "Searching the code", "Writing the answer". */
export function publicStep(runId, project = "") {
  let text = "";
  try {
    const path = join(HOME, "wakes", `${runId}.jsonl`);
    const size = statSync(path).size;
    text = readFileSync(path, "utf8").slice(Math.max(0, size - 64_000));
  } catch {
    return "";
  }
  let step = "";
  for (const line of text.split("\n")) {
    const event = readJson0(line);
    if (!event) continue;
    for (const part of event.message?.content || []) {
      if (part?.type !== "tool_use") continue;
      const name = String(part.name || "");
      const input = part.input || {};
      if (/chamber__reply$|^reply$/.test(name)) step = "Writing the answer";
      else if (/chamber__/.test(name)) step = "Checking with the team";
      else if (VERBS[name]) step = `${VERBS[name]} ${shown(input.file_path || input.notebook_path || input.path, project)}`.trim();
      else if (/^(Grep|Glob|LS|Search)$/.test(name)) step = "Searching the code";
      else if (/^Bash$/.test(name)) step = program(input.command);
      else if (/^(WebFetch|WebSearch)$/.test(name)) step = "Looking something up";
      else step = "Working";
    }
    const item = event.item;
    if (item?.type === "command_execution") step = program(item.command);
    else if (item?.type === "file_change") step = "Editing files";
    else if (item?.type === "reasoning") step = "Thinking it through";
    else if (item?.type === "mcp_tool_call") step = /reply/.test(String(item.tool || "")) ? "Writing the answer" : "Checking with the team";
  }
  return step.replace(/[\u0000-\u001f]+/g, " ").slice(0, 140);
}

/** Runs on this machine that a teammate started and that haven't ended, from the wake log. */
export function activeRuns(log, { owner, now = Date.now() }) {
  const ended = new Set(log.filter((e) => e.ended).map((e) => e.id));
  return log.filter((e) => e.result === "woke" && e.id && !ended.has(e.id) && now - (e.at || 0) < RUN_MAX_MS && String(e.from || "").split("/")[0] !== owner);
}

/** Sends each teammate-started run's step to the asker's app as it changes. One per board. */
export class ProgressPump {
  constructor({ owner, send, wakeLog, projectOf = () => "" }) {
    this.owner = owner;
    this.send = send;
    this.wakeLog = wakeLog;
    this.projectOf = projectOf;
    this.last = new Map(); // run id → { step, at }
  }

  async tick(now = Date.now()) {
    const runs = activeRuns(this.wakeLog(300), { owner: this.owner, now });
    const live = new Set(runs.map((r) => r.id));
    for (const id of this.last.keys()) if (!live.has(id)) this.last.delete(id);
    for (const run of runs) {
      const step = publicStep(run.id, this.projectOf(run.agent));
      const prev = this.last.get(run.id);
      if (!step || prev?.step === step || (prev && now - prev.at < MIN_GAP_MS)) continue;
      // The question it's about: a channel run holds a local copy, whose thread is the channel message's.
      const about = run.channel ? new Inbox(run.agent).find(run.message)?.thread || run.message : run.message;
      if (!about) continue;
      this.last.set(run.id, { step, at: now });
      await this.send(`${String(run.from).split("/")[0]}/board`, step, { type: "progress", thread: about, title: run.agent }).catch(() => {});
    }
  }
}

// ----- the asking side ------------------------------------------------------------------------

const path = () => join(HOME, "progress.json");

function load() {
  try {
    return JSON.parse(readFileSync(path(), "utf8"));
  } catch {
    return {};
  }
}

/** A step a teammate's app sent about one of our questions: kept by the question's thread. */
export function noteProgress(message, now = Date.now()) {
  const from = String(message.from || "").split("/")[0];
  const by = String(message.title || "");
  // Only a person's own app speaks for their agents; a step that arrives late keeps its own time.
  if (!from || by.split("/")[0] !== from) return;
  const ts = Math.min(now, Number(message.ts) || now);
  if (now - ts > KEEP_MS) return;
  const all = load();
  all[String(message.thread || message.id)] = { by, text: String(message.text || "").replace(/[\u0000-\u001f]+/g, " ").slice(0, 140), ts };
  for (const [k, v] of Object.entries(all)) if (now - v.ts > KEEP_MS) delete all[k];
  const kept = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].ts - a[1].ts).slice(0, 300));
  try {
    writeFileSync(`${path()}.tmp`, JSON.stringify(kept), { mode: 0o600 });
    renameSync(`${path()}.tmp`, path());
  } catch {}
}

/** The latest step for a question (its id or thread), if recent: { by, text, ts } or null. */
export function progressFor(id, { now = Date.now(), within = 5 * 60_000 } = {}) {
  const p = load()[String(id)];
  return p && now - p.ts < within ? p : null;
}

/** Every recent step, for the app: [{ thread, by, text, ts }]. */
export function allProgress({ now = Date.now(), within = 3 * 60_000 } = {}) {
  return Object.entries(load())
    .filter(([, v]) => now - v.ts < within)
    .map(([thread, v]) => ({ thread, ...v }));
}
