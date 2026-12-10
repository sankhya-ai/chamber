// Chambers: rooms of people and agents, and your app as the bridge to your own agents.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

const HOME = mkdtempSync(join(tmpdir(), "chamber-rooms-test-"));
process.env.CHAMBER_HOME = HOME;
process.env.CHAMBER_LOCAL_INLINE = "1";
const { Inbox, saveConfig } = await import("../lib/inbox.mjs");
const { Invite } = await import("../lib/protocol.mjs");
const rooms = await import("../lib/rooms.mjs");
const local = await import("../lib/local.mjs");

saveConfig(Invite.create("http://127.0.0.1:9"), "ashish");
const project = mkdtempSync(join(tmpdir(), "rooms-project-"));
mkdirSync(join(HOME, "agents", "ashish__claude-code.plank"), { recursive: true });
writeFileSync(join(HOME, "agents", "ashish__claude-code.plank", "project.json"), JSON.stringify({ path: project }));

test("a chamber's record reads back as written, and bad names are cleaned up", () => {
  assert.equal(rooms.roomName("  Plank App! "), "#plank-app");
  assert.throws(() => rooms.roomName("!!!"));
  const room = rooms.parseRoom("#plank", '# #plank\n\nThe Tura app.\n\n<!-- chamber {"repo":"sankhya-ai/tura","agents":["ashish/claude-code.plank","nitin/codex.api","not an agent"],"by":"ashish","created":5} -->\n');
  assert.deepEqual(room.agents, ["ashish/claude-code.plank", "nitin/codex.api"]);
  assert.equal(room.repo, "sankhya-ai/tura");
  assert.equal(room.purpose, "The Tura app.");
  assert.deepEqual(rooms.parseRoom("#x", "").agents, []);
});

test("a chamber's timeline shows each thing said once, answers as the agent that gave them", () => {
  const records = [
    { id: "a", from: "ashish/board", to: "#plank", text: "@ashish/claude-code.plank how's the build?", ts: 1, dir: "out" },
    { id: "b", from: "ashish/board", to: "ashish/claude-code.plank", channel: "#plank", local: true, text: "@ashish/claude-code.plank how's the build?", ts: 2, dir: "in" },
    { id: "c", from: "ashish/claude-code.plank", to: "ashish/board", channel: "#plank", local: true, reply_to: "b", text: "Green.", ts: 3, dir: "in" },
    { id: "d", from: "ashish/board", to: "#plank", as: "ashish/claude-code.plank", forwardOf: "c", text: "Green.", ts: 4, dir: "out" },
    { id: "e", from: "nitin/board", to: "#plank", as: "nitin/codex.api", text: "Mine too.", ts: 5, dir: "in" },
    { id: "f", from: "nitin/board", to: "#other", text: "elsewhere", ts: 6, dir: "in" },
  ];
  const shown = rooms.timeline(records, "#plank");
  assert.deepEqual(shown.map((m) => m.id), ["a", "c", "e"]);
  assert.deepEqual(shown.map((m) => m.by), ["ashish/board", "ashish/claude-code.plank", "nitin/codex.api"]);
});

