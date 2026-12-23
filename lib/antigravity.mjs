// Antigravity, driven from outside it: start a task in one of its projects and hear how it ended,
// with nobody at its window.
//
// While it runs, Antigravity's language server says where it is in a file only you can read
// (~/.gemini/antigravity/daemon/hub_<port>.json: pid, port, token), and serves its documented
// ConversationService there. Chamber uses that to open a conversation in the agent's project with
// the task as its prompt, then follows it until it stops. Closed: Chamber opens the app first, in
// the background. A folder Antigravity doesn't have as a project yet is added as one.
//
// Antigravity runs one chamber server for all its projects (its mcp_config.json is global), and
// names the conversation in every tool call: folderOf() says which project that call is from.

import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MINUTE = 60_000;
const CONVERSATIONS = "product.v1.ConversationService";
const SERVER = "exa.language_server_pb.LanguageServerService"; // projects and steps: not documented, so never relied on alone
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Antigravity's folders. CHAMBER_GEMINI_HOME moves them. A Chamber in a home of its own through the
 * environment (tests, a trial) gets none: it must never set up or open its person's real Antigravity.
 */
const sandboxed = () => Boolean(process.env.CHAMBER_HOME) && !process.env.CHAMBER_GEMINI_HOME;
const gemini = () => process.env.CHAMBER_GEMINI_HOME || (sandboxed() ? join(process.env.CHAMBER_HOME, "gemini") : join(homedir(), ".gemini"));
export const globalMcpConfig = () => join(gemini(), "config", "mcp_config.json");

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

// ----- is it running, and where ---------------------------------------------------------------

