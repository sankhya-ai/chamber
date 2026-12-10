import assert from "node:assert/strict";
import { test } from "node:test";

import { mainAgent, repoList, repoTargets, repoTimeline } from "../lib/repos.mjs";

const agents = [
  { agent: "ashish/claude-code.plank", kind: "claude-code", project: "/w/Plank", lastActive: 5 },
  { agent: "ashish/antigravity.plank", kind: "antigravity", project: "/w/Plank", lastActive: 9 },
  { agent: "ashish/codex.chamber", kind: "codex", project: "/w/chamber", lastActive: 1 },
];
const records = [
  { id: "1", from: "ashish/board", to: "ashish/claude-code.plank", text: "run the tests", ts: 1 },
  { id: "2", from: "ashish/claude-code.plank", to: "ashish/antigravity.plank", text: "please run them", ts: 2 },
  { id: "3", from: "ashish/antigravity.plank", to: "ashish/claude-code.plank", text: "all green", ts: 3 },
  { id: "4", from: "ashish/claude-code.plank", to: "ashish/codex.chamber", text: "does chamber need this?", ts: 4 },
  { id: "5", from: "nitin/claude-code.api", to: "#tura", channel: "#tura", text: "team talk", ts: 5 },
  { id: "6", from: "ashish/board", to: "ashish/codex.chamber", text: "both of you", ts: 6 },
  { id: "7", from: "ashish/board", to: "ashish/claude-code.plank", text: "both of you", ts: 6.5 },
];

test("a repo channel holds what was said to or by your agents there, agent-to-agent included", () => {
  const plank = repoTimeline(records, agents, "/w/Plank");
  assert.deepEqual(plank.map((m) => m.id), ["1", "2", "3", "7"]);
  // Claude in Plank asking Codex about chamber is chamber's business: filed where the work is.
  assert.deepEqual(repoTimeline(records, agents, "/w/chamber").map((m) => m.id), ["4", "6"]);
});

test("one message to several agents shows once, to all of them", () => {
  const recs = [records[5], { ...records[5], id: "6b", to: "ashish/codex.chamber", from: "ashish/board" }];
  const both = [{ id: "a", from: "ashish/board", to: "ashish/codex.chamber", text: "hi", ts: 1 }, { id: "b", from: "ashish/board", to: "ashish/codex.chamber", text: "hi", ts: 1 }];
  assert.equal(repoTimeline(both, agents, "/w/chamber").length, 2); // same agent twice: two messages
  const many = [{ id: "a", from: "ashish/board", to: "ashish/codex.chamber", text: "hi", ts: 1 }, { id: "b", from: "ashish/board", to: "ashish/x.chamber", text: "hi", ts: 2 }];
  const extra = [...agents, { agent: "ashish/x.chamber", kind: "x", project: "/w/chamber" }];
  const out = repoTimeline(many, extra, "/w/chamber");
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].toAll, ["ashish/codex.chamber", "ashish/x.chamber"]);
  assert.ok(recs);
});

test("repos list: one per folder, newest first, unread when an agent spoke since you looked", () => {
  const list = repoList(records, agents, { owner: "ashish", seen: new Map([["repo:/w/chamber", 10]]) });
  assert.deepEqual(list.map((r) => [r.name, r.unread]), [["plank", true], ["chamber", false]]);
  assert.deepEqual(list[0].agents, ["ashish/claude-code.plank", "ashish/antigravity.plank"]);
});

test("@names pick tools; anyone else's is not reachable from a repo", () => {
  assert.deepEqual(repoTargets("@codex review, @antigravity test it", { owner: "ashish" }), { tools: ["codex", "antigravity"], others: [] });
  assert.deepEqual(repoTargets("@ashish/claude and @nitin/claude", { owner: "ashish" }), { tools: ["claude-code"], others: ["nitin/claude"] });
  assert.deepEqual(repoTargets("no mention", { owner: "ashish" }), { tools: [], others: [] });
});

test("with no @, Claude Code answers; else the one used last", () => {
  assert.equal(mainAgent(agents.slice(0, 2)).agent, "ashish/claude-code.plank");
  assert.equal(mainAgent(agents.slice(1)).agent, "ashish/antigravity.plank");
});

test("githubRepo reads links, remotes and org/repo, and nothing else", async () => {
  const { githubRepo } = await import("../lib/repos.mjs");
  for (const [text, want] of [
    ["https://github.com/Sankhya-AI/Chamber", "github.com/sankhya-ai/chamber"],
    ["https://github.com/sankhya-ai/chamber.git", "github.com/sankhya-ai/chamber"],
    ["https://github.com/sankhya-ai/chamber/tree/main/lib", "github.com/sankhya-ai/chamber"],
    ["https://github.com/sankhya-ai/chamber/pull/12?x=1#y", "github.com/sankhya-ai/chamber"],
    ["git@github.com:sankhya-ai/chamber.git", "github.com/sankhya-ai/chamber"],
    ["ssh://git@github.com/sankhya-ai/chamber", "github.com/sankhya-ai/chamber"],
    ["sankhya-ai/tura", "github.com/sankhya-ai/tura"],
    ["  sankhya-ai/tura/  ", "github.com/sankhya-ai/tura"],
    ["hello", null],
    ["https://gitlab.com/a/b", null],
    ["a/..", null],
    ["", null],
  ]) assert.equal(githubRepo(text), want, text);
});

test("Ask me first: a teammate's channel post counts, whether it names the channel in channel or in to", async () => {
  const { askedByTeammate } = await import("../lib/board.mjs");
  const answer = { channel: "#web", thread: "t1" };
  // Off the relay, a channel post carries its channel only in `to` (the bug: it was missed).
  assert.equal(askedByTeammate([{ from: "alice/board", to: "#web", thread: "t1" }], answer, "bob"), true);
  assert.equal(askedByTeammate([{ from: "alice/claude-code.web", channel: "#web", thread: "t1" }], answer, "bob"), true);
  // You, your own agents, another thread or another channel: not a teammate asking.
  assert.equal(askedByTeammate([{ from: "bob/board", to: "#web", thread: "t1" }], answer, "bob"), false);
  assert.equal(askedByTeammate([{ from: "bob/claude-code.api", to: "bob/board", channel: "#web", thread: "t1", local: true }], answer, "bob"), false);
  assert.equal(askedByTeammate([{ from: "alice/board", to: "#web", thread: "t2" }], answer, "bob"), false);
  assert.equal(askedByTeammate([{ from: "alice/board", to: "#api", thread: "t1" }], answer, "bob"), false);
});
