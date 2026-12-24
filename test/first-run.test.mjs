// The first minutes: a bad invite says so instead of joining nothing, and "just me" works without a relay.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { checkInvite, diagnose } from "../lib/client.mjs";
import { Invite } from "../lib/protocol.mjs";

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const relay = (relayAnswer, enrollAnswer) => async (url) => (String(url).endsWith("/v1/relay") ? relayAnswer() : enrollAnswer());

test("an invite is checked before joining", async () => {
  const invite = Invite.create("https://chamber.acme.workers.dev");
  const good = () => answer({ claimed: true, version: 14 });
  await checkInvite(invite, { fetchImpl: relay(good, () => answer({ version: 3, status: "none" })) });
  await checkInvite(invite, { fetchImpl: relay(good, () => answer({ error: "this chamber has no personal invites" }, 404)) });
  await checkInvite(invite, { fetchImpl: relay(() => answer({}, 429), () => answer({}, 429)) }); // over its quota: joining can still wait
  const refused = (fetchImpl, why) => assert.rejects(checkInvite(invite, { fetchImpl }), why);
  await refused(async () => { throw new TypeError("fetch failed"); }, /Can't reach this team \(chamber\.acme\.workers\.dev\)/);
  await refused(relay(() => new Response("nope", { status: 404 }), good), /no Chamber team at/);
  await refused(relay(() => new Response("<html>hello</html>"), good), /isn't a Chamber team/);
  await refused(relay(good, () => answer({ error: "you were removed from this chamber by its admin" }, 403)), /admin removed you/);
  await refused(relay(good, () => answer({ error: "joining needs your invite's personal pass" }, 403)), /doesn't work any more/);
  assert.throws(() => Invite.fromInput("hello there"), /doesn't look like a Chamber invite/);
});

test("a relay over its free daily quota is named as that, not as a proxy problem", async () => {
  const invite = await Invite.create("https://chamber.acme.workers.dev").ready();
  const up = () => answer({ claimed: true });
  const crash = () => new Response("<title>Worker threw exception</title>", { status: 500 });
  assert.match(await diagnose(invite.relay, { invite, fetchImpl: relay(up, crash) }), /daily quota.*resets at 00:00 UTC/);
  assert.match(await diagnose(invite.relay, { invite, fetchImpl: relay(up, () => answer({ agents: [] })) }), /connection keeps dropping/);
});

test("a new computer: setup refuses a dead invite and saves nothing; just me never needs a relay", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "chamber-first-"));
  const port = await new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port: p } = s.address();
      s.close(() => resolve(p));
    });
  });
  const board = spawn(process.execPath, ["--no-warnings", "bin/chamber.mjs", "board", "--port", String(port), "--no-open"], { env: { ...process.env, HOME: home, CHAMBER_HOME: join(home, ".chamber") }, stdio: "ignore" });
  t.after(() => board.kill());
  const base = `http://127.0.0.1:${port}`;
  const get = (path) => fetch(base + path);
  let token = "";
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-chamber-token": token }, body: JSON.stringify(body) });
  for (let i = 0; i < 100 && !(await get("/api/board").catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 100));
  token = (await (await get("/api/board/session")).json()).token;

  const dead = await post("/api/board/onboarding/join", { invite: String(Invite.create("http://127.0.0.1:9")), name: "maya" });
  assert.equal(dead.status, 400);
  assert.match((await dead.json()).detail, /Can't reach this team/);
  assert.equal(existsSync(join(home, ".chamber", "config.json")), false, "still not in a chamber");

  assert.equal((await post("/api/board/onboarding/solo", { name: "maya" })).status, 200);
  for (const path of ["", "/members", "/memory", "/memory/file?path=MEMORY.md", "/memory/history", "/memory/search?q=x", "/memory/dreams", "/feed", "/requests", "/rooms", "/work", "/activity", "/away", "/gates", "/agents/kinds", "/agents/found"]) {
    const r = await get(`/api/board${path}`);
    assert.equal(r.status, 200, `${path}: ${r.status} ${r.ok ? "" : await r.text()}`);
  }
});

test("the README's install line works in every Claude Code that has plugins", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /claude plugin marketplace add sankhya-ai\/chamber && claude plugin install chamber@chamber/);
  assert.doesNotMatch(readme, /plugin install chamber --marketplace/, "only newer versions know --marketplace");
});