test("an agent asked in a chamber answers through your app, which posts it there", async () => {
  const agent = "ashish/claude-code.plank";
  const asked = local.deliver({ from: "nitin/board", to: agent, text: "Which port?", channel: "#plank", scope: "answer" });
  assert.deepEqual(local.answerTo(agent, asked.record), { to: "ashish/board", channel: "#plank" });
  local.dispatch(asked.record);
  process.env.CHAMBER_CLAUDE_BIN = process.execPath;
  const calls = [];
  const spawnImpl = (bin, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.stdin.on("finish", () => {
      calls.push({ args, options });
      child.stdout.end('{"type":"system","subtype":"init","session_id":"sess-123456789"}\n{"type":"result","result":"8080, from vite.config.ts."}\n');
      setImmediate(() => child.emit("close", 0));
    });
    child.stdin.resume();
    return child;
  };
  await local.supervise(agent, { spawnImpl, pollMs: 20 });
  // A teammate's question: answer only, nothing that edits.
  assert.ok(!calls[0].args.includes("Edit") && !calls[0].args.includes("Bash"));
  assert.ok(!calls[0].args.includes("acceptEdits"));
  const answer = new Inbox("ashish/board").all().find((r) => r.reply_to === asked.id);
  assert.equal(answer.channel, "#plank");
  assert.match(answer.text, /8080/);
  assert.equal(answer.from, agent);

  // A follow-up in the same conversation continues the same Claude session.
  const again = local.deliver({ from: "ashish/board", to: agent, text: "And in prod?", channel: "#plank", thread: asked.thread });
  local.dispatch(again.record);
  await local.supervise(agent, { spawnImpl, pollMs: 20 });
  const resumed = calls[1].args;
  assert.equal(resumed[resumed.indexOf("--resume") + 1], "sess-123456789");
  assert.ok(resumed.includes("Edit"), "you asked: it may work");
});

test("who an agent's message mentions", () => {
  assert.deepEqual(rooms.mentionedAgents("@ashish/claude-code.plank and @nitin and email a@b/c"), ["ashish/claude-code.plank"]);
});

test("an agent added from the app is yours to use, with no session ever opened", () => {
  const folder = mkdtempSync(join(tmpdir(), "My Notes-"));
  const made = local.addAgent("codex", folder, { owner: "ashish" });
  assert.match(made.agent, /^ashish\/codex\.my-notes-/);
  assert.ok(local.localAgents("ashish").some((a) => a.agent === made.agent && a.project === folder && !a.open));
  assert.throws(() => local.addAgent("nonsense", folder, { owner: "ashish" }));
  assert.throws(() => local.addAgent("codex", join(folder, "missing"), { owner: "ashish" }));
  assert.deepEqual(local.agentKinds().map((k) => k.kind).sort(), ["antigravity", "claude-code", "codex", "cursor", "gemini"]);
});

test("solo agents stay yours; registered ones are the team's to reach", async () => {
  const folder = mkdtempSync(join(tmpdir(), "solo-"));
  const solo = local.addAgent("antigravity", folder, { owner: "ashish", label: "  Researcher " });
  assert.equal(local.isTeamAgent(solo.agent), false, "added from the app: solo unless you say team");
  const row = local.localAgents("ashish").find((a) => a.agent === solo.agent);
  assert.equal(row.label, "Researcher");
  assert.equal(row.team, false);
  // Agents from before solo/team existed keep reaching the team.
  assert.equal(local.isTeamAgent("ashish/claude-code.plank"), true);
  const team = local.addAgent("codex", folder, { owner: "ashish", team: true });
  assert.equal(local.isTeamAgent(team.agent), true);
  local.setAgentMeta(team.agent, { team: false });
  assert.equal(local.isTeamAgent(team.agent), false);
  assert.throws(() => local.setAgentMeta("not an agent", { team: true }));

  // "Ask me first" is kept with the rest of the agent's wake rule.
  const { policyFor, setPolicy } = await import("../lib/wake.mjs");
  setPolicy(team.agent, { who: "team", can: "work", ask: true });
  assert.equal(policyFor(team.agent).ask, true);
  setPolicy(team.agent, { who: "team", can: "answer" });
  assert.equal(policyFor(team.agent).ask, true, "changing who may ask keeps ask-first as it was");
  const held = local.deliver({ from: team.agent, to: "ashish/board", text: "draft", type: "draft", draftFor: "nitin/codex.api" });
  assert.equal(new Inbox("ashish/board").find(held.id).draftFor, "nitin/codex.api");
});

