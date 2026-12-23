// The board always there at http://chamber.localhost: what it answers to, and standing aside for one already open.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

process.env.CHAMBER_HOME = mkdtempSync(join(tmpdir(), "chamber-service-"));
const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/chamber.mjs");
const service = await import("../lib/service.mjs");
const { handler } = await import("../lib/server.mjs");

/** GET (or POST) `path` on `port` as a browser at `host` would. */
const ask = (port, host, path, { method = "GET", headers = {}, body = "" } = {}) =>
  new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host, ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => done({ status: res.statusCode, location: res.headers.location, text }));
    });
    req.on("error", fail);
    req.end(body);
  });

test("the board answers to its own names and no others, and takes changes only from its own page", async () => {
  const live = { board: null, follow: false };
  const server = createServer(handler(live, 7878));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    for (const host of ["chamber.localhost", "ui.chamber.localhost", "chamber.localhost:7878", "127.0.0.1:7878"]) assert.equal((await ask(port, host, "/api/board/session")).status, 200, host);
    for (const host of ["evil.example", "chamber.localhost.evil.example", "other.localhost"]) assert.equal((await ask(port, host, "/api/board/session")).status, 403, host);
    const post = (origin) => ask(port, "chamber.localhost", "/api/board/service", { method: "POST", body: '{"on":true}', headers: { origin, "content-type": "application/json", "x-chamber-token": live.sessionToken } });
    assert.equal((await post("http://evil.example")).status, 403);
    assert.match((await post("http://chamber.localhost")).text, /works on a Mac/, "a trial Chamber never installs the real service");
  } finally {
    server.close();
  }
});

test("what macOS is told to run: escaped, on this Mac only, kept alive", { skip: process.platform !== "darwin" }, () => {
  const path = join(process.env.CHAMBER_HOME, "a.plist");
  writeFileSync(path, service.plist({ node: "/a & b/node", bin: "/x/<chamber>.mjs", bundled: true }));
  const read = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8" }));
  assert.deepEqual(read.ProgramArguments, ["/a & b/node", "/x/<chamber>.mjs", "board", "--no-open", "--service"]);
  assert.equal(read.Sockets.web.SockNodeName, "127.0.0.1");
  assert.equal(read.KeepAlive && read.RunAtLoad && read.inetdCompatibility.Wait, true);
  assert.equal(read.EnvironmentVariables.CHAMBER_BUNDLED, "1");
});

test("a board already open keeps its seat: the service waits, and takes over when it closes", async () => {
  const taken = createServer((req, res) => res.end("{}"));
  await new Promise((r) => taken.listen(0, "127.0.0.1", r));
  const { port } = taken.address();
  const child = spawn(process.execPath, [BIN, "board", "--no-open", "--service", "--port", String(port)], { env: process.env, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  try {
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(out, "", "still waiting");
    taken.close();
    taken.closeAllConnections();
    for (let i = 0; i < 100 && !out; i++) await new Promise((r) => setTimeout(r, 100));
    assert.match(out, /^Board: /);
    assert.equal(JSON.parse((await ask(port, `127.0.0.1:${port}`, "/api/board/session")).text).me, "");
  } finally {
    child.kill();
  }
});

test("an update under the running service is noticed once it has settled, not while files are missing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chamber-code-"));
  writeFileSync(join(dir, "a.mjs"), "1");
  let replaced = false;
  void service.codeReplaced({ dir, everyMs: 40 }).then(() => (replaced = true));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(150);
  assert.equal(replaced, false, "same code");
  rmSync(dir, { recursive: true });
  await wait(150);
  assert.equal(replaced, false, "gone for a moment");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(dir);
  writeFileSync(join(dir, "a.mjs"), "22");
  for (let i = 0; i < 50 && !replaced; i++) await wait(40);
  assert.equal(replaced, true);
});
