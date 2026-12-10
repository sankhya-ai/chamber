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