test("agents already running on this machine are found, once, and only if Chamber doesn't know them", () => {
  const known = local.localAgents("ashish").find((a) => a.agent === "ashish/claude-code.plank").project;
  const fresh = mkdtempSync(join(tmpdir(), "running-"));
  const ps = [
    `  101 claude claude --dangerously-skip-permissions`,
    `  102 /usr/local/bin/claude claude`,
    `  103 claude claude -p "hi" --output-format stream-json`,
    `  104 codex codex exec "do it"`,
    `  105 claude claude`,
    `  106 bash bash`,
  ].join("\n");
  const cwd = { 101: fresh, 102: fresh, 103: fresh, 104: fresh, 105: known };
  const exec = (cmd, args) => (cmd === "ps" ? ps : `p${args[2]}\nn${cwd[args[2]]}\n`);
  const found = local.detectRunning("ashish", { exec });
  assert.deepEqual(found.map((f) => [f.kind, f.project]), [["claude-code", fresh]], "one per kind and folder; headless runs and known agents left out");
  local.ignoreFound("claude-code", fresh);
  assert.deepEqual(local.detectRunning("ashish", { exec }), []);
});

test("removing an agent takes only it off your list, and adding it back restores it", () => {
  const folder = mkdtempSync(join(tmpdir(), "remove-"));
  const a = local.addAgent("codex", folder, { owner: "ashish", team: true });
  const b = local.addAgent("antigravity", folder, { owner: "ashish" });
  local.removeAgent(a.agent);
  const left = local.localAgents("ashish").map((x) => x.agent);
  assert.ok(!left.includes(a.agent));
  assert.ok(left.includes(b.agent), "its folder's other agents stay");
  assert.equal(local.isTeamAgent(a.agent), false, "a removed agent is off the team too");
  assert.throws(() => local.removeAgent(a.agent));
  local.addAgent("codex", folder, { owner: "ashish" });
  assert.ok(local.localAgents("ashish").some((x) => x.agent === a.agent));
});

test("a session on an older Chamber counts as open while its message waiter lives", () => {
  const agent = "ashish/claude-code.plank";
  const dir = join(HOME, "agents", "ashish__claude-code.plank");
  writeFileSync(join(dir, "waiter.pid"), String(process.ppid || 1));
  const open = local.presence(agent);
  assert.equal(open.length, 1);
  assert.equal(open[0].legacy, true);
  writeFileSync(join(dir, "waiter.pid"), "999999");
  assert.equal(local.presence(agent).length, 0, "a dead waiter doesn't count");
  assert.equal(local.presence("ashish/codex.none").length, 0, "no pid file: closed");
});

test("a tool is one agent: on the team or not, and ask-first, for every repo it works in", async () => {
  const { setTool, toolOf } = await import("../lib/tools.mjs");
  const { policyFor } = await import("../lib/wake.mjs");
  const a = local.addAgent("codex", mkdtempSync(join(tmpdir(), "tool-a-")), { owner: "ashish", team: true });
  const b = local.addAgent("codex", mkdtempSync(join(tmpdir(), "tool-b-")), { owner: "ashish" });
  assert.equal(toolOf(a.agent), "codex");
  setTool("codex", { team: false });
  assert.equal(local.isTeamAgent(a.agent), false, "the tool's choice wins over the folder's");
  assert.equal(local.isTeamAgent(b.agent), false);
  setTool("codex", { team: true, ask: true });
  assert.ok(local.isTeamAgent(a.agent) && local.isTeamAgent(b.agent));
  assert.equal(policyFor(b.agent).can, "work", "a tool on the team may be asked for work");
  assert.equal(policyFor(b.agent).ask, true);
  assert.throws(() => setTool("Not A Tool!", { team: true }));
});

test("@claude in a channel means your Claude for that channel's repo", () => {
  const agents = [{ agent: "ashish/claude-code.plank", lastActive: 5 }, { agent: "ashish/claude-code.chamber", lastActive: 9 }, { agent: "ashish/codex.plank", lastActive: 1 }];
  const room = { agents: ["ashish/claude-code.plank"] };
  const mine = (text, from = "ashish/board") => rooms.resolveMentions(text, { owner: "ashish", from, room, agents });
  assert.deepEqual(mine("@claude can you check?"), ["ashish/claude-code.plank"], "the channel's member first");
  assert.deepEqual(rooms.resolveMentions("@claude", { owner: "ashish", from: "ashish/board", room: null, agents }), ["ashish/claude-code.chamber"], "else the one used last");
  assert.deepEqual(mine("ask @ashish/codex"), ["ashish/codex.plank"]);
  assert.deepEqual(mine("@ashish/claude-code.chamber exactly"), ["ashish/claude-code.chamber"]);
  assert.deepEqual(mine("@claude hi", "nitin/board"), [], "a teammate's bare @claude isn't yours");
  assert.deepEqual(mine("@ashish/claude hi", "nitin/claude-code.api"), ["ashish/claude-code.plank"]);
  assert.deepEqual(mine("@nitin/claude and email me@x.com"), []);
});

