// Your own agents on one machine: messages and tasks between them with no relay at all.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOME = mkdtempSync(join(tmpdir(), "chamber-local-test-"));
process.env.CHAMBER_HOME = HOME;
process.env.CHAMBER_LOCAL_INLINE = "1"; // this process drives the supervisor itself
const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/chamber.mjs");
const { Inbox, saveConfig } = await import("../lib/inbox.mjs");
const { Invite } = await import("../lib/protocol.mjs");
const local = await import("../lib/local.mjs");
const { deliver, dispatch, finalText, resolveLocal, supervise, waitForReply } = local;

// A relay nobody runs: nothing here may need it.
saveConfig(Invite.create("http://127.0.0.1:9"), "ashish");
const projects = { plank: mkdtempSync(join(tmpdir(), "plank-")), root: mkdtempSync(join(tmpdir(), "root-")) };
const setUp = (name, project) => {
  const dir = join(HOME, "agents", `ashish__${name}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.json"), JSON.stringify({ path: project }));
};
for (const name of ["claude-code.plank", "codex.plank", "antigravity.plank", "cursor.plank"]) setUp(name, projects.plank);
setUp("codex.root", projects.root);

/** Pretend `agent` has an open session (a live process that isn't this one) whose last hook event was `t`. */
function open(agent, t = "stop") {
  const dir = join(HOME, "local", "presence");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${agent.replace("/", "__")}__${process.ppid}.json`);
  writeFileSync(path, JSON.stringify({ agent, pid: process.ppid, since: Date.now(), primary: true }));
  writeFileSync(join(HOME, "agents", agent.replace("/", "__"), "activity.jsonl"), JSON.stringify({ t, ts: Date.now() - 10_000 }) + "\n");
  return () => writeFileSync(path, "{}");
}

/** A CLI that "runs" by calling `act(argv, stdin)` and printing what it returns. */
function fakeSpawn(act) {
  const calls = [];
  const spawnImpl = (bin, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => {};
    let input = "";
    child.stdin.on("data", (d) => (input += d));
    child.stdin.on("finish", async () => {
      calls.push({ bin, args, options, input });
      const out = await act(args, input, options);
      child.stdout.end(out || "");
      setImmediate(() => child.emit("close", 0));
    });
    return child;
  };
  return { spawnImpl, calls };
}

test("a kind or a name reaches your own agent here; teammates, people and channels don't", () => {
  const from = "ashish/claude-code.plank";
  assert.equal(resolveLocal("codex", { from, cwd: projects.plank }), "ashish/codex.plank");
  assert.equal(resolveLocal("codex", { from, cwd: projects.root }), "ashish/codex.root");
  assert.equal(resolveLocal("codex.root", { from }), "ashish/codex.root");
  assert.equal(resolveLocal("agy", { from, cwd: projects.plank }), "ashish/antigravity.plank");
  assert.equal(resolveLocal("ashish/cursor.plank", { from }), "ashish/cursor.plank");
  assert.equal(resolveLocal("claude", { from }), null, "not itself");
  assert.equal(resolveLocal("nitin/codex.plank", { from }), null, "a teammate's agent: the relay");
  assert.equal(resolveLocal("ashish/codex.laptop", { from }), null, "yours, but not set up here: the relay");
  assert.equal(resolveLocal("@ashish", { from }), null);
  assert.equal(resolveLocal("#backend", { from }), null);
  assert.equal(resolveLocal("nitin", { from }), null, "a person");
});

test("a message goes into the other agent's inbox and its answer comes back, with no relay", async () => {
  const asker = new Inbox("ashish/claude-code.plank");
  const sent = deliver({ from: "ashish/claude-code.plank", to: "ashish/codex.root", text: "Which port? token=sk-live-abcdefghijklmnop1234" });
  const got = new Inbox("ashish/codex.root").find(sent.id);
  assert.equal(got.local, true);
  assert.equal(got.from, "ashish/claude-code.plank");
  assert.doesNotMatch(got.text, /sk-live-abcdefghijklmnop1234/, "secrets never leave in a message, here either");
  setTimeout(() => deliver({ from: "ashish/codex.root", to: "ashish/claude-code.plank", text: "8080", replyTo: sent.id, thread: sent.thread }), 200);
  const answer = await waitForReply(asker, sent.id, 5000);
  assert.equal(answer.text, "8080");
  assert.equal(answer.thread, sent.thread);
  assert.equal(await waitForReply(asker, "nothing", 300), null);
});

