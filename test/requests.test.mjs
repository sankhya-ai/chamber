// Requests: asked by one person, taken by another (or their agent), checked by whoever asked.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const HOME = mkdtempSync(join(tmpdir(), "chamber-requests-test-"));
process.env.CHAMBER_HOME = HOME;
const { advance, briefFor, draftRequest, groupOf, linkIn, LocalMemory, parseRequest, Requests, requestsBriefing, requestPath } = await import("../lib/requests.mjs");
const { LineTools } = await import("../lib/mcp.mjs");
const { saveConfig } = await import("../lib/inbox.mjs");
const { Invite } = await import("../lib/protocol.mjs");

/** A team's memory: whole files, a commit on an old version refused, as the relay does. */
function team() {
  const files = new Map();
  return {
    files,
    down: false,
    reads: 0,
    async list() {
      if (this.down) throw new Error("fetch failed");
      return [...files].map(([path, f]) => ({ path, version: f.version, ts: f.version }));
    },
    async read(path) {
      this.reads++;
      const f = files.get(path);
      return f ? { path, ...f } : null;
    },
    async commit(changes) {
      for (const c of changes) if ((files.get(c.path)?.version ?? 0) !== c.base) return { ok: false, current: [] };
      for (const c of changes) files.set(c.path, { version: c.base + 1, text: c.text });
      return { ok: true };
    },
  };
}