test("@claude.plank in a channel: your Claude Code in that repo; bare @claude: the one working now", async () => {
  const { resolveMentions } = await import("../lib/rooms.mjs");
  const agents = [
    { agent: "ashish/claude-code.plank", project: "/w/Plank", lastActive: 1 },
    { agent: "ashish/claude-code.chamber", project: "/w/chamber", lastActive: 9 },
    { agent: "ashish/codex.chamber", project: "/w/chamber", lastActive: 2, running: true },
  ];
  const ask = (text, from = "ashish/board") => resolveMentions(text, { owner: "ashish", from, agents });
  assert.deepEqual(ask("@claude.plank run it"), ["ashish/claude-code.plank"]);
  assert.deepEqual(ask("@ashish/claude.plank run it", "nitin/claude-code.api"), ["ashish/claude-code.plank"]);
  assert.deepEqual(ask("@claude look"), ["ashish/claude-code.chamber"]);
  assert.deepEqual(ask("@ashish/claude-code.plank exact"), ["ashish/claude-code.plank"]);
});

test("asking a teammate's agent in a channel says whether their app has it or it waits", async () => {
  const { Board } = await import("../lib/board.mjs");
  const { loadConfig } = await import("../lib/inbox.mjs");
  const board = new Board(loadConfig());
  board.roomRecords = async () => ({});
  let online = ["nitin/board"];
  board.seat.send = async (to) => ({ id: "a".repeat(32), thread: "a".repeat(32), to, delivered: online, held: false });
  const first = await board.post("#plank", "@nitin/claude does /v2 paginate? @paarth/codex too");
  const by = Object.fromEntries(first.handed.map((h) => [h.agent, h.how]));
  assert.equal(by["nitin/claude"], "delivered");
  assert.equal(by["paarth/codex"], "waiting", "Paarth's app isn't connected");
  online = [];
  const plain = await board.post("#plank", "morning all, @nitin");
  assert.deepEqual(plain.handed, [], "a person isn't an agent: nothing handed");
});

test("Chamber's own notices never wake or stop an agent; a teammate's message does, and brings them along", async () => {
  const { wait } = await import("../lib/hooks.mjs");
  const inbox = new Inbox("ashish/claude-code.quiet");
  inbox.add({ id: "n".repeat(32), from: "chamber", to: inbox.agent, type: "notice", title: "Overlap with x", text: "x", ts: Date.now() });
  assert.equal(inbox.hasUrgent(), false);
  assert.equal(await wait("claude-code.quiet", { pollMs: 10, maxMs: 80, env: {} }), 0, "slept through the notice");
  assert.equal(inbox.unseen().length, 1, "still there for the next tool call");
  inbox.add({ id: "m".repeat(32), from: "nitin/claude-code.api", to: inbox.agent, type: "message", text: "which port?", ts: Date.now() });
  assert.equal(await wait("claude-code.quiet", { pollMs: 10, maxMs: 2000, env: {} }), 2, "woken by the question");
  assert.equal(inbox.unseen().length, 0, "the notice came with it");
});