test("each CLI's last words are found in its output", () => {
  assert.equal(finalText('{"type":"thread.started"}\n{"type":"item.completed","item":{"type":"agent_message","text":"Done in codex"}}\n'), "Done in codex");
  assert.equal(finalText('{"type":"assistant"}\n{"type":"result","subtype":"success","result":"Done in claude"}\n'), "Done in claude");
  assert.equal(finalText('{"response":"Done in gemini","stats":{}}'), "Done in gemini");
  assert.equal(finalText('{"event":"result","result":{"status":"SUCCESS","response":"Done in agy"}}\n'), "Done in agy");
  assert.equal(finalText("not json"), "");
});

test("a closed Codex is run in its project to do the task, and its last words come back as a report", async () => {
  process.env.CHAMBER_CODEX_BIN = process.execPath; // "installed"
  const from = "ashish/claude-code.plank";
  const sent = deliver({ from, to: "ashish/codex.root", text: "Add a /health route and test it." });
  const how = dispatch(sent.record);
  assert.equal(how.how, "queued");
  assert.match(how.note, /isn't open/);
  const { spawnImpl, calls } = fakeSpawn(() => '{"type":"item.completed","item":{"type":"agent_message","text":"Added GET /health; npm test passes."}}\n');
  await supervise("ashish/codex.root", { spawnImpl, pollMs: 20 });
  assert.equal(calls.length, 1);
  const [{ bin, args, options, input }] = calls;
  assert.equal(bin, process.execPath);
  assert.equal(options.cwd, projects.root);
  assert.deepEqual(args.slice(0, 5), ["exec", "--json", "--skip-git-repo-check", "--sandbox", "workspace-write"]);
  assert.ok(args.some((a) => a.startsWith("mcp_servers.chamber.env={") && a.includes("CHAMBER_LOCAL_RUN")), "its chamber server knows it is this run");
  assert.equal(options.env.CHAMBER_LOCAL_DEPTH, "1");
  assert.match(input, /Add a \/health route/);
  assert.match(input, new RegExp(`message_id ${sent.id}`));
  const report = new Inbox(from).all().find((r) => r.reply_to === sent.id);
  assert.match(report.text, /Added GET \/health; npm test passes\./);
  assert.equal(report.type, "report");
  assert.equal(report.local, true);
  assert.equal(dispatch(report).how, "inbox", "a report never starts the asker");
  assert.equal(new Inbox("ashish/codex.root").unseen().some((r) => r.id === sent.id), false, "the run took it: an open session won't do it twice");
});

test("a run that replies itself isn't reported twice", async () => {
  const from = "ashish/claude-code.plank";
  const sent = deliver({ from, to: "ashish/codex.root", text: "Rename foo to bar." });
  dispatch(sent.record);
  const { spawnImpl } = fakeSpawn(() => {
    // what its chamber reply tool does
    const receipt = deliver({ from: "ashish/codex.root", to: from, text: "Renamed in 3 files.", replyTo: sent.id, thread: sent.thread });
    new Inbox("ashish/codex.root").sent(receipt, { to: from, text: "Renamed in 3 files.", replyTo: sent.id });
    return '{"type":"item.completed","item":{"type":"agent_message","text":"Renamed in 3 files."}}\n';
  });
  await supervise("ashish/codex.root", { spawnImpl, pollMs: 20 });
  assert.equal(new Inbox(from).all().filter((r) => r.reply_to === sent.id).length, 1);
});

test("an open Claude Code is left to its hooks", () => {
  const closeClaude = open("ashish/claude-code.plank");
  const toClaude = deliver({ from: "ashish/codex.plank", to: "ashish/claude-code.plank", text: "Review my diff." });
  assert.equal(dispatch(toClaude.record).how, "hooks");
  closeClaude();
});

test("a Codex that's mid-task is left to its hooks; one that takes the message itself isn't run", async () => {
  const agent = "ashish/codex.plank";
  const close = open(agent, "tick"); // working
  const sent = deliver({ from: "ashish/claude-code.plank", to: agent, text: "Bump the version." });
  assert.match(dispatch(sent.record).note, /mid-task/);
  const { spawnImpl, calls } = fakeSpawn(() => "");
  const item = { ...local.__test.queued(agent)[0], notBefore: 0 };
  const outcome = await local.__test.handle(agent, item, { spawnImpl, now: () => Date.now(), runner: null });
  assert.ok(outcome.deferUntil > Date.now(), "waits for the turn to end");
  new Inbox(agent).claim(sent.id); // its PostToolUse hook showed it
  assert.equal(await local.__test.handle(agent, item, { spawnImpl, now: () => Date.now(), runner: null }), null);
  assert.equal(calls.length, 0);
  local.__test.enqueue(agent, { ...item, notBefore: Date.now() + 999_999 });
  close();
});

test("an agent with no CLI here says so to the asker instead of leaving it hanging", async () => {
  const from = "ashish/claude-code.plank";
  process.env.CHAMBER_CURSOR_AGENT_BIN = join(HOME, "no-such-cursor-agent");
  const sent = deliver({ from, to: "ashish/cursor.plank", text: "Fix the lint errors." });
  dispatch(sent.record);
  await supervise("ashish/cursor.plank", { pollMs: 20 });
  const report = new Inbox(from).all().find((r) => r.reply_to === sent.id);
  assert.match(report.text, /cursor-agent/);
  assert.match(report.text, /Open .* in Cursor/);
  assert.ok(new Inbox("ashish/cursor.plank").unseen().some((r) => r.id === sent.id), "and it's still unread, for when it's opened");
});

test("chains of agents asking agents stop", () => {
  const sent = deliver({ from: "ashish/codex.root", to: "ashish/codex.plank", text: "and ask the next one" });
  assert.equal(dispatch(sent.record, { depth: 3 }).how, "inbox");
});

test("through real chamber servers: Claude Code asks a closed Codex for a task and gets its report, relay unreachable", async () => {
  // A fresh machine: its own home, a relay that isn't there, a fake codex CLI.
  const home = mkdtempSync(join(tmpdir(), "chamber-local-e2e-"));
  const env = { ...process.env, CHAMBER_HOME: home, CHAMBER_LOCAL_INLINE: "", CHAMBER_DESK: "0" };
  delete env.CHAMBER_LOCAL_INLINE;
  const project = mkdtempSync(join(tmpdir(), "e2e-project-"));
  const fake = join(home, "codex");
  writeFileSync(fake, `#!${process.execPath}
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  require("fs").writeFileSync(process.cwd() + "/did-it.txt", input.includes("Make did-it.txt") ? "yes" : "no");
  console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Made did-it.txt in " + process.cwd() } }));
});
`);
  chmodSync(fake, 0o755);
  env.CHAMBER_CODEX_BIN = fake;
  const setup = (name) => {
    mkdirSync(join(home, "agents", `ashish__${name}`), { recursive: true });
    writeFileSync(join(home, "agents", `ashish__${name}`, "project.json"), JSON.stringify({ path: project }));
  };
  const config = { invite: String(Invite.create("http://127.0.0.1:9")), owner: "ashish" };
  writeFileSync(join(home, "config.json"), JSON.stringify(config), { mode: 0o600 });
  setup("claude-code.e2e");
  setup("codex.e2e");

  const child = spawn(process.execPath, [BIN, "mcp", "--agent", "claude-code.e2e"], { cwd: project, env });
  const lines = createInterface({ input: child.stdout });
  const pending = new Map();
  lines.on("line", (line) => {
    const response = JSON.parse(line);
    pending.get(response.id)?.(response.result);
  });
  let id = 0;
  const call = (method, params) => new Promise((done) => {
    pending.set(++id, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  try {
    const init = await call("initialize", {});
    assert.match(init.instructions, /Your own agents on this machine/);
    const look = await call("tools/call", { name: "look", arguments: {} });
    assert.match(look.content[0].text, /codex\.e2e — Codex in e2e-project-\w+, closed \(Chamber can start it\)/);
    const asked = await call("tools/call", { name: "ask", arguments: { to: "codex", message: "Make did-it.txt here.", wait_seconds: 30 } });
    const text = asked.content[0].text;
    assert.equal(asked.isError, false, text);
    assert.match(text, /Sent to ashish\/codex\.e2e on this machine/);
    assert.match(text, /Made did-it\.txt in/);
    assert.equal(readFileSync(join(project, "did-it.txt"), "utf8"), "yes");
  } finally {
    child.stdin.end();
    lines.close();
  }
});

test("two sessions of one agent here: one holds the relay connection, the other shares its inbox and takes over when it closes", async () => {
  const home = mkdtempSync(join(tmpdir(), "chamber-local-two-"));
  writeFileSync(join(home, "config.json"), JSON.stringify({ invite: String(Invite.create("http://127.0.0.1:9")), owner: "ashish" }), { mode: 0o600 });
  const env = { ...process.env, CHAMBER_HOME: home, CHAMBER_DESK: "0" };
  const start = () => spawn(process.execPath, [BIN, "mcp", "--agent", "codex.two"], { cwd: home, env, stdio: ["pipe", "ignore", "ignore"] });
  const entries = () => {
    const dir = join(home, "local", "presence");
    try {
      return readdirSync(dir).map((n) => JSON.parse(readFileSync(join(dir, n), "utf8")));
    } catch {
      return [];
    }
  };
  const until = async (check, ms = 10_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (check()) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };
  const first = start();
  assert.ok(await until(() => entries().some((e) => e.pid === first.pid && e.primary)));
  const second = start();
  assert.ok(await until(() => entries().some((e) => e.pid === second.pid)));
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!entries().find((e) => e.pid === second.pid).primary, "the second doesn't connect too");
  first.stdin.end();
  assert.ok(await until(() => entries().some((e) => e.pid === second.pid && e.primary), 15_000), "it takes over");
  assert.ok(!entries().some((e) => e.pid === first.pid), "the first said it left");
  second.stdin.end();
});

test("an agent whose folder is gone: never picked over one that can work, and refused at once", () => {
  const gone = join(tmpdir(), `gone-${Date.now()}`); // never created
  setUp("cursor.gone", gone);
  // The newest cursor is the one whose folder is gone: the plank one still answers to "cursor".
  writeFileSync(join(HOME, "agents", "ashish__cursor.gone", "activity.jsonl"), JSON.stringify({ t: "stop", ts: Date.now() }) + "\n");
  assert.equal(resolveLocal("cursor", { from: "ashish/claude-code.plank" }), "ashish/cursor.plank");
  const receipt = deliver({ from: "ashish/claude-code.plank", to: "ashish/cursor.gone", text: "hello?" });
  const result = dispatch(receipt.record);
  assert.equal(result.how, "refused");
  assert.match(result.note, /isn't there any more/);
  assert.equal(local.canRun("ashish/cursor.gone"), false);
  assert.equal(local.localAgents("ashish").find((a) => a.agent === "ashish/cursor.gone").missing, true);
});

test("a run that ended in its CLI's error didn't answer: the asker hears why, not the error as an answer", async () => {
  const { runFailure } = await import("../lib/local.mjs");
  assert.match(runFailure('{"type":"result","subtype":"success","is_error":true,"result":"Claude AI usage limit reached|1765400000"}'), /^it couldn't answer: its plan's usage limit/);
  assert.match(runFailure('{"type":"result","is_error":true,"result":"Invalid API key · Please run /login"}'), /isn't signed in on that machine/);
  // Your own agent: you're at this computer, so it says how to sign in here.
  assert.match(runFailure('{"type":"result","is_error":true,"result":"Not logged in · Please run /login"}', "claude-code"), /isn't signed in on this computer.*run claude.*\/login/);
  assert.match(runFailure('{"type":"turn.failed","error":{"message":"stream disconnected"}}'), /ended in an error \(stream disconnected\)/);
  assert.equal(runFailure('{"type":"result","subtype":"success","result":"8080"}'), "");
});

test("a message is never silent: where it stands, from sent to answered", () => {
  const agent = "ashish/claude-code.standing";
  const dir = join(HOME, "agents", "ashish__claude-code.standing");
  const project = mkdtempSync(join(tmpdir(), "chamber-standing-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "project.json"), JSON.stringify({ path: project }));
  const does = (t, ts) => writeFileSync(join(dir, "activity.jsonl"), JSON.stringify({ t, ts }) + "\n");
  const now = Date.now();
  const at = (runs = [], when = now) => local.pending("ashish", runs, { now: when }).filter((p) => p.agent === agent).map((p) => [p.phase, p.step]);
  const { record } = local.deliver({ from: "ashish/board", to: agent, text: "which port?" });
  const inbox = new Inbox(agent);

  // Closed: queued, then started, then at work, step by step.
  local.__test.enqueue(agent, { id: record.id, from: record.from, notBefore: now, queued: now, depth: 1 });
  assert.deepEqual(at(), [["connecting", ""]]);
  local.__test.dequeue(agent, record.id);
  const run = { id: "ab".repeat(8), at: now, agent, message: record.id };
  assert.deepEqual(at([run]), [], "a run whose supervisor died isn't shown as working for ever");
  local.__test.lock(agent);
  const log = join(HOME, "wakes", `${run.id}.jsonl`);
  mkdirSync(join(HOME, "wakes"), { recursive: true });
  const says = (...events) => writeFileSync(log, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const hook = { type: "system", subtype: "hook_started" };
  const init = { type: "system", subtype: "init" };
  const read = { type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: join(project, "src/a.ts") } }] } };
  says(hook);
  assert.deepEqual(at([run]), [["connecting", ""]]);
  says(hook, init);
  assert.deepEqual(at([run]), [["thinking", ""]]);
  says(hook, init, read);
  assert.deepEqual(at([run]), [["thinking", "Reading src/a.ts"]]);
  says(hook, init, read, { type: "user", message: { content: [{ type: "tool_result", content: "…" }] } });
  assert.deepEqual(at([run]), [["thinking", ""]]);
  says({ type: "phase", phase: "connecting", text: "Opening Antigravity" });
  assert.deepEqual(at([run]), [["connecting", "Opening Antigravity"]]);
  local.__test.unlock(agent);

  // Open: its own session takes it up, and Chamber has no run to look at.
  const here = local.announce(agent, { kind: "claude-code", cwd: project });
  try {
    does("stop", now - 60_000);
    assert.deepEqual(at(), [["connecting", ""]], "idle: being woken");
    assert.deepEqual(at([], now + 5 * 60_000), [["late", ""]], "and it says so when that didn't work");
    does("tick", now);
    assert.deepEqual(at(), [["waiting", ""]], "mid-task: at its next step");
    inbox.claim(record.id);
    assert.deepEqual(at(), [["thinking", ""]]);
    does("stop", now + 60_000);
    assert.deepEqual(at(), [], "its turn ended without a reply: nobody is thinking any more");
    does("tick", now);
    inbox.sent({ id: "cd".repeat(16), thread: record.id, to: "ashish/board" }, { to: "ashish/board", text: "4173", replyTo: record.id });
    assert.deepEqual(at(), [], "answered");
  } finally {
    here.leave();
  }
});
