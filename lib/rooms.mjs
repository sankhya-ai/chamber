// Chambers: the rooms where people and their agents talk (a channel on the relay, plus who's in it).
//
// A chamber is a relay channel (#name: its people) with a record in team memory naming the agents in
// it and the repo it's for, so every teammate's app shows the same room:
//
//   chambers/<name>.md   "# #name", what it's for, and <!-- chamber {"repo","agents","by","created"} -->
//
// Talking to an agent in a chamber is an @mention of its address (@ashish/claude-code.plank). Each
// person's app is the bridge for their own agents: it hands the message to the agent on its machine
// (local.mjs: the open session, or a run of its CLI) and posts the answer back into the chamber as
// that agent. A teammate's mention reaches your agent only as your wake rules allow.

import { TOOL_ALIASES, toolOf } from "./tools.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HOME } from "./inbox.mjs";
import { AGENT, LineError } from "./protocol.mjs";

export const ROOMS = "chambers/";
const MARK = /<!--\s*chamber\s+(\{[\s\S]*?\})\s*-->/;

/** "#Plank App" → "#plank-app"; refuses what can't be a name. */
export function roomName(raw) {
  const name = String(raw || "").trim().toLowerCase().replace(/^#/, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  if (!name) throw new LineError("a chamber needs a name");
  return `#${name}`;
}

const pathOf = (name) => `${ROOMS}${name.slice(1)}.md`;

/** A chamber's record: { name, repo, agents, purpose, by, created } (defaults when it has none yet). */
export function parseRoom(name, text) {
  let meta = {};
  try {
    meta = JSON.parse(MARK.exec(String(text || ""))?.[1] || "{}");
  } catch {}
  const purpose = String(text || "").replace(MARK, "").replace(/^#.*\n/, "").trim();
  return {
    name,
    repo: typeof meta.repo === "string" ? meta.repo : "",
    path: typeof meta.path === "string" ? meta.path : "",
    agents: Array.isArray(meta.agents) ? [...new Set(meta.agents.filter((a) => AGENT.test(String(a))))] : [],
    purpose,
    by: String(meta.by || ""),
    created: Number(meta.created) || 0,
  };
}

const render = (room) =>
  `# ${room.name}\n\n${room.purpose ? `${room.purpose}\n\n` : ""}<!-- chamber ${JSON.stringify({ repo: room.repo || undefined, path: room.path || undefined, agents: room.agents, by: room.by, created: room.created })} -->\n`;

/** Every chamber's record in team memory, by name. Cached here so a slow relay never blanks the list. */
export async function readRooms(memory) {
  const cache = join(HOME, "rooms.json");
  try {
    const files = (await memory.list()).filter((f) => f.path.startsWith(ROOMS) && f.path.endsWith(".md"));
    const out = {};
    for (const f of files) {
      const name = `#${f.path.slice(ROOMS.length, -3)}`;
      const file = await memory.read(f.path);
      if (file?.text) out[name] = parseRoom(name, file.text);
    }
    try {
      mkdirSync(HOME, { recursive: true });
      writeFileSync(cache, JSON.stringify(out));
    } catch {}
    return out;
  } catch {
    try {
      return JSON.parse(readFileSync(cache, "utf8"));
    } catch {
      return {};
    }
  }
}

/** Change one chamber's record (read, change, write; again if someone moved first). */
export async function updateRoom(memory, name, change) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const file = await memory.read(pathOf(name));
    const room = change(parseRoom(name, file?.text || ""));
    const result = await memory.commit([{ path: pathOf(name), text: render(room), base: file?.version ?? 0 }], `chamber ${name}`);
    if (result.ok) {
      const cache = join(HOME, "rooms.json");
      try {
        const all = existsSync(cache) ? JSON.parse(readFileSync(cache, "utf8")) : {};
        all[name] = room;
        writeFileSync(cache, JSON.stringify(all));
      } catch {}
      return room;
    }
  }
  throw new LineError(`couldn't save ${name}: it kept changing under us`);
}

