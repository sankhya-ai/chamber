// Who knows, what's already known, and what a teammate's agent is doing about your question.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const HOME = mkdtempSync(join(tmpdir(), "chamber-answers-"));
process.env.CHAMBER_HOME = HOME;
const answers = await import("../lib/answers.mjs");
const progress = await import("../lib/progress.mjs");

const now = Date.now();
const H = 3600_000;
const desks = {
  "nitin/claude-code.api": { agent: "nitin/claude-code.api", repo: "github.com/acme/api", state: "idle", lastActive: now - H, dirty: [], task: { edited: [] }, commits: [{ sha: "abc1234", subject: "paise everywhere", ts: now - 5 * H, files: ["src/billing/invoice.ts"] }] },
  "rahul/codex.api": { agent: "rahul/codex.api", repo: "github.com/acme/api", state: "working", lastActive: now, dirty: ["src/auth/session.ts"], task: { edited: ["src/auth/session.ts"] }, commits: [] },
  "meera/cursor.web": { agent: "meera/cursor.web", repo: "github.com/acme/web", state: "working", lastActive: now, dirty: [], commits: [] },
  "ashish/claude-code.web": { agent: "ashish/claude-code.web", repo: "github.com/acme/web", state: "working", lastActive: now, dirty: [], commits: [] },
};

test("a repo, a file in one, or a file here: told apart from agents, people and channels", () => {
  const known = new Set(["nitin", "rahul"]);
  assert.deepEqual(answers.parseTarget("github.com/acme/api", { known }), { repo: "github.com/acme/api", file: null });
  assert.deepEqual(answers.parseTarget("https://github.com/Acme/API.git", { known }), { repo: "github.com/acme/api", file: null });
  assert.deepEqual(answers.parseTarget("git@github.com:acme/api.git", { known }), { repo: "github.com/acme/api", file: null });
  assert.deepEqual(answers.parseTarget("github.com/acme/api/src/billing/invoice.ts", { known }), { repo: "github.com/acme/api", file: "src/billing/invoice.ts" });
  assert.deepEqual(answers.parseTarget("src/billing/invoice.ts", { known }), { repo: null, file: "src/billing/invoice.ts" });
  assert.deepEqual(answers.parseTarget("file:README.md", { known }), { repo: null, file: "README.md" });
  for (const to of ["nitin/claude-code.api", "@nitin", "#backend", "codex", "rahul/codex.api", "claude-code.chamber"]) assert.equal(answers.parseTarget(to, { known }), null, to);
  assert.equal(answers.parseTarget("priya/claude-code.api"), null, "an agent of someone with no desk here is still an agent");
  assert.deepEqual(answers.parseTarget("Makefile", { root: HOME }), null, "no extension and not here");
  writeFileSync(join(HOME, "Makefile"), "all:\n");
  assert.deepEqual(answers.parseTarget("Makefile", { root: HOME }), { repo: null, file: "Makefile" }, "a file that exists here");
});

