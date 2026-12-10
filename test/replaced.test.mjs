// Two sessions with one agent's name (two Codex windows in one project) must not knock each other
// off the relay in a loop: on 2 Dec 2026 seven did, once a second, and spent the free plan's
// daily Durable Object reads by the next morning. The one replaced waits until the name is free.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer as netServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

process.env.CHAMBER_REPLACED_RECHECK_MS = "1000";
process.env.CHAMBER_TRANSPORT = "ws";

const { LineClient } = await import("../lib/client.mjs");
const { Invite } = await import("../lib/protocol.mjs");

const SERVE = resolve(import.meta.dirname, "..", "relay", "serve.mjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((done) => {
  const server = netServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});

// Every socket a client opens, counted.
let opened = 0;
const Native = globalThis.WebSocket;
globalThis.WebSocket = class extends Native {
  constructor(...args) {
    super(...args);
    opened++;
  }
};

let relay;
let port;
const clients = [];

before(async () => {
  port = await freePort();
  relay = spawn(process.execPath, [SERVE], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), CHAMBER_RELAY_DATA: mkdtempSync(join(tmpdir(), "chamber-replaced-")) },
    stdio: "ignore",
    detached: true,
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/v1/relay`)).ok) break;
    } catch {}
    await sleep(500);
  }
});

after(() => {
  for (const client of clients) client.close();
  try { process.kill(-relay.pid, "SIGKILL"); } catch {}
  setTimeout(() => process.exit(0), 100).unref();
});

test("a session replaced by another with its name steps back, and comes back once the name is free", async () => {
  const invite = await Invite.create(`http://127.0.0.1:${port}`).ready();
  const first = new LineClient(invite, "ashish/codex.plank", { kind: "codex", answers: true });
  clients.push(first);
  first.run();
  await first.ready(20000);

  const second = new LineClient(invite, "ashish/codex.plank", { kind: "codex", answers: true });
  clients.push(second);
  const before = opened;
  second.run();
  await second.ready(20000);

  // Six seconds is six reconnects each under the old backoff; now the first waits.
  await sleep(6000);
  assert.ok(opened - before <= 2, `sockets opened while both were up: ${opened - before}`);
  assert.equal(second.connected, true, "the newer session keeps the name");
  assert.equal(first.connected, false);
  assert.match(first.problem, /another session is connected as ashish\/codex\.plank/);

  // The newer one leaves: the first takes the name back on its next look at the roster.
  second.close();
  await first.ready(10000);
  assert.equal(first.connected, true);
});