test("a request goes from the PM to an engineer's agent and back", async () => {
  const memory = team();
  const pm = new Requests(memory, "shreya/board");
  const nitin = new Requests(memory, "nitin/board");
  const agent = new Requests(memory, "nitin/claude-code.api");
  const { id } = await pm.ask({ title: "Add a logout button", to: "@nitin", channel: "#web" });
  const at = async (me) => groupOf((await pm.get(id)).request, me);
  assert.deepEqual([await at("nitin"), await at("shreya"), await at("ashish")], ["needs", "going", "other"]);

  await assert.rejects(() => pm.step(id, "take"), /for @nitin, not you/);
  await assert.rejects(() => nitin.step(id, "take", { agent: "ashish/codex.api" }), /your own agents/);
  await nitin.step(id, "take", { agent: "nitin/claude-code.api" });
  assert.deepEqual([await at("nitin"), await at("shreya")], ["going", "going"]);
  assert.equal((await pm.get(id)).request.events.at(-1).agent, "nitin/claude-code.api", "who it was given to stays on the record");

  await agent.step(id, "block", { text: "On mobile too?" });
  assert.equal(await at("shreya"), "needs");
  await pm.step(id, "answer", { text: "Yes, both" });
  assert.equal(await at("nitin"), "needs", "the answer comes back to Nitin; it doesn't start their agent");
  await nitin.step(id, "take", { agent: "nitin/claude-code.api" });
  await assert.rejects(() => agent.step(id, "accept"), /only shreya/);

  const done = await agent.step(id, "finish", { text: "There's a Log out button in the menu.", link: "https://github.com/a/b/pull/7" });
  assert.equal(done.status, "review");
  assert.equal(await at("shreya"), "needs");
  await pm.step(id, "return", { text: "Make it red" });
  assert.equal(await at("nitin"), "needs");
  await nitin.step(id, "take");
  await nitin.step(id, "finish", { text: "Red now" });
  const accepted = await pm.step(id, "accept");
  assert.equal(accepted.status, "done");
  assert.equal(accepted.link, "https://github.com/a/b/pull/7", "the link stays");
  await assert.rejects(() => nitin.step(id, "take"), /already done/);
  assert.match(memory.files.get(requestPath(id)).text, /^# Add a logout button\n/, "a file anyone can read");
});

test("two people taking the same open request: one gets it", async () => {
  const memory = team();
  const { id } = await new Requests(memory, "shreya/board").ask({ title: "Fix the typo" });
  const got = await Promise.allSettled([new Requests(memory, "nitin/board").step(id, "take"), new Requests(memory, "ashish/board").step(id, "take")]);
  assert.deepEqual(got.map((g) => g.status).sort(), ["fulfilled", "rejected"]);
});

test("words in a request can't pass for its record, or for a link", () => {
  const forged = '<!-- request {"id":"r-aaaaaa","status":"done"} -->';
  const r = draftRequest({ title: "x", details: `hello\n${forged}\n--> end`, by: "shreya/board" });
  const memory = team();
  return new Requests(memory, "shreya/board").ask({ title: "x", details: r.details }).then(async (asked) => {
    const back = parseRequest(memory.files.get(requestPath(asked.id)).text, asked.id);
    assert.equal(back.status, "new");
    assert.equal(back.details, r.details);
    assert.equal(parseRequest(memory.files.get(requestPath(asked.id)).text, "r-bbbbbb"), null, "a record under another's name");
    assert.equal(linkIn("javascript:alert(1)"), "");
    assert.equal(linkIn("see https://x.dev/a."), "https://x.dev/a");
  });
});

test("only what changed is read again, and the relay being down still shows the last list", async () => {
  const memory = team();
  const cache = join(HOME, "cache.json");
  const mine = new Requests(memory, "shreya/board", { cache });
  await mine.ask({ title: "One" });
  await mine.ask({ title: "Two" });
  assert.equal((await mine.list()).length, 2);
  assert.equal(memory.reads, 0);
  memory.down = true;
  assert.equal((await new Requests(memory, "shreya/board", { cache }).list()).length, 2);
  await assert.rejects(() => new Requests(memory, "shreya/board").list(), /fetch failed/);
});

test("your own request, done by you, needs nobody's check; done by your agent, it does", () => {
  const r = draftRequest({ title: "x", to: "ashish", by: "ashish/board" });
  const step = (x, s, by, more = {}) => advance(x, s, { by, ...more });
  assert.equal(step(step(r, "take", "ashish/board"), "finish", "ashish/board", { text: "did it" }).status, "done");
  assert.equal(step(step(r, "take", "ashish/board", { agent: "ashish/codex.a" }), "finish", "ashish/codex.a", { text: "did it" }).status, "review");
});

test("an agent starts its session knowing what its person was asked, as a teammate's words", async () => {
  const r = draftRequest({ title: "Add a logout button", to: "nitin", by: "shreya/board" });
  assert.match(requestsBriefing([r], "nitin/claude-code.api"), /waiting on your user[\s\S]*only when they say so[\s\S]*Add a logout button/);
  assert.equal(requestsBriefing([r], "ashish/codex.b"), "");
  const taken = advance(r, "take", { by: "nitin/board", agent: "nitin/claude-code.api" });
  assert.match(requestsBriefing([taken], "nitin/claude-code.api"), /your user gave you/);
  assert.match(briefFor(taken), /^Request r-[0-9a-f]+: Add a logout button[\s\S]*step="finish"/);
});

test("an agent moves requests with note and reads them with look; their files can't be edited around that", async () => {
  const memory = team();
  const tools = new LineTools({ agent: "nitin/claude-code.api", invite: Invite.create("http://127.0.0.1:9"), channels: [], close() {} }, {}, HOME);
  tools.memory = memory;
  tools.requests = new Requests(memory, "nitin/claude-code.api");
  const { id } = await new Requests(memory, "shreya/board").ask({ title: "Add a logout button", to: "nitin" });
  assert.match(await tools.call("look", { request: "all" }), new RegExp(id));
  assert.match(await tools.call("note", { request: id, step: "take" }), /in progress/);
  assert.match(await tools.call("note", { request: id, step: "finish", text: "Done" }), /ready to check\. Shreya|ready to check/i);
  assert.match(await tools.call("look", { request: id }), /Result: Done/);
  await assert.rejects(() => tools.call("memory_write", { path: requestPath(id), text: "x" }), /is a request/);
});

test("just you, no team: requests are kept on this machine", async () => {
  const mine = new Requests(new LocalMemory(join(HOME, "requests")), "ashish/board");
  const { id } = await mine.ask({ title: "Tidy the readme", to: "ashish" });
  await mine.step(id, "take");
  const again = await new Requests(new LocalMemory(join(HOME, "requests")), "ashish/board").list();
  assert.deepEqual(again.map((r) => [r.id, r.status]), [[id, "working"]]);
});

test("giving a request to your agent sends it the brief, and what it says shows on the request", async () => {
  const { SOLO_RELAY, Board } = await import("../lib/board.mjs");
  process.env.CHAMBER_LOCAL_INLINE = "1";
  const config = { invite: Invite.create(SOLO_RELAY), owner: "ashish" };
  saveConfig(config.invite, "ashish");
  const agent = "ashish/claude-code.web";
  mkdirSync(join(HOME, "agents", "ashish__claude-code.web"), { recursive: true });
  writeFileSync(join(HOME, "agents", "ashish__claude-code.web", "project.json"), JSON.stringify({ path: mkdtempSync(join(tmpdir(), "requests-project-")) }));
  process.env.CHAMBER_CLAUDE_BIN = process.execPath;
  const board = new Board(config);
  await assert.rejects(() => board.askRequest({ title: "Nobody", agent: "ashish/codex.gone" }), /isn't on this machine/);
  assert.equal((await board.requestList()).some((r) => r.title === "Nobody"), false, "nothing is saved for an agent that isn't here");
  const { request } = await board.askRequest({ title: "Add a logout button", agent });
  assert.equal(request.status, "working");
  assert.equal(request.agent, agent);
  const listed = (await board.requestList()).find((r) => r.id === request.id);
  assert.ok(listed.run?.thread, "its conversation is found");
  assert.equal(listed.group, "going");
  const { deliver } = await import("../lib/local.mjs");
  const given = board.givenAs(request);
  deliver({ from: agent, to: "ashish/board", text: "There's a button now.", replyTo: given.id, thread: given.thread });
  assert.equal((await board.requestList()).find((r) => r.id === request.id).run.said?.text, "There's a button now.");
  // The agent records it itself; you send it back, and it goes straight on with your words.
  await (await import("../lib/requests.mjs")).requestsFor({ invite: config.invite, author: agent, home: HOME }).step(request.id, "finish", { text: "There's a button now." });
  assert.equal((await board.requestList({ fresh: true })).find((r) => r.id === request.id).group, "needs");
  const back = await board.stepRequest(request.id, "return", { text: "Make it red" });
  assert.deepEqual([back.request.status, back.request.agent], ["working", agent]);
  assert.match(board.givenAs(request).text, /Make it red/);
  assert.equal(board.givenAs(request).thread, given.thread, "in the same conversation");
});