/** The agent addresses @mentioned in a text: @nitin/claude-code.api. */
export function mentionedAgents(text) {
  return [...new Set([...String(text || "").matchAll(/(?:^|[^\w@/])@([a-z0-9][a-z0-9._-]{0,31}\/[a-z0-9][a-z0-9._-]{0,31})/gi)].map((m) => m[1].toLowerCase().replace(/[.]+$/, "")))].filter((a) => AGENT.test(a));
}

/**
 * Messages in a chamber, oldest first, once each. Two kinds of record are left out: the copy of a
 * chamber message your app handed to one of your agents (the chamber shows the message itself),
 * and the copy your app posted to teammates of your agent's answer (the answer itself is here).
 */
export function timeline(records, name) {
  return records
    .filter((r) => r.to === name || r.channel === name)
    .filter((r) => !r.forwardOf)
    .filter((r) => (String(r.text ?? "").trim() && r.text !== "undefined") || (r.files || []).length)
    .filter((r) => !(r.to !== name && r.local && !r.reply_to && r.type !== "report"))
    .map((r) => ({ ...r, by: r.as || r.from }));
}

/** Mark local records the app has posted into their chamber (~/.chamber/forwarded.json). */
export function forwardedIds() {
  try {
    return new Set(JSON.parse(readFileSync(join(HOME, "forwarded.json"), "utf8")));
  } catch {
    return new Set();
  }
}

export function markForwarded(ids) {
  const all = [...forwardedIds(), ...ids].slice(-5000);
  try {
    writeFileSync(join(HOME, "forwarded.json"), JSON.stringify(all));
  } catch {}
}

/**
 * Which of `owner`'s agents a channel message asks. A tool is one agent to people, so
 * `@ashish/claude` (or just `@claude`, when you wrote it) means your Claude Code for this channel:
 * the one in the channel's members if there is one, else the one you used last. A full address
 * (`@ashish/claude-code.plank`) means exactly that agent.
 * agents: [{ agent, lastActive }], yours on this machine. room: { agents } or null.
 */
export function resolveMentions(text, { owner, from, room = null, agents = [] }) {
  // A tool, optionally in a repo: @claude (the one in this channel, else the one working now, else
  // the one used last) or @claude.plank (your Claude Code in the Plank folder).
  const pick = (tool, repo = "") => {
    let of = agents.filter((a) => toolOf(a.agent) === tool);
    if (repo) of = of.filter((a) => a.agent.split("/")[1].split(".").slice(1).join(".") === repo || String(a.project || "").split(/[\\/]/).pop().toLowerCase() === repo);
    if (of.some((a) => !a.missing)) of = of.filter((a) => !a.missing); // one whose folder is gone can't answer
    return (of.find((a) => (room?.agents || []).includes(a.agent)) || of.find((a) => a.running) || [...of].sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0))[0])?.agent || null;
  };
  const out = new Set();
  for (const address of mentionedAgents(text)) {
    const [who, name] = address.split("/");
    if (who !== owner) continue;
    const [head, ...rest] = name.split(".");
    if (TOOL_ALIASES[head]) {
      const agent = pick(TOOL_ALIASES[head], rest.join(".").toLowerCase());
      if (agent) out.add(agent);
      else if (rest.length) out.add(address);
    } else if (name.includes(".")) out.add(address);
  }
  const yours = String(from || "").replace(/^@/, "").split("/")[0] === owner;
  if (yours) {
    for (const m of String(text || "").matchAll(/(?:^|[^\w@/])@([a-z][a-z-]{1,15})(?:\.([a-z0-9][\w-]*))?\b(?![/\w-])/gi)) {
      const tool = TOOL_ALIASES[m[1].toLowerCase()];
      const agent = tool && pick(tool, (m[2] || "").toLowerCase());
      if (agent) out.add(agent);
    }
  }
  return [...out];
}