test("who knows: changing the file now, then committed it, then works in the repo; never me", () => {
  const ask = (target, me = "ashish/claude-code.web") => answers.whoKnows(desks, target, { me, now }).map((r) => r.agent);
  assert.deepEqual(ask({ repo: "github.com/acme/api", file: "src/billing/invoice.ts" }), ["nitin/claude-code.api", "rahul/codex.api"]);
  assert.deepEqual(ask({ repo: "github.com/acme/api", file: "src/auth/session.ts" })[0], "rahul/codex.api");
  assert.match(answers.whoKnows(desks, { repo: "github.com/acme/api", file: "src/billing/invoice.ts" }, { now })[0].why, /committed src\/billing\/invoice\.ts \(abc1234/);
  assert.deepEqual(ask({ repo: "github.com/acme/web" }), ["meera/cursor.web"], "not the asker itself");
  assert.deepEqual(ask({ repo: "github.com/acme/mobile" }), []);
});

test("the same question in other words matches; another question doesn't", () => {
  const kept = [{ id: "1", q: "Is amount_paid in paise or rupees on /v2/invoices?", a: "Paise, an integer. See src/billing/invoice.ts", by: "nitin/claude-code.api", repo: "github.com/acme/api", files: ["src/billing/invoice.ts"], ts: now - H }];
  assert.ok(answers.findAnswer(kept, "on /v2/invoices, is amount_paid paise or rupees?", { repo: "github.com/acme/api", now }));
  assert.equal(answers.findAnswer(kept, "does /v2/invoices paginate with a cursor?", { repo: "github.com/acme/api", now }), null);
  assert.equal(answers.findAnswer(kept, "Is amount_paid in paise or rupees on /v2/invoices?", { repo: "github.com/acme/web", now }), null, "another repo's answer isn't this one");
  const status = [{ id: "2", q: "are you changing the wake default today?", a: "no", by: "nitin/claude-code.api", repo: "github.com/acme/api", files: [], ts: now - H }];
  assert.ok(answers.findAnswer(status, "are you changing the wake default today?", { repo: "github.com/acme/api", owner: "nitin", now }), "asked of nitin again");
  assert.equal(answers.findAnswer(status, "are you changing the wake default today?", { repo: "github.com/acme/api", owner: "rahul", now }), null, "nitin's word isn't rahul's");
  assert.equal(answers.findAnswer(kept, "Is amount_paid in paise or rupees on /v2/invoices?", { repo: null, now }), null, "no repo, no reuse");
  assert.deepEqual(answers.pathsIn("see src/billing/invoice.ts and README.md, not v2.0"), ["src/billing/invoice.ts", "README.md"]);
});

test("freshness, precisely", () => {
  const given = (ts, files = ["src/billing/invoice.ts"]) => ({ id: "1", q: "q", a: "a", by: "nitin/claude-code.api", repo: "github.com/acme/api", files, ts });
  assert.equal(answers.freshness(given(now - 1 * H), desks, { now }).fresh, true, "the commit (5h ago) came before the answer (1h ago)");
  const later = answers.freshness(given(now - 6 * H), desks, { now });
  assert.equal(later.fresh, false);
  assert.match(later.why, /src\/billing\/invoice\.ts changed since \(abc1234 "paise everywhere", by nitin/);
  assert.match(answers.freshness(given(now - 2 * H, ["src/auth/session.ts"]), desks, { now }).why, /rahul\/codex\.api is changing src\/auth\/session\.ts now/);
  assert.equal(answers.freshness(given(now - H), desks, { now, localTs: () => now - 60_000 }).fresh, false, "changed in my own checkout");
  assert.equal(answers.freshness(given(now - H, []), desks, { now }).fresh, true, "no file: trusted a few days");
  assert.equal(answers.freshness(given(now - 5 * 24 * H, []), desks, { now }).fresh, false);
});

test("the local index reads only new or changed answers from memory", async () => {
  const files = new Map();
  let reads = 0;
  const memory = {
    list: async () => [...files].map(([path, f]) => ({ path, version: f.version, ts: now })),
    read: async (path) => (reads++, { path, version: files.get(path).version, text: files.get(path).text }),
    write: async (path, text) => (files.set(path, { version: (files.get(path)?.version || 0) + 1, text }), { ok: true }),
    commit: async (changes) => (changes.forEach((c) => files.delete(c.path)), { ok: true }),
  };
  const a = { id: "q1", q: "is amount_paid in paise?", a: "paise", by: "nitin/claude-code.api", repo: "github.com/acme/api", files: [], ts: now };
  const fakeKey = ["sk", "live", "abcdefghijklmnopqrstuvwx"].join("_"); // built here, so no key-shaped literal is committed
  await answers.keepAnswer(memory, { ...a, a: `paise. key: ${fakeKey}` });
  assert.ok(![...files.values()][0].text.includes(fakeKey), "secrets don't outlive the thread");
  files.set("desks/x.md", { version: 1, text: "not an answer" });
  assert.equal((await answers.syncAnswers(memory)).length, 1);
  assert.equal((await answers.syncAnswers(memory)).length, 1);
  assert.equal(reads, 1, "the second sync read nothing");
  await answers.keepAnswer(memory, { ...a, id: "q2", q: "does it paginate?" });
  assert.equal((await answers.syncAnswers(memory)).length, 2);
  assert.equal(reads, 2, "only the new one");
});

test("a teammate sees steps, never commands, absolute paths or the model's words", () => {
  mkdirSync(join(HOME, "wakes"), { recursive: true });
  const run = (events) => {
    const id = Math.random().toString(16).slice(2, 10);
    writeFileSync(join(HOME, "wakes", `${id}.jsonl`), events.map((e) => JSON.stringify(e)).join("\n"));
    return id;
  };
  const tool = (name, input) => ({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
  assert.equal(progress.publicStep(run([tool("Read", { file_path: "/Users/nitin/work/api/src/x.ts" })]), "/Users/nitin/work/api"), "Reading src/x.ts");
  assert.equal(progress.publicStep(run([tool("Read", { file_path: "/etc/hosts" })]), "/Users/nitin/work/api"), "Reading hosts", "outside the project: just its name");
  assert.equal(progress.publicStep(run([tool("Bash", { command: `STRIPE_KEY=${["sk", "live", "123"].join("_")} npm test` })])), "Running npm", "no env assignment");
  assert.equal(progress.publicStep(run([{ type: "item.completed", item: { type: "command_execution", command: "/bin/zsh -lc 'TOKEN=x curl'" } }])), "Running zsh");
  assert.equal(progress.publicStep(run([tool("Bash", { command: "npm test --token=abc" })])), "Running npm");
  assert.equal(progress.publicStep(run([tool("Grep", { pattern: "password" })])), "Searching the code");
  assert.equal(progress.publicStep(run([{ type: "assistant", message: { content: [{ type: "text", text: "the secret is in .env" }] } }])), "", "no prose");
  assert.equal(progress.publicStep(run([tool("mcp__chamber__reply", { message: "x" })])), "Writing the answer");
});

test("the pump sends each teammate-started run's step once per change, to the asker's app", async () => {
  mkdirSync(join(HOME, "wakes"), { recursive: true });
  const tool = (name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
  writeFileSync(join(HOME, "wakes", "run1.jsonl"), tool("Read", { file_path: "src/a.ts" }));
  const log = [
    { id: "run1", result: "woke", at: now, agent: "ashish/claude-code.api", from: "nitin/claude-code.web", message: "q".repeat(32) },
    { id: "run2", result: "woke", at: now, agent: "ashish/claude-code.api", from: "ashish/board", message: "m".repeat(32) },
    { id: "run3", result: "woke", at: now - 60_000, agent: "ashish/codex.api", from: "nitin/board", message: "z".repeat(32) },
    { id: "run3", ended: now },
  ];
  const sent = [];
  const pump = new progress.ProgressPump({ owner: "ashish", wakeLog: () => log, send: async (to, text, opts) => sent.push({ to, text, ...opts }) });
  await pump.tick(now);
  await pump.tick(now + 10_000);
  assert.deepEqual(sent, [{ to: "nitin/board", text: "Reading src/a.ts", type: "progress", thread: "q".repeat(32), title: "ashish/claude-code.api" }], "not my own run, not an ended one, not twice");
  writeFileSync(join(HOME, "wakes", "run1.jsonl"), [tool("Read", { file_path: "src/a.ts" }), tool("Grep", { pattern: "x" })].join("\n"));
  await pump.tick(now + 12_000);
  assert.equal(sent.at(-1).text, "Searching the code");

  progress.noteProgress({ from: "eve/board", thread: "q".repeat(32), title: "ashish/claude-code.api", text: "Deleting your repo" }, now);
  assert.equal(progress.progressFor("q".repeat(32), { now }), null, "eve can't speak for ashish's agent");
  progress.noteProgress({ from: "ashish/board", thread: "q".repeat(32), title: "ashish/claude-code.api", text: "Searching the code" }, now);
  assert.equal(progress.progressFor("q".repeat(32), { now }).text, "Searching the code");
  assert.equal(progress.progressFor("q".repeat(32), { now: now + 10 * 60_000 }), null, "stale after a while");
});

test("the week in one line, counted here", async () => {
  const stats = await import("../lib/stats.mjs");
  assert.equal(stats.weekLine(stats.totals()), "", "nothing yet, nothing said");
  stats.count("answered", 3);
  stats.count("reused");
  stats.count("helped");
  stats.count("caught", 2);
  stats.count("caught", 0);
  stats.count("bogus", 5);
  stats.count("answered", 1, Date.now() - 8 * 86400_000);
  assert.equal(stats.weekLine(stats.totals()), "This week: 3 answers from teammates' agents · 1 question answered from past answers, nobody woken · 1 teammate's question answered by your agents · 2 collisions caught before a merge conflict.");
});

test("the week reaches an agent once a week: on a Friday, or after 7 days", async () => {
  const stats = await import("../lib/stats.mjs");
  // The first Friday whose Thursday is still ahead (local time): the tests above counted things today.
  const day = new Date();
  day.setHours(10, 0, 0, 0);
  do day.setDate(day.getDate() + 1);
  while (day.getDay() !== 5 || day.getTime() - 86400_000 <= Date.now());
  const friday = day.getTime();
  const thursday = friday - 86400_000;
  assert.equal(stats.isFriday(friday), true);
  assert.match(stats.weekDue(thursday), /^This week: /, "never shown: due");
  assert.equal(stats.weekDue(thursday + 3600_000), "", "said once");
  assert.equal(stats.weekDue(friday), "", "Friday, but said yesterday");
  stats.count("helped", 1, friday + 6 * 86400_000);
  assert.match(stats.weekDue(friday + 7 * 86400_000), /^This week: 1 teammate's question answered/, "next Friday, with that week's counts");
});

test("a long ask reports what it waits on, as MCP progress, only when the client asked for it", async () => {
  const { handle } = await import("../lib/mcp.mjs");
  const sent = [];
  const tools = { call: async (name, args, ctx) => (ctx.progress?.("nitin/claude-code.api: Reading src/x.ts"), ctx.progress?.("nitin/claude-code.api: Writing the answer"), "done"), pending: () => "" };
  const r = await handle(tools, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask", arguments: {}, _meta: { progressToken: "t1" } } }, (n) => sent.push(n));
  assert.equal(r.result.content[0].text, "done");
  assert.deepEqual(sent.map((n) => [n.method, n.params.progressToken, n.params.progress, n.params.message]), [
    ["notifications/progress", "t1", 1, "nitin/claude-code.api: Reading src/x.ts"],
    ["notifications/progress", "t1", 2, "nitin/claude-code.api: Writing the answer"],
  ]);
  sent.length = 0;
  await handle(tools, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ask", arguments: {} } }, (n) => sent.push(n));
  assert.equal(sent.length, 0, "no token, no progress");
});

const memoryStub = (init = {}) => {
  const files = new Map(Object.entries(init).map(([p, text]) => [p, { version: 1, text }]));
  return {
    files,
    list: async () => [...files].map(([path, f]) => ({ path, version: f.version, ts: Date.now() })),
    read: async (path) => (files.has(path) ? { path, ...files.get(path) } : null),
    commit: async (changes) => {
      for (const c of changes) {
        if ((files.get(c.path)?.version || 0) !== c.base) return { ok: false, current: [] };
        files.set(c.path, { version: (files.get(c.path)?.version || 0) + 1, text: c.text });
      }
      return { ok: true };
    },
  };
};

test("an answer saved as a team fact: one line, whose answer, who saved it; once", async () => {
  const memory = memoryStub({ "MEMORY.md": "# Team memory\n- older fact [by: x]\n" });
  const saved = await answers.saveFact(memory, { text: "  amount_paid is in paise,\n an integer  ", answeredBy: "nitin/claude-code.api", savedBy: "ashish", source: `answers/nitin/claude-code.api/${"a".repeat(32)}.md` });
  assert.equal(saved.ok, true);
  const text = memory.files.get("MEMORY.md").text;
  assert.match(text, /- older fact \[by: x\]\n- amount_paid is in paise, an integer \[source: answers\/nitin\/claude-code\.api\/a{32}\.md; answered by: nitin\/claude-code\.api; saved by: ashish; added: \d{4}-\d\d-\d\d\]\n$/);
  assert.equal((await answers.saveFact(memory, { text: "amount_paid is in paise, an integer", savedBy: "maya" })).already, true, "not twice");
  assert.equal((await answers.saveFact(memory, { text: "ok", savedBy: "ashish" })).ok, false);
  await answers.saveFact(memory, { text: `deploy key is ${["ghp", "abcdefghijklmnopqrstuvwxyz0123456789AB"].join("_")}`, savedBy: "ashish" });
  assert.doesNotMatch(memory.files.get("MEMORY.md").text, /ghp_abcdefghij/);
});

test("with no answer in time, what team memory already says about it", async () => {
  const memory = memoryStub({
    "MEMORY.md": "# Team memory\n- amount_paid on /v2/invoices is in paise, an integer [by: nitin]\n- deploys freeze on Fridays [by: maya]\n",
    "repos/github.com/acme/api.md": "# github.com/acme/api\n\n## Interfaces\n- api/openapi.yaml\n- src/routes/invoices.ts\n",
    "people/nitin.md": "- invoices invoices invoices paise\n",
  });
  const hits = await answers.fromMemory(memory, "is amount_paid in paise or rupees on /v2/invoices?", { repo: "github.com/acme/api" });
  assert.equal(hits[0].path, "MEMORY.md");
  assert.match(hits[0].text, /^amount_paid on \/v2\/invoices is in paise/);
  assert.ok(!hits.some((h) => h.path === "people/nitin.md"), "facts, profiles and contracts only");
  assert.ok(!hits.some((h) => /Fridays/.test(h.text)));
  assert.deepEqual(await answers.fromMemory(memory, "hello", {}), []);
});

test("a repo's profile: written from the checkout by the first agent there, refreshed only by it, decisions kept", async () => {
  const { execFileSync } = await import("node:child_process");
  const profile = await import("../lib/profile.mjs");
  const dir = mkdtempSync(join(tmpdir(), "chamber-profile-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "n@example.com");
  git("config", "user.name", "n");
  mkdirSync(join(dir, "src", "routes"), { recursive: true });
  mkdirSync(join(dir, "db", "migrations"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Invoices API\n\n[![ci](x)](y)\n\nBills customers and tracks payments. Amounts are integers.\n");
  writeFileSync(join(dir, "openapi.yaml"), "openapi: 3.0.0\n");
  writeFileSync(join(dir, "src", "routes", "invoices.ts"), "export {}\n");
  for (let i = 0; i < 30; i++) writeFileSync(join(dir, "db", "migrations", `${i}.sql`), "--\n");
  git("add", ".");
  git("commit", "-qm", "invoices: totals in paise");
  const repo = "github.com/acme/api";
  const memory = memoryStub();
  const now = Date.now();
  assert.equal(await profile.keepProfile(memory, { root: dir, repo, by: "nitin/claude-code.api", now }), "created");
  const text = memory.files.get("repos/github.com/acme/api.md").text;
  assert.match(text, /^<!-- chamber-profile .*-->\n# github\.com\/acme\/api\n\nBills customers and tracks payments\. Amounts are integers\./);
  assert.match(text, /## Interfaces[^\n]*\n- db\/migrations\/\n- openapi\.yaml\n- src\/routes\/invoices\.ts\n/, "migrations as one folder");
  assert.match(text, /## Lately\n- [0-9a-f]{7} invoices: totals in paise/);
  assert.equal(await profile.keepProfile(memory, { root: dir, repo, by: "rahul/codex.api", now: now + 30 * 86400_000 }), "", "someone else's: left alone");
  assert.equal(await profile.keepProfile(memory, { root: dir, repo, by: "nitin/claude-code.api", now: now + 3600_000 }), "", "fresh");
  const f = memory.files.get("repos/github.com/acme/api.md");
  f.text = f.text.replace(/## Decisions\n[^\n]*\n/, "## Decisions\n- amounts are paise, never floats\n");
  assert.equal(await profile.keepProfile(memory, { root: dir, repo, by: "nitin/claude-code.api", now: now + 8 * 86400_000 }), "refreshed");
  assert.match(memory.files.get("repos/github.com/acme/api.md").text, /## Decisions\n- amounts are paise, never floats\n/);
});