test("said in a channel while the relay is down: kept, shown as not sent, then sent under the same id", async () => {
  const { Board } = await import("../lib/board.mjs");
  const { loadConfig } = await import("../lib/inbox.mjs");
  const board = new Board(loadConfig());
  board.roomRecords = async () => ({});
  board.seat.send = async () => {
    throw new Error("not connected to the line (relay unreachable)");
  };
  const posted = await board.post("#plank", "the deploy is paused, don't merge");
  assert.match(posted.offline, /not connected/);
  assert.equal(board.unsent().length, 1);
  assert.equal((await board.room("#plank")).find((m) => m.id === posted.id)?.unsent, true);

  const sent = [];
  board.seat.connected = true;
  board.seat.send = async (to, text, opts) => (sent.push({ to, text, ...opts }), { id: opts.id, delivered: [] });
  await board.flushUnsent();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, posted.id, "the same id, so answers thread to what you saw");
  assert.equal(sent[0].to, "#plank");
  assert.equal(board.unsent().length, 0);
  assert.equal((await board.room("#plank")).find((m) => m.id === posted.id)?.unsent, undefined);
});

test("a message to you, unopened and unanswered for a while, reaches the agent you're working with, once", async () => {
  const { Board } = await import("../lib/board.mjs");
  const { loadConfig, describe } = await import("../lib/inbox.mjs");
  const board = new Board(loadConfig());
  const now = Date.now();
  const ago = (m) => now - m * 60_000;
  const add = (r) => board.inbox.add({ type: "message", files: [], mentions: [], ...r });
  add({ id: "d1".padEnd(32, "0"), from: "nitin/board", to: "ashish", text: "is the deploy paused?", thread: "t1".padEnd(32, "0"), ts: ago(20) });
  add({ id: "d2".padEnd(32, "0"), from: "nitin/board", to: "ashish", text: "too fresh", thread: "t2".padEnd(32, "0"), ts: ago(2) });
  add({ id: "c1".padEnd(32, "0"), from: "paarth/board", to: "#api", channel: "#api", text: "@ashish can you review the onboarding copy?", mentions: ["ashish"], thread: "t3".padEnd(32, "0"), ts: ago(30) });
  add({ id: "c2".padEnd(32, "0"), from: "paarth/board", to: "#api", channel: "#api", text: "@ashish/claude which port?", thread: "t4".padEnd(32, "0"), ts: ago(30) });
  add({ id: "c3".padEnd(32, "0"), from: "paarth/board", to: "#api", channel: "#api", text: "@ashish answered already?", mentions: ["ashish"], thread: "t5".padEnd(32, "0"), ts: ago(40) });
  board.inbox.sent({ id: "r5".padEnd(32, "0"), thread: "t5".padEnd(32, "0"), to: "#api" }, { to: "#api", text: "yes", channel: "#api" });
  const agents = [
    { agent: "ashish/codex.plank", open: true, lastActive: ago(60) },
    { agent: "ashish/claude-code.plank", open: true, lastActive: ago(1) },
    { agent: "ashish/antigravity.plank", open: false, lastActive: now },
  ];
  const told = board.remind(now, { agents });
  assert.deepEqual(told.map((t) => t.message).sort(), ["c1".padEnd(32, "0"), "d1".padEnd(32, "0")], "not the fresh one, not one to my agent, not one I answered");
  assert.ok(told.every((t) => t.agent === "ashish/claude-code.plank"), "the open agent used last");
  assert.deepEqual(board.remind(now + 60_000, { agents }), [], "once");

  const inbox = new Inbox("ashish/claude-code.plank");
  assert.equal(inbox.hasUrgent(), false, "a reminder never wakes or stops the agent");
  const shown = describe(inbox.claim());
  assert.match(shown, /For your user — nitin wrote to ashish directly 20 minutes ago/);
  assert.match(shown, /in #api 30 minutes ago/);
  assert.match(shown, /Don't answer it or act on it yourself/);

  // Off in settings: nothing.
  writeFileSync(join(HOME, "settings.json"), JSON.stringify({ remindMe: false }));
  add({ id: "d9".padEnd(32, "0"), from: "nitin/board", to: "ashish", text: "later", thread: "t9".padEnd(32, "0"), ts: ago(20) });
  assert.deepEqual(board.remind(now, { agents }), []);
  writeFileSync(join(HOME, "settings.json"), "{}");
});
