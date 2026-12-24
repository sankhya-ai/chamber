// My work: your conversations with your agents in their own apps, repo by repo.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const HOME = realpathSync(mkdtempSync(join(tmpdir(), "chamber-conversations-test-")));
process.env.CHAMBER_HOME = HOME;
delete process.env.CHAMBER_GEMINI_HOME;
const { claudeMessages, conversation, conversations, inBrief, workFolders } = await import("../lib/conversations.mjs");
const { repoOf } = await import("../lib/desk.mjs");

const id = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const put = (path, text) => (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, text));
const lines = (list) => list.map((l) => JSON.stringify(l)).join("\n") + "\n";
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "ignore" });

// One repo with a second checkout, and another folder.
const SHOP = join(HOME, "code", "shop");
const TREE = join(HOME, "code", "shop-fixes");
const NOTES = join(HOME, "code", "notes");
for (const d of [SHOP, NOTES]) mkdirSync(d, { recursive: true });
git(SHOP, "init", "-q");
git(SHOP, "commit", "-q", "--allow-empty", "-m", "start");
git(SHOP, "worktree", "add", "-q", TREE);

const at = (s) => new Date(Date.now() - 3600_000 + s * 1000).toISOString();
const claudeFile = (folder, n) => join(HOME, "claude", "projects", folder.replace(/[^A-Za-z0-9]/g, "-"), `${id(n)}.jsonl`);
const user = (s, content, more = {}) => ({ type: "user", uuid: `u${s}`, cwd: SHOP, entrypoint: "cli", timestamp: at(s), message: { role: "user", content }, ...more });
const agent = (s, content) => ({ type: "assistant", uuid: `m${s}`, cwd: SHOP, timestamp: at(s), message: { role: "assistant", content } });
const TALK = [
  user(1, "<system-reminder>secret plumbing</system-reminder>add a cart"),
  agent(2, [{ type: "text", text: "Let me look." }, { type: "tool_use", name: "Read", input: { file_path: "/x/cart.js" } }]),
  user(3, [{ type: "tool_result", content: "file text" }]),
  user(4, "<task-notification>done</task-notification>", { origin: { kind: "task-notification" } }),
  user(5, "a helper's prompt", { isSidechain: true }),
  { type: "attachment", uuid: "q", timestamp: at(6), attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: "and a checkout" } },
  { type: "attachment", uuid: "q2", timestamp: at(6), attachment: { type: "queued_command", commandMode: "task-notification", origin: { kind: "task-notification" }, prompt: "not said by anyone" } },
  agent(7, [{ type: "text", text: "Both are in." }]),
  { type: "ai-title", aiTitle: "Cart and checkout" },
];
put(claudeFile(SHOP, 1), lines(TALK));
put(claudeFile(SHOP, 2), lines([user(1, "run by a script", { entrypoint: "sdk-cli" })]));
put(claudeFile(NOTES, 3), lines([user(1, "tidy my notes", { cwd: NOTES })]));
put(join(HOME, "claude", "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id(1), cwd: SHOP, status: "busy", kind: "interactive" }));

const rollout = join(HOME, "codex", "sessions", "r.jsonl");
put(rollout, lines([
  { type: "event_msg", timestamp: at(10), payload: { type: "user_message", message: "check the prices" } },
  { type: "response_item", timestamp: at(11), payload: { type: "function_call" } },
  { type: "event_msg", timestamp: at(12), payload: { type: "agent_message", message: "They match." } },
]));
const codex = new DatabaseSync(join(HOME, "codex", "state_5.sqlite"));
codex.exec("CREATE TABLE threads (id TEXT, cwd TEXT, title TEXT, source TEXT, updated_at INTEGER, rollout_path TEXT, archived INTEGER)");
const thread = codex.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, 0)");
const secs = Math.floor(Date.now() / 1000) - 600;
thread.run(id(4), TREE, "check the prices", "cli", secs, rollout);
thread.run(id(5), SHOP, "run by Chamber", "exec", secs, rollout);
thread.run(id(6), SHOP, "a helper", '{"subagent":{}}', secs, rollout);
codex.close();

const agy = join(HOME, "gemini", "antigravity");
put(join(agy, "brain", id(7), ".system_generated", "logs", "transcript_full.jsonl"), lines([
  { step_index: 0, type: "USER_INPUT", created_at: at(20), content: "<USER_REQUEST>\ndraw the logo\n</USER_REQUEST>\n<ADDITIONAL_METADATA>local time</ADDITIONAL_METADATA>" },
  { step_index: 1, type: "PLANNER_RESPONSE", created_at: at(21), content: "", tool_calls: [{ name: "run_command", args: {} }] },
  { step_index: 2, type: "GENERIC", created_at: at(22), content: "output" },
  { step_index: 3, type: "PLANNER_RESPONSE", created_at: at(23), content: "Drawn." },
]));
const summaries = new DatabaseSync(join(agy, "conversation_summaries.db"));
summaries.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, workspace_uris TEXT, last_modified_time TEXT, parent_conversation_id TEXT)");
const summary = summaries.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)");
const when = new Date().toISOString().replace("T", " ").replace("Z", "+00:00");
const uris = JSON.stringify([pathToFileURL(SHOP).href]);
summary.run(id(7), "Logo", uris, when, "");
summary.run(id(8), "", uris, when, ""); // a batch job's
summary.run(id(9), "Chamber: fix it", uris, when, ""); // Chamber's own
summaries.close();

