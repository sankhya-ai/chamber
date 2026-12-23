// Chamber always there in your browser, at http://chamber.localhost (Mac).
//
// macOS (launchd) holds the address and keeps the board running: from login, after a crash, after
// a restart. The address takes no setup: names ending in .localhost are always this computer, and
// launchd may hold port 80 for a person's own service, here only on 127.0.0.1, so nobody else on
// the network reaches it. It hands the board the open port as its standard input (server.mjs).
//
//   ~/Library/LaunchAgents/com.turalearn.chamber.ui.plist     `chamber ui` writes it, `chamber ui --off` removes it

import { execFileSync } from "node:child_process";
import { existsSync, fstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ROOT } from "./inbox.mjs";
import { LineError } from "./protocol.mjs";

const LABEL = "com.turalearn.chamber.ui";
/** The names the board answers to, besides 127.0.0.1. Browsers send .localhost nowhere but here. */
export const NAMES = ["chamber.localhost", "ui.chamber.localhost"];
export const UI_URL = `http://${NAMES[0]}`;

const plistPath = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const domain = () => `gui/${userInfo().uid}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const launchctl = (...args) => execFileSync("launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** A Chamber in a home of its own through the environment (tests, a trial) never touches the real one's service. */
export const supported = () => process.platform === "darwin" && !process.env.CHAMBER_HOME;
export const installed = () => supported() && existsSync(plistPath());

/** Where to send a person's browser: the address that's always there, else the board's own. */
export const uiUrl = (port = 7878) => (installed() && port === 7878 ? UI_URL : `http://127.0.0.1:${port}`);

/** The open port launchd handed this process, if it did. */
export function handedPort() {
  try {
    return fstatSync(0).isSocket() ? 0 : null;
  } catch {
    return null;
  }
}

/** The chamber to run: the copy that updates itself when there is one, so a clone can change branch under it. */
function cli() {
  const own = resolve(fileURLToPath(import.meta.url), "../../bin/chamber.mjs");
  if (process.env.CHAMBER_BUNDLED) return own;
  return existsSync(join(ROOT, "app", "lib", "service.mjs")) ? join(ROOT, "app", "bin", "chamber.mjs") : own;
}

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function plist({ node = process.execPath, bin = cli(), log = join(ROOT, "ui.log"), bundled = Boolean(process.env.CHAMBER_BUNDLED) } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(bin)}</string><string>board</string><string>--no-open</string><string>--service</string></array>
${bundled ? "  <key>EnvironmentVariables</key><dict><key>CHAMBER_BUNDLED</key><string>1</string></dict>\n" : ""}  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Sockets</key><dict><key>web</key><dict>
    <key>SockNodeName</key><string>127.0.0.1</string><key>SockServiceName</key><string>80</string><key>SockType</key><string>stream</string>
  </dict></dict>
  <key>inetdCompatibility</key><dict><key>Wait</key><true/></dict>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`;
}

/** Whether a board answers at `url`. */
export async function answers(url, ms = 2000) {
  try {
    const response = await fetch(`${url}/api/board/session`, { signal: AbortSignal.timeout(ms) });
    return Boolean((await response.json()).token);
  } catch {
    return false;
  }
}

function unload() {
  try {
    launchctl("bootout", `${domain()}/${LABEL}`);
  } catch {} // it wasn't loaded
}

/** Keep the board running from now on, and return its address once it answers. */
export async function install({ waitMs = 30_000 } = {}) {
  if (!supported()) throw new LineError("keeping Chamber running at an address of its own works on a Mac; here, run chamber board and leave it open");
  const path = plistPath();
  mkdirSync(dirname(path), { recursive: true });
  const text = plist();
  const same = existsSync(path) && readFileSync(path, "utf8") === text;
  if (same && (await answers(UI_URL))) return UI_URL;
  writeFileSync(path, text);
  unload();
  let problem = "";
  for (let i = 0; i < 20; i++) {
    try {
      launchctl("bootstrap", domain(), path);
      problem = "";
      break;
    } catch (error) {
      problem = String(error.stderr || error.message).trim(); // the old one is still on its way out
      await sleep(300);
    }
  }
  if (problem) throw new LineError(`macOS didn't start it: ${problem}`);
  for (const end = Date.now() + waitMs; Date.now() < end; await sleep(300)) {
    if (await answers(UI_URL)) return UI_URL;
  }
  throw new LineError(`it was started but ${UI_URL} doesn't answer; another program may be using port 80 (see ${join(ROOT, "ui.log")}). http://127.0.0.1:7878 may still work`);
}

/** Stop it, and don't start it again. */
export function uninstall() {
  if (!supported()) return false;
  const had = existsSync(plistPath());
  rmSync(plistPath(), { force: true });
  unload();
  return had;
}

const LIB = dirname(fileURLToPath(import.meta.url));

/** What this code is on disk right now, or null while it can't be read (an update is swapping it). */
export function codeStamp(dir = LIB) {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".mjs")).sort().map((f) => {
      const s = statSync(join(dir, f));
      return `${f}:${s.size}:${s.mtimeMs}`;
    }).join("|");
  } catch {
    return null;
  }
}

/**
 * Resolves once the code in `dir` was replaced and has settled (the Mac app updating itself, an
 * installer): the always-on board then ends, and macOS starts it again on the new code.
 */
export function codeReplaced({ dir = LIB, everyMs = 30_000 } = {}) {
  const started = codeStamp(dir);
  return new Promise((done) => {
    let last = started;
    const timer = setInterval(() => {
      const now = codeStamp(dir);
      if (now && now !== started && now === last) {
        clearInterval(timer);
        done();
      }
      last = now;
    }, everyMs);
    timer.unref();
  });
}

/** Run the new code after an update. */
export function restart() {
  if (!installed()) return false;
  try {
    launchctl("kickstart", "-k", `${domain()}/${LABEL}`);
    return true;
  } catch {
    return false;
  }
}
