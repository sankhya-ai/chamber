// The app hears of changes as they happen: one coalesced event per burst, only for what it shows.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { kindOf, LiveEvents } from "../lib/live.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("which changes the app cares about", () => {
  assert.equal(kindOf("agents/ashish__codex/inbox.jsonl"), "messages");
  assert.equal(kindOf("agents/ashish__board/sent.jsonl"), "messages");
  assert.equal(kindOf("progress.json"), "progress");
  assert.equal(kindOf("wakes/abc.jsonl"), "activity");
  assert.equal(kindOf("local/queue/ashish__codex/abc.json"), "activity", "a message waiting for its agent to start");
  assert.equal(kindOf("agents/ashish__codex/activity.jsonl"), "activity", "an open session taking a step");
  assert.equal(kindOf("progress.json.tmp"), null, "a write in progress");
  assert.equal(kindOf("hub/hub.log"), null);
  assert.equal(kindOf("answers.json"), null);
});

test("a burst of writes is one event; the stream closes cleanly with its last listener", async () => {
  const home = mkdtempSync(join(tmpdir(), "chamber-live-"));
  mkdirSync(join(home, "agents", "ashish__codex"), { recursive: true });
  const events = new LiveEvents({ home: () => home, delayMs: 120 });
  const req = new EventEmitter();
  const res = Object.assign(new EventEmitter(), { frames: [], writeHead() {}, write(f) { this.frames.push(f); } });
  events.serve(req, res);
  assert.equal(res.frames[0], "retry: 2000\n\n");
  await sleep(150); // the watcher settles
  for (let i = 0; i < 5; i++) appendFileSync(join(home, "agents", "ashish__codex", "inbox.jsonl"), `{"i":${i}}\n`);
  writeFileSync(join(home, "hub.log"), "noise");
  let changes = [];
  for (let i = 0; i < 40 && !changes.length; i++) {
    await sleep(50);
    changes = res.frames.filter((f) => f.startsWith("event: change"));
  }
  await sleep(300);
  changes = res.frames.filter((f) => f.startsWith("event: change"));
  assert.equal(changes.length, 1, "coalesced");
  assert.deepEqual(JSON.parse(changes[0].split("data: ")[1]).kinds, ["messages"]);

  req.emit("close");
  assert.equal(events.clients.size, 0);
  assert.equal(events.watcher, null, "no watcher left running");
});