const work = async () => workFolders([], await conversations({ fresh: true }), { nameOf: (p) => p.split("/").pop(), repoAt: repoOf });

test("each repo has the conversations you had there, with every agent", async () => {
  const folders = await work();
  assert.deepEqual(folders.map((f) => f.name).sort(), ["notes", "shop"]);
  const shop = folders.find((f) => f.name === "shop");
  assert.deepEqual(shop.conversations.map((c) => `${c.tool}: ${c.title}`).sort(), ["antigravity: Logo", "claude-code: Cart and checkout", "codex: check the prices"]);
  assert.ok(shop.paths.includes(TREE), "a worktree is the same repo");
  const claude = shop.conversations.find((c) => c.tool === "claude-code");
  assert.deepEqual([claude.open, claude.busy], [true, true]);
  assert.equal(folders.find((f) => f.name === "notes").conversations[0].title, "tidy my notes");
});

test("a conversation reads as what you said and what the agent said", async () => {
  const shop = (await work()).find((f) => f.name === "shop");
  const said = async (tool) => (await conversation(shop.conversations.find((c) => c.tool === tool))).messages.map((m) => [m.who, m.text, m.steps]);
  assert.deepEqual(await said("claude-code"), [["you", "add a cart", 0], ["agent", "Let me look.", 0], ["you", "and a checkout", 1], ["agent", "Both are in.", 0]]);
  assert.deepEqual(await said("codex"), [["you", "check the prices", 0], ["agent", "They match.", 1]]);
  assert.deepEqual(await said("antigravity"), [["you", "draw the logo", 0], ["agent", "Drawn.", 1]]);
});

test("in brief, each of the agent's turns is where it ended up", () => {
  const text = lines([user(1, "go"), agent(2, [{ type: "text", text: "Looking." }, { type: "tool_use", name: "Bash", input: {} }]), agent(3, [{ type: "text", text: "Done." }]), user(4, "thanks")]);
  assert.deepEqual(inBrief(claudeMessages(text).messages).map((m) => [m.text, m.steps]), [["go", 0], ["Done.", 1], ["thanks", 0]]);
});

test("an app that keeps its conversations differently is just not shown", async () => {
  put(join(HOME, "codex", "state_6.sqlite"), "not a database");
  const shop = (await work()).find((f) => f.name === "shop");
  assert.deepEqual([...new Set(shop.conversations.map((c) => c.tool))].sort(), ["antigravity", "claude-code"]);
});

test("a repo's timeline has all its agents in time order, one of them in full, and says when nothing changed", async () => {
  const { Board, SOLO_RELAY } = await import("../lib/board.mjs");
  const { Invite } = await import("../lib/protocol.mjs");
  const { saveConfig, loadConfig } = await import("../lib/inbox.mjs");
  saveConfig(Invite.create(SOLO_RELAY), "maya");
  const board = new Board(loadConfig());
  const all = await board.workTimeline(TREE);
  const texts = all.messages.map((m) => m.text);
  assert.deepEqual(texts, ["add a cart", "Let me look.", "and a checkout", "Both are in.", "draw the logo", "Drawn."]);
  assert.deepEqual(all.messages.map((m) => m.ts), all.messages.map((m) => m.ts).toSorted((a, b) => a - b));
  assert.equal((await board.workTimeline(SHOP, { version: all.version })).same, true);
  const one = await board.workTimeline(SHOP, { only: `antigravity:${id(7)}` });
  assert.deepEqual(one.messages.map((m) => m.text), ["draw the logo", "Drawn."]);
  appendFileSync(claudeFile(SHOP, 1), lines([user(30, "one more thing")]));
  const next = await board.workTimeline(SHOP, { fresh: true }); // Sync: at once, not when the kept list runs out
  assert.equal(next.messages.at(-1).text, "one more thing");
  assert.deepEqual((await board.workTimeline(join(HOME, "elsewhere"))).messages, [], "only folders you work in");
});