/** Whether `pid` is still Antigravity's language server: a crash leaves its file behind, and pids get reused. */
const seen = new Map(); // pid → { at, ok }
function isServer(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code !== "EPERM") return false;
  }
  if (process.platform === "win32" || process.env.CHAMBER_GEMINI_HOME) return true;
  const known = seen.get(pid);
  if (known && Date.now() - known.at < MINUTE) return known.ok;
  let ok = false;
  try {
    ok = /language_server|antigravity/i.test(String(execFileSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8", timeout: 2000 })));
  } catch {}
  seen.set(pid, { at: Date.now(), ok });
  return ok;
}

/** The running Antigravity: { address, token }, or null when it's closed. */
export function hub() {
  const dir = join(gemini(), "antigravity", "daemon");
  let files = [];
  try {
    files = readdirSync(dir).filter((n) => /^hub_\d+\.json$/.test(n)).map((n) => join(dir, n));
  } catch {
    return null;
  }
  const age = (path) => {
    try {
      return statSync(path).mtimeMs;
    } catch {
      return 0;
    }
  };
  for (const path of files.sort((a, b) => age(b) - age(a))) {
    const info = readJson(path);
    if (info?.httpPort && info.csrfToken && info.pid && isServer(info.pid)) return { address: `127.0.0.1:${info.httpPort}`, token: info.csrfToken };
  }
  return null;
}

/** Where the app is on this machine, or null. */
export function appPath() {
  if (process.env.CHAMBER_ANTIGRAVITY_APP !== undefined) return process.env.CHAMBER_ANTIGRAVITY_APP || null;
  if (process.platform !== "darwin" || sandboxed() || process.env.CHAMBER_GEMINI_HOME) return null; // elsewhere Chamber uses it when it's open, and can't open it
  return ["/Applications/Antigravity.app", join(homedir(), "Applications", "Antigravity.app")].find((p) => existsSync(p)) || null;
}

/** Whether Chamber can give Antigravity a task here: it's open, or it can be opened. */
export const reachable = () => Boolean(hub() || appPath());

const openApp = (path) => new Promise((done) => execFile("open", ["-g", "-a", path], { timeout: 20_000 }, (error) => done(!error)));

/** The running Antigravity, opened in the background if it was closed; null if it can't be. */
async function ensureHub({ open = openApp, waitMs = 90_000, pollMs = 1000 } = {}) {
  const running = hub();
  if (running) return running;
  const app = appPath();
  if (!app || !(await open(app))) return null;
  for (const end = Date.now() + waitMs; Date.now() < end; ) {
    await sleep(pollMs);
    const now = hub();
    if (now && (await call(now, `${CONVERSATIONS}/ListConversations`, { pageSize: 1 }).then(() => true, () => false))) {
      await toolsReady(now, { pollMs });
      return now;
    }
  }
  return null;
}

/**
 * Just opened, it takes conversations a moment before its MCP servers are up, and one started then
 * never gets their tools: wait for the chamber one it's set up with (a while at most).
 */
async function toolsReady(at, { waitMs = 20_000, pollMs = 1000 } = {}) {
  if (!readJson(globalMcpConfig())?.mcpServers?.chamber) return;
  for (const end = Date.now() + waitMs; Date.now() < end; await sleep(pollMs)) {
    try {
      const { states = [] } = await call(at, `${SERVER}/GetMcpServerStates`, {}, { timeout: 5000 });
      const status = states.find((s) => s.spec?.serverName === "chamber")?.status;
      if (status && status !== "MCP_SERVER_STATUS_PENDING") return; // ready, or failed: no use waiting on
    } catch {
      return; // it doesn't say: go on without
    }
  }
}

async function call(at, method, body, { timeout = 30_000 } = {}) {
  const response = await fetch(`http://${at.address}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", "connect-protocol-version": "1", "x-antigravity-csrf-token": at.token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || `Antigravity answered ${response.status}`);
  return data;
}

// ----- its projects ---------------------------------------------------------------------------

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/** Antigravity's projects on disk: [{ id, folders }]. */
function projects() {
  const dir = join(gemini(), "config", "projects");
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {}
  return names.map((n) => readJson(join(dir, n))).filter((p) => p?.id).map((p) => ({
    id: p.id,
    folders: (p.projectResources?.resources || []).flatMap((r) => {
      try {
        const uri = Object.values(r).find((v) => v?.folderUri)?.folderUri;
        return uri ? [real(fileURLToPath(uri))] : [];
      } catch {
        return [];
      }
    }),
  }));
}

const projectFor = (folder) => projects().find((p) => p.folders.includes(real(folder)))?.id || null;

function defaultBranch(folder) {
  try {
    return String(execFileSync("git", ["-C", folder, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] })).trim().replace(/^origin\//, "");
  } catch {
    return "";
  }
}

async function ensureProject(at, folder) {
  const known = projectFor(folder);
  if (known) return known;
  const id = randomUUID();
  const gitFolder = { folderUri: pathToFileURL(real(folder)).href, ...(defaultBranch(folder) ? { defaultBranch: defaultBranch(folder) } : {}) };
  await call(at, `${SERVER}/CreateProject`, { project: { id, name: basename(folder), projectResources: { resources: [{ gitFolder }] } } });
  // It drops fields it doesn't know without a word: a project with no folder would run the task nowhere.
  if (projectFor(folder) !== id) throw new Error(`Antigravity didn't take ${folder} as a project; open it there once`);
  return id;
}

/** The project folder a conversation works in, or null (outside any project, or it can't be told). */
export async function folderOf(conversationId) {
  const at = hub();
  if (!at || !conversationId) return null;
  try {
    const found = await call(at, `${CONVERSATIONS}/GetConversation`, { conversationId }, { timeout: 5000 });
    return projects().find((p) => p.id === found.metadata?.projectId)?.folders[0] || null;
  } catch {
    return null;
  }
}

/** Whether a conversation in `folder` is running right now; null when that can't be told. */
export async function busy(folder) {
  const at = hub();
  const projectId = projectFor(folder);
  if (!at || !projectId) return false;
  try {
    const { conversations = [] } = await call(at, `${CONVERSATIONS}/ListConversations`, { projectId, pageSize: 50 }, { timeout: 10_000 });
    return conversations.some((c) => c.state?.runState === "RUN_STATE_RUNNING");
  } catch {
    return null;
  }
}

/** Have the running Antigravity read its MCP settings again, so nobody has to press Refresh. */
export async function refreshMcp() {
  const at = hub();
  if (!at) return false;
  return call(at, `${SERVER}/RefreshMcpServers`, {}).then(() => true, () => false);
}

/** The model its person last picked. Without one a new conversation gets the smallest tier. */
function pickedModel() {
  try {
    return /^last_selected_agent_model:\s*"?([\w.-]+)"?/m.exec(readFileSync(join(gemini(), "antigravity", "antigravity_state.pbtxt"), "utf8"))?.[1] || "";
  } catch {
    return "";
  }
}

// ----- a task, start to finish ----------------------------------------------------------------

const steps = async (at, id, offset = 0) => (await call(at, `${SERVER}/GetCascadeTrajectorySteps`, { cascadeId: id, ...(offset ? { stepOffset: offset } : {}) }, { timeout: 60_000 })).steps || [];

/** What a stretch of steps came to: its last words, or the error it ended on. */
export function outcomeOf(list) {
  let text = "";
  let problem = "";
  for (const step of list || []) {
    const said = step.plannerResponse?.response;
    if (said) text = said;
    if (step.type === "CORTEX_STEP_TYPE_ERROR_MESSAGE") {
      const error = step.errorMessage?.error || {};
      problem = String(error.shortError || error.userErrorMessage || step.errorMessage?.userMessage || "error").replace(/\s+/g, " ").slice(0, 200);
    } else if (step.type === "CORTEX_STEP_TYPE_PLANNER_RESPONSE") problem = ""; // it retried and went on
  }
  return problem ? { text: "", problem } : { text, problem: "" };
}

/** What a step is, in a few words for the person watching: its own summary of a tool call, or what it said. */
const DOING = { read_file: "Reading", view_file: "Reading", write_to_file: "Writing", replace_file_content: "Editing", multi_replace_file_content: "Editing", edit_file: "Editing", run_command: "Running", list_dir: "Looking in", grep_search: "Searching for", find_by_name: "Looking for", search_web: "Searching the web for", read_url_content: "Reading" };

export function stepLabel(step, folder = "") {
  const call = step?.plannerResponse?.toolCalls?.at(-1);
  if (call) {
    let input = {};
    try {
      input = JSON.parse(call.argumentsJson || "{}");
    } catch {}
    if (call.name === "call_mcp_tool") {
      if (input.ServerName !== "chamber") return `Using ${input.ServerName || "a tool"}`;
      return { reply: "Writing the answer", ask: `Asking ${input.Arguments?.to || "another agent"}` }[input.ToolName] || "Checking with the team";
    }
    let target = String(input.CommandLine || input.AbsolutePath || input.TargetFile || input.Path || input.DirectoryPath || input.Query || input.query || "").split("\n")[0];
    if (folder && target.startsWith(`${folder}/`)) target = target.slice(folder.length + 1);
    const summary = input.toolSummary || input.toolAction;
    if (summary) return `${summary}${target ? `: ${target}` : ""}`.trim().slice(0, 120);
    const name = String(call.name || "a step").replace(/_/g, " ");
    return `${DOING[call.name] || name[0].toUpperCase() + name.slice(1)}${target ? ` ${target}` : ""}`.slice(0, 120);
  }
  return String(step?.plannerResponse?.response || "").trim().split("\n")[0].slice(0, 120);
}

/**
 * Give Antigravity `prompt` in `folder` and wait for it to finish: { code, text, problem }, or null
 * when it isn't open and can't be opened. `conversation` continues one it had before; `send(at, id,
 * prompt)` is how (its agentapi). `started(id, { resumed })` hears the conversation; `turnState(id)` is what the
 * hooks last saw there ("working", "background", "idle" or ""); `onStep(label)` hears
 * each step it takes, and `phase("connecting", …)` / `phase("thinking")` where it is before that; `tell(text)` passes news on to whoever asked while it works.
 */
export async function runTask({ folder, prompt, title = "", conversation = null, send = null, started = () => {}, turnState = () => "", tell = () => {}, onStep = () => {}, phase = () => {}, maxMs = 6 * 60 * MINUTE, noteMs = 30 * MINUTE, pollMs = 3000, settleMs = 20_000, waitingMs = 20_000, open }) {
  phase("connecting", hub() ? "Connecting to Antigravity" : "Opening Antigravity");
  const at = await ensureHub({ open, pollMs: Math.min(pollMs, 1000) });
  if (!at) return null;
  let id = null;
  let base = 0;
  if (conversation && send) {
    try {
      await call(at, `${CONVERSATIONS}/GetConversation`, { conversationId: conversation });
      base = (await steps(at, conversation)).length;
      started(conversation, { resumed: true }); // before it runs: its first tool call may ask who it is
      if (await send(at, conversation, prompt)) id = conversation;
    } catch {} // deleted, or it won't take it: a new one
  }
  if (!id) {
    base = 0;
    const projectId = await ensureProject(at, folder);
    const model = pickedModel();
    const made = await call(at, `${CONVERSATIONS}/CreateConversation`, { projectId, title: title || "Task from Chamber", tags: ["chamber"], ...(model ? { model } : {}), prompt: [{ text: prompt }] });
    id = made.conversation?.id;
    if (!id) throw new Error("Antigravity didn't start a conversation");
    started(id, { resumed: false });
  }
  phase("thinking");
  const began = Date.now();
  let idleSince = 0;
  let lost = 0;
  let toldLong = false;
  let toldWaiting = false;
  let waitingSince = 0;
  let watched = base; // steps already looked at
  let lastLabel = "";
  while (Date.now() - began < maxMs) {
    await sleep(pollMs);
    let state;
    try {
      state = (await call(at, `${CONVERSATIONS}/GetConversation`, { conversationId: id })).state?.runState;
      lost = 0;
    } catch (error) {
      if (!lost) lost = Date.now();
      if (!hub() || Date.now() - lost > MINUTE) return { code: -1, text: "", problem: `Antigravity was closed (or stopped answering) before it finished. The conversation "${title}" is in its list.` };
      continue;
    }
    const now = Date.now();
    if (state === "RUN_STATE_IDLE") {
      idleSince ||= now;
      const turn = turnState(id);
      // Idle with a command of its own still running in the background: it carries on when that ends.
      if (turn === "background") continue;
      // The hooks saw the turn end, or (no hooks, a cancelled turn) it has stayed idle a while.
      if (turn !== "idle" && now - idleSince < settleMs) continue;
      let list = [];
      try {
        list = await steps(at, id, base);
      } catch {
        return { code: 0, text: `Finished; its answer is in its Antigravity conversation "${title}".`, problem: "" };
      }
      // A follow-up it hasn't picked up yet: only what was there before.
      if (!list.some((s) => /PLANNER_RESPONSE|ERROR_MESSAGE/.test(s.type)) && now - idleSince < MINUTE) continue;
      const { text, problem } = outcomeOf(list);
      return problem ? { code: 1, text: "", problem: `it couldn't answer: its run ended in an error (${problem}).` } : { code: 0, text, problem: "" };
    }
    idleSince = 0;
    // The newest step can still be filling in: look at it again next time.
    const fresh = await steps(at, id, watched).catch(() => []);
    watched += Math.max(0, fresh.length - 1);
    for (const label of fresh.map((step) => stepLabel(step, folder))) {
      if (!label || label === lastLabel) continue;
      lastLabel = label;
      onStep(label);
    }
    if (fresh.length) waitingSince = fresh.at(-1).status === "CORTEX_STEP_STATUS_WAITING" ? waitingSince || now : 0;
    if (waitingSince && !toldWaiting && now - waitingSince > waitingMs) {
      toldWaiting = true;
      onStep("Waiting for you to approve a step in Antigravity");
      tell(`is waiting for its person to approve a step in Antigravity (conversation "${title}"). It carries on, and reports, once they do.`);
    }
    if (!toldLong && now - began > noteMs) {
      toldLong = true;
      tell(`is still working on this after ${Math.round(noteMs / MINUTE)} minutes. Its report comes when it's done.`);
    }
  }
  return { code: -1, text: "", problem: `it is still working after ${Math.round(maxMs / MINUTE / 60)} hours; look at its Antigravity conversation "${title}".` };
}
