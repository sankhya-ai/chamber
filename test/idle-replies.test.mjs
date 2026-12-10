import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

process.env.CHAMBER_HOME = mkdtempSync(join(tmpdir(), "chamber-idle-test-"));
const { Inbox } = await import("../lib/inbox.mjs");
const { generateIdleReply, idleResponder } = await import("../lib/idle-replies.mjs");
const { setPolicy, wakeLog } = await import("../lib/wake.mjs");

for (const kind of ["codex", "antigravity"]) {
  test(`${kind}: allowed direct messages get one threaded reply after the agent goes idle`, async () => {
    const agent = `ashish/${kind}.api`;
    const inbox = new Inbox(agent);
    const from = "maya/claude-code.web";
    const now = Date.now();
    const message = { id: "question", text: "What is the unit?", to: agent, from, thread: "contract", ts: now, type: "message" };
    const seed = (...records) => writeFileSync(inbox.path, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
    seed(
      { ...message, id: "channel", to: "#general" },
      { ...message, id: "automated", type: "idle_reply" },
      { ...message, id: "attachment", files: [{ name: "schema.json" }] },
      message,
    );
    let stoppedAt = 0;
    let generated = 0;
    const sent = [];
    const client = {
      agent, connected: true,
      async send(to, text, options) {
        sent.push({ to, text, ...options });
        return { id: "answer", to, thread: options.thread };
      },
    };
    const responder = idleResponder({
      client, inbox, now: () => now, idle: () => stoppedAt, context: () => "The expiry uses seconds.",
      async generate(harness, prompt) {
        generated += 1;
        assert.equal(harness, kind);
        assert.match(prompt, /What is the unit\?/);
        assert.match(prompt, /The expiry uses seconds/);
        if (generated === 2) stoppedAt = 0; // The interactive chat resumed while the model was working.
        return "Seconds.";
      },
    });
    await responder.tick();
    assert.equal(generated, 0);
    setPolicy(agent, { who: ["maya"], can: "work", idleReplies: true });
    await responder.tick();
    assert.equal(generated, 0);
    stoppedAt = now - 4000;
    setPolicy(agent, { who: ["other"], can: "answer" }); // Changing wake rules preserves idle opt-in.
    await responder.tick();
    assert.equal(generated, 0);
    setPolicy(agent, { who: ["maya"], can: "answer" });
    await Promise.all([responder.tick(), responder.tick()]);
    assert.equal(generated, 1);
    assert.deepEqual(sent, [{
      to: from, text: "Seconds.\n\n— automatic reply based on my Chamber desk",
      replyTo: "question", thread: "contract", title: undefined, type: "idle_reply",
    }]);
    assert.deepEqual(inbox.unseen().map((record) => record.id), ["channel", "automated", "attachment"]);
    assert.equal(wakeLog().find((entry) => entry.agent === agent).code, 0);
    seed(message, { ...message, id: "next" });
    await responder.tick();
    assert.equal(generated, 2);
    assert.equal(sent.length, 1);
    assert.deepEqual(inbox.unseen().map((record) => record.id), ["next"]);
    responder.stop();
  });
}

test("standalone model runs use a temporary directory and pass the question through stdin", async () => {
  for (const kind of ["codex", "antigravity"]) {
    const answer = await generateIdleReply(kind, "Chamber question", {
      spawnImpl(bin, args, { cwd }) {
        const child = new EventEmitter();
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        assert.ok(cwd.startsWith(tmpdir()));
        assert.doesNotMatch(args.join(" "), /Chamber question/);
        if (kind === "codex") {
          assert.equal(bin, "codex");
          assert.ok(args.includes("--ignore-user-config"));
          assert.ok(args.includes("shell_tool"));
        } else {
          assert.equal(bin, "agy");
          const agent = readFileSync(join(cwd, ".agents", "agents", "chamber-idle-reply.md"), "utf8");
          assert.match(agent, /tools: \[send_message\]/);
          assert.match(agent, /inheritMcp: false/);
        }
        child.stdin.once("data", (data) => assert.match(String(data), /Chamber question/));
        queueMicrotask(() => {
          child.stdout.end(kind === "codex" ? "Seconds." : JSON.stringify({
            event: "result", result: { status: "SUCCESS", response: "Seconds." },
          }));
          child.emit("close", 0);
        });
        return child;
      },
    });
    assert.equal(answer, "Seconds.");
  }
});
