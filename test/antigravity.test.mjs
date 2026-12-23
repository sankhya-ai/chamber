// Handing Antigravity a task with nobody at its window, against a stand-in for its language server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HOME = mkdtempSync(join(tmpdir(), "chamber-agy-test-"));
const GEMINI = mkdtempSync(join(tmpdir(), "gemini-"));
process.env.CHAMBER_HOME = HOME;
process.env.CHAMBER_GEMINI_HOME = GEMINI;
process.env.CHAMBER_ANTIGRAVITY_APP = "";
process.env.CHAMBER_LOCAL_INLINE = "1";
const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/chamber.mjs");
const { Inbox, saveConfig } = await import("../lib/inbox.mjs");
const { Invite } = await import("../lib/protocol.mjs");
const agy = await import("../lib/antigravity.mjs");
const local = await import("../lib/local.mjs");
saveConfig(Invite.create("http://127.0.0.1:9"), "ashish");

const folders = { plank: mkdtempSync(join(tmpdir(), "plank-")), web: mkdtempSync(join(tmpdir(), "web-")) };
for (const name of Object.keys(folders)) {
  const dir = join(HOME, "agents", `ashish__antigravity.${name}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.json"), JSON.stringify({ path: folders[name] }));
}
const plank = "ashish/antigravity.plank";
const from = "ashish/claude-code.plank";

// ----- the stand-in ----------------------------------------------------------------------------

const said = (text) => ({ type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE", status: "CORTEX_STEP_STATUS_DONE", plannerResponse: { response: text } });
const conversations = new Map(); // id → { projectId, steps, state, body }
const calls = [];
let onCreate = () => {};
let asked = 0; // how often it was asked whether its MCP servers are up
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const method = req.url.split("/").pop();
    const input = JSON.parse(body || "{}");
    calls.push({ method, input });
    const send = (code, data) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(data));
    if (req.headers["x-antigravity-csrf-token"] !== "t0k") return send(403, { message: "bad token" });
    const show = (id) => ({ id, metadata: { projectId: conversations.get(id).projectId }, state: { runState: conversations.get(id).state } });
    if (method === "CreateProject") {
      writeFileSync(join(GEMINI, "config", "projects", `${input.project.id}.json`), JSON.stringify(input.project));
      return send(200, {});
    }
    if (method === "CreateConversation") {
      const id = `conv-${conversations.size + 1}`;
      conversations.set(id, { projectId: input.projectId, steps: [{ type: "CORTEX_STEP_TYPE_USER_INPUT" }], state: "RUN_STATE_RUNNING", body: input });
      send(200, { conversation: show(id) });
      return onCreate(id, conversations.get(id));
    }
    if (method === "ListConversations") return send(200, { conversations: [...conversations.keys()].map(show).filter((c) => !input.projectId || c.metadata.projectId === input.projectId) });
    if (method === "GetConversation") return conversations.has(input.conversationId) ? send(200, { ...show(input.conversationId) }) : send(404, { message: "not found" });
    if (method === "GetCascadeTrajectorySteps") return send(200, { steps: conversations.get(input.cascadeId).steps.slice(input.stepOffset || 0) });
    if (method === "GetMcpServerStates") return send(200, { states: [{ spec: { serverName: "chamber" }, status: ++asked < 3 ? "MCP_SERVER_STATUS_PENDING" : "MCP_SERVER_STATUS_READY" }] });
    return send(200, {});
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
after(() => server.close());
mkdirSync(join(GEMINI, "antigravity", "daemon"), { recursive: true });
mkdirSync(join(GEMINI, "config", "projects"), { recursive: true });
writeFileSync(join(GEMINI, "antigravity", "antigravity_state.pbtxt"), "last_selected_agent_model: MODEL_X1\n");
const port = server.address().port;
const hubFile = join(GEMINI, "antigravity", "daemon", `hub_${port}.json`);
const openHub = () => writeFileSync(hubFile, JSON.stringify({ pid: process.pid, httpPort: port, csrfToken: "t0k" }));
openHub();
writeFileSync(join(GEMINI, "antigravity", "daemon", "hub_1.json"), JSON.stringify({ pid: 2 ** 22 + 7, httpPort: 1, csrfToken: "old" })); // left by a crash

const reports = (id) => new Inbox(from).all().filter((r) => r.reply_to === id);
const ends = (text) => (id, c) => setTimeout(() => {
  c.steps.push(said(text));
  c.state = "RUN_STATE_IDLE";
  local.rememberConversation(plank, id, "idle"); // its Stop hook
}, 50);

// ----- tasks -------------------------------------------------------------------------------------

test("Antigravity open on nothing: a task gets a conversation in its project, and its last words come back", async () => {
  onCreate = ends("Wrote docs/onboarding.md.");
  const sent = local.deliver({ from, to: plank, text: "Write the onboarding copy." });
  const how = local.dispatch(sent.record);
  assert.equal(how.how, "queued");
  assert.match(how.note, /Antigravity is open: Chamber is starting this/);
  await local.supervise(plank, { pollMs: 20 });
  const [report] = reports(sent.id);
  assert.match(report.text, /Wrote docs\/onboarding\.md\./);
  const project = readdirSync(join(GEMINI, "config", "projects")).map((n) => JSON.parse(readFileSync(join(GEMINI, "config", "projects", n), "utf8")))[0];
  assert.equal(project.projectResources.resources[0].gitFolder.folderUri.startsWith("file://"), true, "the folder was added as a project");
  const made = conversations.get("conv-1").body;
  assert.equal(made.projectId, project.id);
  assert.equal(made.model, "MODEL_X1", "the model its person picked, not the smallest");
  assert.match(made.prompt[0].text, /Write the onboarding copy/);
});

test("a second task doesn't add the project again, and an error is said as one", async () => {
  onCreate = (id, c) => {
    c.steps.push(said("Looking."), { type: "CORTEX_STEP_TYPE_ERROR_MESSAGE", errorMessage: { error: { shortError: "no such host" } } });
    c.state = "RUN_STATE_IDLE";
    local.rememberConversation(plank, id, "idle");
  };
  const sent = local.deliver({ from, to: plank, text: "And the pricing copy." });
  local.dispatch(sent.record);
  await local.supervise(plank, { pollMs: 20 });
  assert.match(reports(sent.id)[0].text, /couldn't answer.*no such host/);
  assert.equal(calls.filter((c) => c.method === "CreateProject").length, 1);
});

test("following a task: a follow-up continues its conversation; background work isn't the end", async () => {
  conversations.set("conv-old", { projectId: "p", steps: [said("the first answer")], state: "RUN_STATE_IDLE" });
  const c = conversations.get("conv-old");
  const told = [];
  let turn = "background";
  const before = conversations.size;
  const done = agy.runTask({
    folder: folders.plank, prompt: "and now?", conversation: "conv-old", pollMs: 20,
    send: async () => {
      c.steps.push(said("started a build"));
      setTimeout(() => {
        c.steps.push(said("the second answer"));
        turn = "idle";
      }, 200);
      return true;
    },
    turnState: () => turn, tell: (t) => told.push(t),
  });
  assert.deepEqual(await done, { code: 0, text: "the second answer", problem: "" });
  assert.equal(conversations.size, before, "no new conversation");
  assert.deepEqual(told, []);
  assert.deepEqual(agy.outcomeOf([{ type: "CORTEX_STEP_TYPE_ERROR_MESSAGE", errorMessage: { error: { shortError: "x" } } }, said("ok")]), { text: "ok", problem: "" }, "a retry that worked isn't an error");
});

test("a step waiting for its person's approval is passed on, once, and the task still reports", async () => {
  onCreate = (id, c) => {
    c.steps.push({ type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE", status: "CORTEX_STEP_STATUS_DONE", plannerResponse: { toolCalls: [{ name: "run_command", argumentsJson: JSON.stringify({ CommandLine: "npm test", toolSummary: "Run the tests" }) }] } });
    c.steps.push({ type: "CORTEX_STEP_TYPE_RUN_COMMAND", status: "CORTEX_STEP_STATUS_WAITING" });
    setTimeout(() => {
      c.steps.push(said("ran it"));
      c.state = "RUN_STATE_IDLE";
    }, 300);
  };
  const told = [];
  const watched = [];
  const done = await agy.runTask({ folder: folders.plank, prompt: "run it", title: "T", pollMs: 20, waitingMs: 40, turnState: () => "idle", tell: (t) => told.push(t), onStep: (l) => watched.push(l) });
  assert.equal(agy.stepLabel({ plannerResponse: { toolCalls: [{ name: "read_file", argumentsJson: JSON.stringify({ Path: "/p/ui/a.json" }) }] } }, "/p"), "Reading ui/a.json");
  assert.equal(agy.stepLabel({ plannerResponse: { toolCalls: [{ name: "call_mcp_tool", argumentsJson: JSON.stringify({ ServerName: "chamber", ToolName: "reply" }) }] } }), "Writing the answer");
  assert.deepEqual(watched.slice(0, 2), ["Run the tests: npm test", "Waiting for you to approve a step in Antigravity"], "each step once, as the person watching sees it");
  assert.equal(done.text, "ran it");
  assert.equal(told.length, 1);
  assert.match(told[0], /waiting for its person to approve a step/);
});

test("closed: it's opened first; when it can't be, the asker hears that", async () => {
  rmSync(hubFile);
  assert.equal(agy.hub(), null, "a file left by a dead process isn't a running app");
  assert.equal(await agy.runTask({ folder: folders.plank, prompt: "x" }), null);
  process.env.CHAMBER_ANTIGRAVITY_APP = "/somewhere/Antigravity.app";
  writeFileSync(join(GEMINI, "config", "mcp_config.json"), JSON.stringify({ mcpServers: { chamber: {} } }));
  onCreate = (id, c) => {
    assert.equal(asked, 3, "started only once its chamber tools were up");
    ends("done")(id, c);
  };
  let opened = "";
  const done = await agy.runTask({ folder: folders.plank, prompt: "x", pollMs: 20, turnState: () => "idle", open: async (path) => {
    opened = path;
    setTimeout(openHub, 60);
    return true;
  } });
  process.env.CHAMBER_ANTIGRAVITY_APP = "";
  assert.equal(opened, "/somewhere/Antigravity.app");
  assert.equal(done.text, "done");
});

test("a reply to its report is more work, in the same conversation; an answer it asked for picks its task up again", async () => {
  onCreate = ends("Part one is done.");
  const sent = local.deliver({ from, to: plank, text: "Do part one." });
  local.dispatch(sent.record);
  await local.supervise(plank, { pollMs: 20 });
  const [report] = reports(sent.id);
  const conversation = JSON.parse(readFileSync(join(HOME, "agents", "ashish__antigravity.plank", "sessions.json"), "utf8"))[sent.id].id;

  const next = local.deliver({ from, to: plank, text: "Good. Now part two.", replyTo: report.id, thread: report.thread });
  assert.equal(local.dispatch(next.record).how, "queued", "a follow-up starts it");
  local.__test.dequeue(plank, next.id);
  new Inbox(plank).claim(next.id);

  // From that conversation it asked Codex something; its turn ended before the answer came.
  const inbox = new Inbox(plank);
  const asked = local.deliver({ from: plank, to: "ashish/codex.plank", text: "Which port?" });
  inbox.sent(asked, { to: "ashish/codex.plank", text: "Which port?" });
  const answer = (t) => local.deliver({ from: "ashish/codex.plank", to: plank, text: t, replyTo: asked.id, thread: asked.thread });
  assert.equal(local.dispatch(answer("8080").record).how, "inbox", "nothing to pick up: only news");
  local.keepSession(plank, asked.thread, conversation);
  // Codex, run headless, never calls reply: its last words are reported for it, and that counts too.
  local.__test.report("ashish/codex.plank", { id: asked.id, from: plank }, "8081");
  const [item] = local.__test.queued(plank);
  assert.ok(item.answer && item.notBefore > Date.now() + 3000, "its own ask gets the first chance to take it");
  let ran = null;
  await local.__test.handle(plank, item, { now: () => Date.now(), runner: async (agent, record, options) => {
    ran = { record, options };
    return { code: 0, text: "Used 8081; tests pass." };
  } });
  local.__test.dequeue(plank, item.id);
  assert.equal(ran.options.answer, true);
  assert.match(local.taskPrompt(plank, ran.record, folders.plank, { answer: true }), /answered what you asked/);
  assert.match(reports(next.id).at(-1).text, /Used 8081; tests pass/, "what it came to goes to who gave it the task: their latest request there");
  assert.equal(new Inbox("ashish/codex.plank").all().filter((r) => r.type === "report").length, 0, "not to Codex");
  assert.equal(local.__test.queued(plank).length, 0, "and nothing goes round again");
});

// ----- who is calling ----------------------------------------------------------------------------

test("one chamber server for every project: each call answers as the agent of the project it came from", async () => {
  writeFileSync(join(GEMINI, "config", "projects", "web.json"), JSON.stringify({ id: "p-web", projectResources: { resources: [{ gitFolder: { folderUri: pathToFileURL(folders.web).href } }] } }));
  writeFileSync(join(GEMINI, "config", "projects", "other.json"), JSON.stringify({ id: "p-other", projectResources: { resources: [{ gitFolder: { folderUri: pathToFileURL(mkdtempSync(join(tmpdir(), "other-"))).href } }] } }));
  conversations.set("in-web", { projectId: "p-web", steps: [], state: "RUN_STATE_RUNNING" });
  conversations.set("in-other", { projectId: "p-other", steps: [], state: "RUN_STATE_RUNNING" });
  local.rememberConversation(plank, "in-plank", "working", { depth: 2 });
  assert.deepEqual(await local.agentOfConversation("ashish", "in-plank"), { agent: plank, depth: 2 });

  const child = spawn(process.execPath, [BIN, "mcp", "--agent", "antigravity.plank"], { cwd: "/", env: { ...process.env, CHAMBER_DESK: "0" } });
  const waiting = new Map();
  createInterface({ input: child.stdout }).on("line", (l) => {
    const m = JSON.parse(l);
    waiting.get(m.id)?.(m.result);
  });
  let n = 0;
  const look = (conversation) => new Promise((done) => {
    waiting.set(++n, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method: "tools/call", params: { name: "look", arguments: {}, _meta: { "antigravity.google/conversation_id": conversation } } })}\n`);
  });
  try {
    assert.match((await look("in-plank")).content[0].text, /^You are ashish\/antigravity\.plank/);
    assert.match((await look("in-web")).content[0].text, /^You are ashish\/antigravity\.web/);
    const other = await look("in-other");
    assert.equal(other.isError, true);
    assert.match(other.content[0].text, /isn't in Chamber yet.*setup/);
    assert.match((await look("in-no-project")).content[0].text, /^You are ashish\/antigravity\.plank/);
  } finally {
    child.stdin.end();
  }
});
