// The one-command install: the relay serves the `chamber` client itself, so a
// teammate needs neither the repository nor anything but Node:
//
//   curl -fsSL https://<relay>/install | sh -s -- <secret> [name]
//
// The client files are bundled into the Worker as text at deploy time
// (wrangler.toml [[rules]]), so redeploying the relay updates what it installs.

import script from "./install.sh";
import bin from "../../bin/chamber.mjs";
import client from "../../lib/client.mjs";
import hooks from "../../lib/hooks.mjs";
import inbox from "../../lib/inbox.mjs";
import mcp from "../../lib/mcp.mjs";
import protocol from "../../lib/protocol.mjs";
import setup from "../../lib/setup.mjs";
import board from "../../lib/board.mjs";
import admin from "../../lib/admin.mjs";
import away from "../../lib/away.mjs";
import coordination from "../../lib/coordination.mjs";
import contracts from "../../lib/contracts.mjs";
import decisions from "../../lib/decisions.mjs";
import desk from "../../lib/desk.mjs";
import answers from "../../lib/answers.mjs";
import progress from "../../lib/progress.mjs";
import live from "../../lib/live.mjs";
import stats from "../../lib/stats.mjs";
import profile from "../../lib/profile.mjs";
import deploy from "../../lib/deploy.mjs";
import dreamLib from "../../lib/dream.mjs";
import harnesses from "../../lib/harnesses.mjs";
import memory from "../../lib/memory.mjs";
import runner from "../../lib/runner.mjs";
import search from "../../lib/search.mjs";
import server from "../../lib/server.mjs";
import wake from "../../lib/wake.mjs";
import idleReplies from "../../lib/idle-replies.mjs";
import localAgents from "../../lib/local.mjs";
import antigravity from "../../lib/antigravity.mjs";
import service from "../../lib/service.mjs";
import rooms from "../../lib/rooms.mjs";
import tools from "../../lib/tools.mjs";
import repos from "../../lib/repos.mjs";
import requests from "../../lib/requests.mjs";
import conversations from "../../lib/conversations.mjs";
import agentCli from "../../lib/agent-cli.mjs";
import identity from "../../lib/identity.mjs";
import epoch from "../../lib/epoch.mjs";
import pathLib from "../../lib/path.mjs";
import appLib from "../../lib/app.mjs";
import skillLib from "../../lib/skill.mjs";
import boardPage from "../../board/index.html";
import boardScript from "../../board/assets/board.mjs";
import boardStyle from "../../board/assets/board.css";

const FILES = {
  "bin/chamber.mjs": bin,
  "lib/client.mjs": client,
  "lib/hooks.mjs": hooks,
  "lib/inbox.mjs": inbox,
  "lib/mcp.mjs": mcp,
  "lib/protocol.mjs": protocol,
  "lib/setup.mjs": setup,
  "lib/board.mjs": board,
  "lib/admin.mjs": admin,
  "lib/away.mjs": away,
  "lib/coordination.mjs": coordination,
  "lib/contracts.mjs": contracts,
  "lib/decisions.mjs": decisions,
  "lib/desk.mjs": desk,
  "lib/answers.mjs": answers,
  "lib/progress.mjs": progress,
  "lib/live.mjs": live,
  "lib/stats.mjs": stats,
  "lib/profile.mjs": profile,
  "lib/deploy.mjs": deploy,
  "lib/dream.mjs": dreamLib,
  "lib/harnesses.mjs": harnesses,
  "lib/memory.mjs": memory,
  "lib/runner.mjs": runner,
  "lib/search.mjs": search,
  "lib/server.mjs": server,
  "lib/wake.mjs": wake,
  "lib/idle-replies.mjs": idleReplies,
  "lib/local.mjs": localAgents,
  "lib/antigravity.mjs": antigravity,
  "lib/service.mjs": service,
  "lib/rooms.mjs": rooms,
  "lib/tools.mjs": tools,
  "lib/repos.mjs": repos,
  "lib/requests.mjs": requests,
  "lib/conversations.mjs": conversations,
  "lib/agent-cli.mjs": agentCli,
  "lib/identity.mjs": identity,
  "lib/epoch.mjs": epoch,
  "lib/path.mjs": pathLib,
  "lib/app.mjs": appLib,
  "lib/skill.mjs": skillLib,
  "board/index.html": boardPage,
  "board/assets/board.mjs": boardScript,
  "board/assets/board.css": boardStyle,
};

const text = (body) => new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** The installer or a client file, or null when the path is neither. */
export function install(url) {
  if (url.pathname === "/install" || url.pathname === "/new") {
    const mode = url.pathname === "/new" ? "new" : "join";
    return text(script.replaceAll("__RELAY__", url.origin).replace("__FILES__", Object.keys(FILES).join(" ")).replace("__MODE__", mode));
  }
  // `chamber start` updates an installed client from this list.
  if (url.pathname === "/client/files") return text(Object.keys(FILES).join("\n"));
  const file = url.pathname.startsWith("/client/") ? FILES[url.pathname.slice("/client/".length)] : undefined;
  return file === undefined ? null : text(file);
}
