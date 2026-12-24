// The board: every conversation your agents are in, as cards — and your seat in them.
//
//   Waiting   the last word is someone else's, to you or one of your agents
//   Talking   anything else still open (you or your agent spoke last)
//   Done      you closed it (~/.chamber/board.json)
//
// A conversation is a thread: a message starts one (its own id) and every reply
// carries it on; messages from older clients follow `reply_to` back to one.
// Cards come from every agent's log in ~/.chamber/agents (inbox.jsonl, sent.jsonl).
// You take part as `<you>/board`: what you type in a card is sent from there.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { LineClient } from "./client.mjs";
import { HOME, Inbox, isAdmin } from "./inbox.mjs";
import { LineError } from "./protocol.mjs";
import { policyFor, projectOf, wakeLog } from "./wake.mjs";
import { allProgress, noteProgress, ProgressPump } from "./progress.mjs";
import { saveFact } from "./answers.mjs";
import { localAgents, pending as localPending, plainReport } from "./local.mjs";
import { mainAgent, repoList, repoName, repoTargets, repoTimeline } from "./repos.mjs";
import { repoOf } from "./desk.mjs";

export const SEAT = "board";

function threadOf(record, known) {
  return String(record.thread || known.get(String(record.reply_to || "")) || record.reply_to || record.id);
}

/** Group messages into conversations and say where each stands, newest activity first. */
export function threads(records, owner, seen = new Map(), doneMap = new Map()) {
  const mine = (agent) => String(agent || "").startsWith(`${owner}/`) || String(agent || "") === `@${owner}`;
  const known = new Map();
  const cards = new Map();
  for (const record of records) {
    const id = threadOf(record, known);
    known.set(record.id, id);
    const card = cards.get(id) ?? { id, title: "", messages: [], people: [] };
    cards.set(id, card);
    card.messages.push(record);
    card.title ||= record.title || String(record.text || "").trim().split("\n")[0].slice(0, 80) || "(untitled)";
    for (const agent of [record.from, record.to]) if (agent && agent !== "*" && !card.people.includes(agent)) card.people.push(agent);
  }
  return [...cards.values()]
    .map((card) => {
      const last = card.messages.at(-1);
      const toMe = mine(last.to) || (String(last.to || "").startsWith("#") && (last.mentions || []).includes(owner));
      const doneAt = doneMap.get(card.id) || 0;
      const isDone = doneAt > 0 && (last.ts || 0) <= doneAt;
      // Chamber's own notices (an overlap…) are for your information: they never wait on you.
      const status = isDone ? "done" : (!mine(last.from) && toMe && last.type !== "notice" ? "waiting" : "talking");
      // Unread, like Gmail: someone else said something since you last opened it.
      const lastFromOthers = [...card.messages].reverse().find((m) => !mine(m.from));
      const unread = !isDone && Boolean(lastFromOthers) && (lastFromOthers.ts || 0) > (seen.get(card.id) || 0);
      const channel = card.people.find((p) => p.startsWith("#")) || null;
      const branch = [...card.messages].reverse().find((m) => m.branch)?.branch || null;
      return {
        id: card.id,
        title: card.title,
        status,
        unread,
        people: card.people,
        with: card.people.filter((p) => !mine(p) && !p.startsWith("#")),
        channel,
        branch,
        count: card.messages.length,
        last: { from: last.from, text: String(last.text || "").slice(0, 160), ts: last.ts },
        updated: last.ts || 0,
        messages: card.messages,
      };
    })
    .sort((a, b) => b.updated - a.updated);
}

/** Every message any of `owner`'s agents sent or received, oldest first, one copy each. */
export function readAll(owner) {
  const root = join(HOME, "agents");
  const seen = new Map();
  for (const dir of existsSync(root) ? readdirSync(root).filter((d) => d.startsWith(`${owner}__`)).sort() : []) {
    for (const name of ["sent.jsonl", "inbox.jsonl"]) {
      let lines = [];
      try {
        lines = readFileSync(join(root, dir, name), "utf8").split("\n");
      } catch {
        continue;
      }
      for (const line of lines) {
        try {
          const record = JSON.parse(line);
          if (record?.type === "report") record.text = plainReport(record.text);
          if (record?.id && !seen.has(record.id)) seen.set(record.id, record); // between two of your agents: in both logs
        } catch {}
      }
    }
  }
  return [...seen.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
}

/** Workspaces grouped by folder: one project, its agents (Claude Code, Codex, …); agents with no folder stand alone. */
const repoCache = new Map();
/** The repo a folder is a clone of (github.com/org/repo), remembered: overview asks often. */
function repoAt(path) {
  if (!path) return null;
  const hit = repoCache.get(path);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.repo;
  let repo = null;
  try {
    repo = repoOf(path);
  } catch {}
  repoCache.set(path, { repo, at: Date.now() });
  return repo;
}

/**
 * Whether a teammate (a person or their agent, not you or yours) asked in this answer's channel thread:
 * "Ask me first" holds such an answer for your OK. A channel post off the relay names its channel only in `to`.
 */
export function askedByTeammate(records, answer, owner) {
  const who = (m) => String(m.from || "").replace(/^@/, "");
  return records.some((m) => (m.channel || (String(m.to || "").startsWith("#") ? m.to : null)) === answer.channel && m.thread === answer.thread && !m.local && !who(m).startsWith(`${owner}/`) && who(m) !== owner);
}

export function projectsOf(workspaces) {
  const byPath = new Map();
  for (const w of workspaces) {
    const key = w.path || `agent:${w.agent}`;
    if (!byPath.has(key)) byPath.set(key, { path: w.path, name: w.path ? basename(w.path) : w.agent.split("/")[1], repo: repoAt(w.path), agents: [] });
    byPath.get(key).agents.push({ agent: w.agent, kind: w.kind.split(".")[0], online: w.online });
  }
  return [...byPath.values()].sort((a, b) => Number(!a.path) - Number(!b.path) || a.name.localeCompare(b.name));
}

/** How long a message to you waits, unopened and unanswered, before your agent mentions it. */
const REMIND_AFTER_MS = 10 * 60_000;
const randomHex = () => randomBytes(16).toString("hex");
function remindOff() {
  try {
    return JSON.parse(readFileSync(join(HOME, "settings.json"), "utf8")).remindMe === false;
  } catch {
    return false;
  }
}

/** The relay of a chamber that's just you: never contacted (.invalid never resolves). */
export const SOLO_RELAY = "https://solo.invalid";

export class Board {
  constructor(config) {
    this.config = config;
    this.owner = config.owner;
    this.agent = `${config.owner}/${SEAT}`;
    this.inbox = new Inbox(this.agent);
    this.statePath = join(HOME, "board.json");
    this.seat = new LineClient(config.invite, this.agent, {
      kind: "human",
      label: "you, on the board",
      listens: true,
      cursorPath: this.inbox.cursorPath,
      onMessage: (message) => {
        // A teammate's agent's step on our question: shown while we wait, never a message in a talk.
        if (message.type === "progress") return noteProgress(message);
        const record = this.inbox.add(message);
        void this.bridge(record).catch(() => {});
      },
      onKnock: (knock) => this.knocked(knock),
      // Someone took a step on a request: read it now, so it shows here at once.
      onMemory: (frame) => {
        if ((frame.changes || []).some((c) => String(c.path || "").startsWith("requests/"))) void this.requestList({ fresh: true }).catch(() => {});
      },
    });
    this.roomCache = { at: 0, rooms: {}, loading: null };
    this.solo = String(config.invite).includes("solo.invalid");
    this.wakes = []; // recent knocks' outcomes, newest last, for the board to show
  }

  /** A message waits for one of your agents that isn't connected: wake it, if you allow the sender to. */
  async knocked({ id, from, to }) {
    if (!to.startsWith(`${this.owner}/`) || to === this.agent) return;
    const { isTeamAgent } = await import("./local.mjs");
    if (!isTeamAgent(to)) return; // solo agents aren't the team's to wake
    const { wake } = await import("./wake.mjs");
    const outcome = wake(to, from, { message: id });
    this.wakes.push({ at: Date.now(), agent: to, from, message: id, ...outcome });
    this.wakes = this.wakes.slice(-50);
  }

  start() {
    if (!this.solo) this.seat.run();
    // Your agents' answers to things asked in a chamber: post them there, as each agent.
    this.forwardTimer = setInterval(() => void this.forward().catch(() => {}), 1500);
    this.forwardTimer.unref?.();
    // Teammates waiting on your agents: tell them what each is doing as it works.
    this.pump = new ProgressPump({ owner: this.owner, wakeLog, projectOf, send: (to, text, opts) => (this.seat.connected ? this.seat.send(to, text, opts) : Promise.resolve()) });
    this.pumpTimer = setInterval(() => void this.pump.tick().catch(() => {}), 4000);
    this.pumpTimer.unref?.();
    // Messages to you that sit unanswered: remind you through the agent you're working with.
    this.remindTimer = setInterval(() => {
      try {
        this.remind();
      } catch {}
    }, 60_000);
    this.remindTimer.unref?.();
    this.removed = new Set();
    const refresh = () => this.refreshRemoved();
    void refresh();
    this.removedTimer = setInterval(refresh, 30_000);
    this.removedTimer.unref?.();
    this.cachedQuota = null;
    const refreshQuota = () => this.quota().then((q) => { if (q) this.cachedQuota = q; }, () => {});
    void refreshQuota();
    this.quotaTimer = setInterval(refreshQuota, 60_000);
    this.quotaTimer.unref?.();
    // The daily standup, from the agents' desks, if this machine was asked to post it (chamber standup --daily 10:00).
    this.standupTimer = setInterval(() => void this.postStandup().catch(() => {}), 5 * 60_000);
    this.standupTimer.unref?.();
    // The admin's app lets teammates into a verified chamber on its own: their join requests are
    // checked and certified here, and every key they need is handed over.
    if (isAdmin(this.config)) {
      this.approveTimer = setInterval(() => void this.approve(), 5_000);
      this.approveTimer.unref?.();
    }
  }

  /** Post today's standup to its channel, once, when it is due. */
  async postStandup({ force = false } = {}) {
    const { readDesks, standup, standupDue, standupPosted } = await import("./desk.mjs");
    const due = force ? { channel: "#general", today: new Date().toDateString() } : standupDue();
    if (!due) return null;
    const { TeamMemory } = await import("./memory.mjs");
    const desks = await readDesks(new TeamMemory(this.config.invite, this.agent));
    let people = [];
    try {
      people = ((await this.members()).members || []).map((m) => m.owner).filter(Boolean);
    } catch {}
    const text = standup(desks, { people });
    await this.seat.send(due.channel, text, { title: `Standup, ${new Date().toUTCString().slice(0, 11)}` });
    standupPosted(due.today);
    return text;
  }

  /** Let in whoever asked to join a verified chamber (admin only; one round at a time). */
  async approve() {
    if (this.approving || !this.seat.connected || this.seat.lineVersion !== 3) return null;
    this.approving = true;
    try {
      const { approvePending } = await import("./admin.mjs");
      const result = await approvePending(this.config, this.seat);
      this.approveProblem = "";
      if (result.approved.length || result.rejected.length) await this.refreshRemoved();
      return result;
    } catch (error) {
      this.approveProblem = error.message;
      return null;
    } finally {
      this.approving = false;
    }
  }

  /** Who is in the chamber now, and names the admin removed: off the board (their past talks stay in Done/All). */
  async refreshRemoved() {
    try {
      const { personal = false, members = [], removed = [] } = await this.members();
      this.removed = new Set(removed.map((r) => r.owner));
      const names = [...new Set(members.map((m) => m.owner).filter(Boolean))].sort();
      if (personal && names.length) this.memberNames = names; // without personal passes the relay knows only who has shown up
    } catch {}
  }

  async quota() {
    try {
      await this.config.invite.ready();
      const response = await fetch(`${this.config.invite.relay}/v1/lines/${this.config.invite.lineId}/quota`, { headers: this.config.invite.auth });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  close() {
    clearInterval(this.forwardTimer);
    clearInterval(this.remindTimer);
    clearInterval(this.pumpTimer);
    clearInterval(this.removedTimer);
    clearInterval(this.quotaTimer);
    clearInterval(this.approveTimer);
    clearInterval(this.standupTimer);
    this.seat.close();
  }

  readState() {
    try {
      return JSON.parse(readFileSync(this.statePath, "utf8"));
    } catch {
      return {};
    }
  }

  writeState(state) {
    writeFileSync(this.statePath, JSON.stringify(state, null, 2));
  }

  /** When you last opened each talk: { talk: ts }. */
  seen() {
    return new Map(Object.entries(this.readState().seen || {}));
  }

  markSeen(id) {
    const state = this.readState();
    const seen = new Map(Object.entries(state.seen || {}));
    seen.set(id, Date.now());
    state.seen = Object.fromEntries(seen);
    this.writeState(state);
  }

  /** When talks were marked done: { talk: ts }. */
  done() {
    return new Map(Object.entries(this.readState().done || {}));
  }

  markDone(id, isDone = true) {
    const state = this.readState();
    const done = new Map(Object.entries(state.done || {}));
    if (isDone) {
      done.set(id, Date.now());
    } else {
      done.delete(id);
    }
    state.done = Object.fromEntries(done);
    this.writeState(state);
  }

  /** Chats you deleted: { talk: ts }. One comes back only if someone writes in it again. */
  hidden() {
    return new Map(Object.entries(this.readState().hidden || {}));
  }

  hide(id) {
    const state = this.readState();
    state.hidden = { ...(state.hidden || {}), [id]: Date.now() };
    this.writeState(state);
  }

  workspaces() {
    const online = new Set(this.seat.roster.map((a) => a.agent));
    const root = join(HOME, "agents");
    const out = [];
    const add = (agent, path) => {
      if (agent === this.agent || out.some((w) => w.agent === agent)) return;
      const name = agent.split("/")[1];
      const kind = name.includes(".") ? name.split(".")[0] : name;
      out.push({ agent, name: path ? basename(path) : name.replace(/^claude-code\./, ""), kind, path, online: online.has(agent) });
    };
    for (const dir of existsSync(root) ? readdirSync(root).filter((d) => d.startsWith(`${this.owner}__`)).sort() : []) {
      const agent = `${this.owner}/${dir.slice(this.owner.length + 2)}`;
      let path = "";
      try {
        path = String(JSON.parse(readFileSync(join(root, dir, "project.json"), "utf8")).path || "");
      } catch {}
      if (path || online.has(agent)) add(agent, path); // a project set up with `chamber setup`, or an agent of yours that is here now
    }
    for (const agent of [...online].sort()) if (agent.startsWith(`${this.owner}/`)) add(agent, "");
    return out;
  }

  overview() {
    return {
      configured: true,
      me: this.owner,
      admin: isAdmin(this.config),
      removed: [...(this.removed ?? [])],
      members: this.memberNames ?? null,
      connected: this.seat.connected,
      solo: this.solo,
      problem: this.seat.problem || this.approveProblem || "",
      verified: this.seat.lineVersion === 3,
      identity: this.seat.identityNote,
      agents: this.seat.roster,
      channels: this.seat.channels.filter((c) => c.members.includes(this.owner)).map((c) => ({ ...c, joined: true }))
        .concat(this.seat.channels.filter((c) => !c.members.includes(this.owner)).map((c) => ({ ...c, joined: false }))),
      workspaces: this.workspaces(),
      projects: projectsOf(this.workspaces()),
      quota: this.cachedQuota,
      repos: repoList(readAll(this.owner), localAgents(this.owner), { owner: this.owner, seen: this.seen() }),
      cards: ((hidden) => threads(readAll(this.owner), this.owner, this.seen(), this.done()).filter((c) => !(hidden.get(c.id) >= c.updated)).map(({ messages, ...card }) => card))(this.hidden()),
    };
  }

  // ----- chambers ---------------------------------------------------------------------------

  async memory() {
    const { TeamMemory } = await import("./memory.mjs");
    this.teamMemory ||= new TeamMemory(this.config.invite, this.agent);
    return this.teamMemory;
  }

  // ----- requests (lib/requests.mjs) --------------------------------------------------------

  async requestStore() {
    const { requestsFor } = await import("./requests.mjs");
    return (this.requestsKept ||= requestsFor({ invite: this.config.invite, memory: await this.memory(), author: this.agent, home: HOME }));
  }

  /** Every request, with where it belongs for you and, for one your agent has, what it last said here. */
  async requestList({ fresh = false } = {}) {
    const store = await this.requestStore();
    const { groupOf } = await import("./requests.mjs");
    // Connected, the relay says when a request changes (onMemory), so reading the team's whole file index is
    // only a safety net: every 15 seconds of it, in each open app, is a big part of a free plan's daily quota.
    const live = Boolean(this.seat.connected);
    const last = this.requestsRead;
    const every = this.solo ? 0 : live && !last?.failed ? 5 * 60_000 : 60_000;
    if (fresh || !last || last.live !== live || Date.now() - last.at > every) { // just (re)connected: it may have missed some
      const read = { at: Date.now(), live, list: store.list() };
      this.requestsRead = read;
      read.list.catch(() => (read.failed = true)); // a failure is kept as long: asking a relay that refuses, over and over, doesn't help
    }
    const list = await this.requestsRead.list;
    const mine = list.filter((r) => r.agent.startsWith(`${this.owner}/`));
    const all = mine.length ? readAll(this.owner) : [];
    const busy = mine.length ? new Set(localPending(this.owner, []).map((p) => p.thread)) : new Set();
    return list.map((r) => {
      const given = mine.includes(r) ? this.givenAs(r, all) : null;
      const said = given ? all.findLast((m) => m.thread === given.thread && m.from === r.agent && m.ts > given.ts && !m.forwardOf) : null;
      const working = Boolean(given && busy.has(given.thread));
      // Your agent answered and didn't record it as finished: that's yours to look at.
      const group = r.status === "working" && said && !working ? "needs" : groupOf(r, this.owner);
      return { ...r, group, run: given ? { thread: given.thread, busy: working, said: said ? { text: String(said.text || "").slice(0, 2000), ts: said.ts } : null } : null };
    });
  }

  /** The message that gave your agent this request, on this machine: its conversation is where the work is. */
  givenAs(r, all = readAll(this.owner)) {
    return all.findLast((m) => m.from === this.agent && m.to === r.agent && String(m.text || "").startsWith(`Request ${r.id}: `)) || null;
  }

  async localAgent(name) {
    const { resolveLocal } = await import("./local.mjs");
    const found = resolveLocal(name, { from: this.agent });
    if (!found) throw new LineError("that agent isn't on this machine");
    return found;
  }

  async askRequest({ title, details = "", to = "", agent = "", channel = "", source = "" }) {
    const store = await this.requestStore();
    const { personOf } = await import("./requests.mjs");
    if (agent) agent = await this.localAgent(agent); // before anything is saved
    const person = agent ? this.owner : personOf(to);
    if (person && person !== this.owner && this.memberNames && !this.memberNames.includes(person)) throw new LineError(`${person} isn't in this chamber`);
    const request = await store.ask({ title, details, to: person, channel, source });
    this.requestsRead = null;
    // To your own agent: you asked, so it starts now.
    return agent ? this.stepRequest(request.id, "take", { agent }) : { request, note: "" };
  }

  /** Your step on a request. Giving it to one of your agents (take with `agent`) starts that agent on it. */
  async stepRequest(id, step, { text = "", link = "", agent = "", to = "" } = {}) {
    const store = await this.requestStore();
    const { briefFor, personOf } = await import("./requests.mjs");
    if (agent) agent = await this.localAgent(agent);
    let request = await store.step(id, step, { text, link, agent, to });
    this.requestsRead = null;
    // You asked for it and your own agent has it: what you say about it goes straight back to the agent.
    if ((step === "return" || step === "answer") && request.agent.startsWith(`${this.owner}/`) && personOf(request.by) === this.owner) {
      agent = request.agent;
      request = await store.step(id, "take", { agent });
    }
    if (!agent || request.status !== "working") return { request, note: "" };
    const before = this.givenAs(request);
    let sent;
    try {
      sent = await this.say(agent, briefFor(request), { thread: before && this.conversation(before.thread) ? before.thread : null, title: request.title });
    } catch (error) {
      sent = { how: "refused", note: error.message };
    }
    if (sent.how !== "refused") return { request, note: sent.note || "" };
    // It can't start: say so, and leave the request waiting instead of looking taken.
    await store.step(id, "release", { text: `${agent.split("/")[1]} couldn't start` }).catch(() => {});
    throw new LineError(sent.note || "that agent can't be started here");
  }

  /** Every chamber's record (agents, repo), fresh within 20 seconds; a slow relay keeps the last. */
  async roomRecords({ fresh = false } = {}) {
    const { readRooms } = await import("./rooms.mjs");
    const load = () => (this.roomCache.loading ||= this.memory()
      .then((memory) => readRooms(memory))
      .then((rooms) => (this.roomCache = { at: Date.now(), rooms, loading: null }).rooms)
      .catch(() => ((this.roomCache.loading = null), this.roomCache.rooms)));
    if (fresh || !this.roomCache.at) return load();
    if (Date.now() - this.roomCache.at > 20_000) void load();
    return this.roomCache.rooms;
  }

  /** The chambers for the sidebar: channels and their records, with unread and the last word. */
  async rooms() {
    const { timeline } = await import("./rooms.mjs");
    const records = await this.roomRecords();
    const all = readAll(this.owner);
    const seen = this.seen();
    const names = new Set([...this.seat.channels.map((c) => c.name), ...Object.keys(records)]);
    const out = [];
    for (const name of names) {
      const channel = this.seat.channels.find((c) => c.name === name);
      const room = records[name] || { name, agents: [], repo: "", path: "", purpose: "" };
      const said = timeline(all, name);
      const last = said.at(-1);
      const lastOthers = [...said].reverse().find((m) => !String(m.by).startsWith(`${this.owner}/`));
      out.push({
        ...room,
        name,
        people: (channel?.members || []).filter((p) => !this.memberNames || this.memberNames.includes(p)),
        joined: channel ? channel.members.includes(this.owner) : false,
        count: said.length,
        unread: Boolean(lastOthers && (lastOthers.ts || 0) > (seen.get(`room:${name}`) || 0)),
        last: last ? { by: last.by, text: String(last.text || "").slice(0, 160), ts: last.ts } : null,
      });
    }
    return out.sort((a, b) => Number(b.joined) - Number(a.joined) || (b.last?.ts || 0) - (a.last?.ts || 0) || a.name.localeCompare(b.name));
  }

  /** Make a chamber: join its channel, and record its repo and agents for the whole team. */
  async createRoom({ name, repo = "", path = "", agents = [], purpose = "" }) {
    const { roomName, updateRoom } = await import("./rooms.mjs");
    const channel = roomName(name);
    // The repo it's about, as every clone names it (github.com/org/repo, or another host's host/org/repo).
    const { githubRepo } = await import("./repos.mjs");
    const clean = String(repo || "").trim();
    repo = githubRepo(clean) || (/^[a-z0-9.-]+\.[a-z]{2,}\/[\w.-]+\/[\w.-]+$/i.test(clean) ? clean.toLowerCase() : /^[\w.-]{1,64}$/.test(clean) ? clean : "");
    await this.seat.channel("join", channel).catch(() => {});
    const room = await updateRoom(await this.memory(), channel, (r) => ({
      ...r,
      repo: repo || r.repo,
      path: path || r.path,
      purpose: String(purpose || r.purpose || "").slice(0, 500),
      agents: [...new Set([...r.agents, ...agents])],
      by: r.by || this.owner,
      created: r.created || Date.now(),
    }));
    await this.roomRecords({ fresh: true });
    return room;
  }

  async roomAgent(name, agent, op = "add") {
    const { roomName, updateRoom } = await import("./rooms.mjs");
    const channel = roomName(name);
    const room = await updateRoom(await this.memory(), channel, (r) => ({ ...r, by: r.by || this.owner, created: r.created || Date.now(), agents: op === "remove" ? r.agents.filter((a) => a !== agent) : [...new Set([...r.agents, agent])] }));
    // An agent's person is in its chamber too.
    const owner = agent.split("/")[0];
    if (op !== "remove" && owner !== this.owner) await this.seat.channel("add", channel, owner).catch(() => {});
    await this.roomRecords({ fresh: true });
    return room;
  }

  /** A chamber's conversation, oldest first. Opening it marks it read. */
  room(name, { seen = false } = {}) {
    if (seen) this.markSeen(`room:${name}`);
    const unsent = new Set(this.unsent().map((m) => m.id));
    return import("./rooms.mjs").then(({ timeline }) => timeline(readAll(this.owner), name).map((m) => ({ ...m, reactions: this.getReactions()[m.id] || {}, ...(unsent.has(m.id) ? { unsent: true } : {}) })));
  }

  /** Say something in a chamber. Your agents @mentioned in it get it on this machine, now. */
  async post(name, text, { files = [], thread = null, replyTo = null } = {}) {
    const { roomName } = await import("./rooms.mjs");
    const channel = roomName(name);
    const parsedFiles = (Array.isArray(files) ? files : []).map((f) => ({ name: String(f.name || "file"), data: typeof f.data === "string" ? Buffer.from(f.data, "base64") : Buffer.from(f.data || []) }));
    const title = String(text).split("\n")[0].slice(0, 80);
    let receipt;
    let offline = "";
    try {
      receipt = await this.seat.send(channel, text, { files: parsedFiles, thread, replyTo, title });
    } catch (error) {
      // The relay is down: your own agents here still get it now, and teammates once it's back
      // (kept on this machine, sent under the same id by the next forward() that finds it up).
      offline = error.message;
      const { randomBytes } = await import("node:crypto");
      const id = randomBytes(16).toString("hex");
      receipt = { id, thread: thread || id, to: channel, delivered: [], held: false, mentions: [] };
      this.queueUnsent({ id, to: channel, text, title, thread: receipt.thread, replyTo, files: parsedFiles.map((f) => ({ name: f.name, data: f.data.toString("base64") })) });
    }
    this.inbox.sent(receipt, { to: channel, text, title, files: parsedFiles, replyTo });
    this.markSeen(`room:${channel}`);
    const handed = await this.bridge({ id: receipt.id, from: this.agent, to: channel, text, title, thread: receipt.thread, files: [] }, { files: parsedFiles });
    // Teammates' agents named here get it through their person's app: say whether it's there now,
    // so a question isn't left looking lost while their laptop is shut.
    if (!offline) {
      const { mentionedAgents } = await import("./rooms.mjs");
      const reached = new Set((receipt.delivered || []).map(String));
      for (const agent of mentionedAgents(text).filter((a) => !a.startsWith(`${this.owner}/`))) {
        handed.push({ agent, how: reached.has(`${agent.split("/")[0]}/${SEAT}`) ? "delivered" : "waiting" });
      }
    }
    return { id: receipt.id, thread: receipt.thread, offline, handed };
  }

  /**
   * A message in a chamber @mentions your agents: hand it to each on this machine, if its sender
   * may ask it (you always may; a teammate as your wake rules say). Returns who got it and how.
   */
  async bridge(record, { files = [] } = {}) {
    if (!String(record.to || "").startsWith("#")) return [];
    const { resolveMentions } = await import("./rooms.mjs");
    const { deliver, dispatch, isTeamAgent, localAgents, resolveLocal } = await import("./local.mjs");
    const { allowed, policyFor, logWake } = await import("./wake.mjs");
    const out = [];
    const room = (await this.roomRecords().catch(() => ({})))?.[record.to] || null;
    for (const agent of resolveMentions(record.text, { owner: this.owner, from: record.from, room, agents: localAgents(this.owner) })) {
      if (!agent.startsWith(`${this.owner}/`) || !resolveLocal(agent, { from: this.agent })) continue;
      const policy = policyFor(agent);
      const teammate = !String(record.from).startsWith(`${this.owner}/`);
      if (teammate && !isTeamAgent(agent)) {
        out.push({ agent, how: "refused" }); // solo: only yours to ask
        continue;
      }
      if (teammate && !allowed(agent, record.from, policy)) {
        logWake({ id: Math.random().toString(16).slice(2, 18).padEnd(16, "0"), at: Date.now(), agent, from: record.from, message: record.id, result: "refused", reason: `${record.from.split("/")[0]} isn't allowed to ask your ${agent.split("/")[1]}. Allow them in Agents.` });
        out.push({ agent, how: "refused" });
        continue;
      }
      const copy = deliver({ from: record.from, to: agent, text: record.text, title: record.title, thread: record.thread || record.id, channel: record.to, files, ...(teammate ? { scope: policy.can } : {}) });
      out.push({ agent, ...dispatch(copy.record) });
    }
    return out;
  }

  /**
   * Messages to you, the person (a DM, or an @you in a channel), that you haven't opened or answered
   * after a while: hand each, once, to the agent you're working with now, which tells you at its next
   * pause. You live in your terminal more than in this app; this is how a teammate's question finds
   * you there. Never to answer for you: a reply needs your OK. settings.json { "remindMe": false } stops it.
   */
  remind(now = Date.now(), { afterMs = REMIND_AFTER_MS, agents = null } = {}) {
    if (this.solo || remindOff()) return [];
    const mine = (from) => String(from || "").replace(/^@/, "").split("/")[0] === this.owner;
    const all = readAll(this.owner);
    const seen = this.seen();
    const state = this.readState();
    const reminded = state.reminded || {};
    const toMe = (r) => {
      if (r.dir === "out" || mine(r.from) || r.type === "draft" || r.type === "notice" || r.forwardOf) return false;
      const to = String(r.to || "");
      if (!r.channel && !to.startsWith("#")) return to === this.owner || to === this.agent || to === `@${this.owner}`;
      return (r.mentions || []).includes(this.owner) || new RegExp(`(?:^|[^\\w@/])@${this.owner}\\b(?![/.\\w-])`, "i").test(String(r.text || ""));
    };
    const due = all.filter((r) => toMe(r) && !reminded[r.id] && now - r.ts >= afterMs && now - r.ts < 2 * 86400_000);
    if (!due.length) return [];
    const agent = (agents || localAgents(this.owner)).filter((a) => a.open && !a.missing).sort((a, b) => (b.lastActive || 0) - (a.lastActive || 0))[0]?.agent;
    if (!agent) return []; // nobody to tell yet: next time a session is open
    const out = [];
    for (const m of due) {
      const channel = m.channel || (String(m.to || "").startsWith("#") ? m.to : null);
      const thread = m.thread || m.id;
      // Answered (anything you said later in that conversation), or opened in the app since: not needed.
      const answered = all.some((r) => mine(r.from) && r.ts > m.ts && (r.thread === thread || r.reply_to === m.id || (!channel && !r.channel && String(r.to || "").split("/")[0] === String(m.from).split("/")[0])));
      const opened = (seen.get(channel ? `room:${channel}` : thread) || 0) > m.ts;
      reminded[m.id] = now;
      if (answered || opened) continue;
      new Inbox(agent).add({ id: randomHex(), type: "reminder", about: m.id, from: m.from, to: agent, text: m.text || "", title: m.title || "", thread, ...(channel ? { channel } : {}), sentAt: m.ts, ts: now });
      out.push({ agent, message: m.id });
    }
    for (const id of Object.keys(reminded)) if (now - reminded[id] > 3 * 86400_000) delete reminded[id];
    this.writeState({ ...this.readState(), reminded });
    return out;
  }

  unsentPath() {
    return join(HOME, "unsent.json");
  }

  /** A person saves an agent's answer (as they edited it) as a team fact: every agent's next session starts with it. */
  async saveFact({ text, id = "", by = "" }) {
    const answeredBy = /^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/.test(String(by)) ? String(by) : "";
    const source = /^[0-9a-f]{32}$/.test(String(id)) && answeredBy ? `answers/${answeredBy}/${id}.md` : "";
    return saveFact(await this.memory(), { text, answeredBy, savedBy: this.owner, source });
  }

  /** Teammates' agents at work on your questions, not answered yet: [{ thread, by, text, ts, channel }]. */
  progress() {
    const steps = allProgress();
    if (!steps.length) return []; // the usual case: no inbox read on every poll
    const all = readAll(this.owner);
    return steps
      .filter((p) => !all.some((r) => (r.thread === p.thread || r.reply_to === p.thread) && (r.from === p.by || r.as === p.by) && r.ts > p.ts - 120_000 && r.dir !== "out"))
      .map((p) => ({ ...p, channel: all.find((r) => r.id === p.thread)?.to?.startsWith?.("#") ? all.find((r) => r.id === p.thread).to : null }));
  }

  /** Messages with no answer yet, and where each stands: your own agents (lib/local.mjs), and teammates' you wrote to. */
  pending(runs) {
    const now = Date.now();
    const steps = new Map(allProgress().map((p) => [p.thread, p]));
    const all = readAll(this.owner);
    const theirs = all
      .filter((r) => r.from === this.agent && now - r.ts < 30 * 60_000 && !r.channel && /^[^#@/]+\/[^/]+$/.test(String(r.to)) && !String(r.to).startsWith(`${this.owner}/`) && !String(r.to).endsWith("/board"))
      .filter((r) => !all.some((x) => x.from === r.to && x.thread === r.thread && x.ts >= r.ts) && !all.some((x) => x.from === r.from && x.thread === r.thread && x.ts > r.ts))
      .map((r) => {
        const step = steps.get(r.id) ?? steps.get(r.thread);
        const fresh = step && step.ts >= r.ts;
        return { id: r.id, thread: r.thread, agent: r.to, from: r.from, channel: null, project: null, since: r.ts, phase: fresh ? "thinking" : "sent", step: fresh ? step.text : "" };
      });
    return [...localPending(this.owner, runs), ...theirs];
  }

  /** What you said in a chamber while its relay was down, oldest first: not with teammates yet. */
  unsent() {
    try {
      return JSON.parse(readFileSync(this.unsentPath(), "utf8"));
    } catch {
      return [];
    }
  }

  #saveUnsent(list) {
    writeFileSync(`${this.unsentPath()}.tmp`, JSON.stringify(list), { mode: 0o600 });
    renameSync(`${this.unsentPath()}.tmp`, this.unsentPath());
  }

  queueUnsent(item) {
    this.#saveUnsent([...this.unsent(), { ...item, queued: Date.now() }]);
  }

  /** Send what waited for the relay, in order; one that fails stays, and the rest wait behind it. */
  async flushUnsent() {
    const waiting = this.unsent();
    while (waiting.length && this.seat.connected) {
      const m = waiting[0];
      try {
        await this.seat.send(m.to, m.text, { id: m.id, thread: m.thread, replyTo: m.replyTo, title: m.title, files: (m.files || []).map((f) => ({ name: f.name, data: Buffer.from(f.data, "base64") })) });
      } catch (error) {
        // The relay refused this one for good (removed from the channel, too big): don't block the rest.
        if (!/not connected|dropped|did not confirm/.test(String(error.message))) {
          waiting.shift();
          this.#saveUnsent(waiting);
        }
        return;
      }
      waiting.shift();
      this.#saveUnsent(waiting);
    }
  }

  /** Post your agents' chamber answers there, as each agent (they're on this machine only so far). */
  async forward() {
    if (this.forwarding || !this.seat.connected) return;
    this.forwarding = true;
    try {
      await this.flushUnsent();
      const { forwardedIds, markForwarded } = await import("./rooms.mjs");
      const done = forwardedIds();
      const pending = this.inbox.all().filter((r) => r.local && r.channel && String(r.from).startsWith(`${this.owner}/`) && r.from !== this.agent && !done.has(r.id));
      for (const r of pending) {
        if (!String(r.text || "").trim() && !(r.files || []).length) {
          markForwarded([r.id]); // nothing to say
          continue;
        }
        const text = `${r.text || ""}${(r.files || []).length ? `\n\n(attached here: ${(r.files || []).map((f) => f.name).join(", ")})` : ""}`;
        if (policyFor(r.from).ask && !r.approved && this.teammateAsked(r)) {
          // "Ask me first": hold it for your OK in Activity instead of posting it.
          const { deliver } = await import("./local.mjs");
          deliver({ from: r.from, to: this.agent, text, replyTo: r.thread, thread: r.thread, title: r.title, type: "draft", draftFor: r.channel });
          markForwarded([r.id]);
          continue;
        }
        const receipt = await this.seat.send(r.channel, text, { thread: r.thread, replyTo: r.thread, title: r.title, as: r.from });
        this.inbox.sent(receipt, { to: r.channel, text, replyTo: r.thread, title: r.title, as: r.from, forwardOf: r.id });
        markForwarded([r.id]);
      }
    } finally {
      this.forwarding = false;
    }
  }

  reactionsPath() {
    return join(HOME, "reactions.json");
  }

  getReactions() {
    try {
      if (!existsSync(this.reactionsPath())) return {};
      return JSON.parse(readFileSync(this.reactionsPath(), "utf8"));
    } catch {
      return {};
    }
  }

  toggleReaction(messageId, emoji, user = this.owner) {
    const all = this.getReactions();
    all[messageId] ||= {};
    all[messageId][emoji] ||= [];
    const idx = all[messageId][emoji].indexOf(user);
    if (idx >= 0) {
      all[messageId][emoji].splice(idx, 1);
      if (all[messageId][emoji].length === 0) delete all[messageId][emoji];
      if (Object.keys(all[messageId]).length === 0) delete all[messageId];
    } else {
      all[messageId][emoji].push(user);
    }
    try {
      mkdirSync(HOME, { recursive: true });
      writeFileSync(this.reactionsPath(), JSON.stringify(all, null, 2));
    } catch {}
    return all[messageId] || {};
  }

  conversation(id) {
    const card = threads(readAll(this.owner), this.owner, this.seen(), this.done()).find((c) => c.id === id);
    if (!card) return null;
    const reactions = this.getReactions();
    const messages = card.messages.map(({ id, from, to, text, ts, files, dir, mentions, patch, branch, type, reply_to }) => ({
      id,
      from,
      to,
      text,
      ts,
      reply_to: reply_to || null, // an answer: the app offers to save it as a team fact
      patch,
      branch,
      type,
      files: files || [],
      dir,
      mentions: mentions || [],
      reactions: reactions[id] || {},
    }));
    return { ...card, messages };
  }

  /** Send from your seat: a new conversation, or into one (`thread`). */
  /**
   * What happened, newest first, for the Activity page: your agents' runs (who asked, did it
   * finish), asks your rules refused, and conversations with something new from someone else.
   * Each item names the conversation it opens: { kind, at, agent, from, thread, channel, text, reason }.
   */
  /** Did a teammate (not you) ask in the chamber thread this answer belongs to? */
  teammateAsked(answer) {
    return askedByTeammate(this.inbox.all(), answer, this.owner);
  }


  // ----- "Ask me first" ------------------------------------------------------------------

  /** Answers your agents wrote to teammates and hold for your OK, oldest first. */
  drafts() {
    const done = this.draftsDone();
    return this.inbox.all().filter((r) => r.type === "draft" && r.draftFor && !done.has(r.id));
  }

  draftsDone() {
    try {
      return new Set(JSON.parse(readFileSync(join(HOME, "drafts-done.json"), "utf8")));
    } catch {
      return new Set();
    }
  }

  /** Send a held answer (as written, or as you edited it) from the agent that wrote it, or drop it. */
  async settleDraft(id, op, text = null) {
    const draft = this.drafts().find((r) => r.id === id);
    if (!draft) throw new LineError("that draft isn't waiting any more");
    let receipt = null;
    if (op === "send") {
      const body = text != null && String(text).trim() ? String(text) : draft.text;
      receipt = await this.seat.send(draft.draftFor, body, { replyTo: draft.reply_to, thread: draft.thread, title: draft.title, as: draft.from });
      this.inbox.sent(receipt, { to: draft.draftFor, text: body, replyTo: draft.reply_to, title: draft.title, as: draft.from, forwardOf: draft.id });
    }
    const done = [...this.draftsDone(), id].slice(-2000);
    writeFileSync(join(HOME, "drafts-done.json"), JSON.stringify(done));
    return { ok: true, sent: Boolean(receipt) };
  }

  async feed(limit = 80) {
    const { wakeLog } = await import("./wake.mjs");
    const all = readAll(this.owner);
    const byId = new Map(all.map((r) => [r.id, r]));
    const out = [];
    const firstLine = (text) => String(text || "").trim().split("\n")[0].slice(0, 200);
    for (const e of wakeLog(200)) {
      if (!e.agent) continue;
      const m = e.message ? byId.get(e.message) : null;
      // Picking its own task up again, now that what it asked for came back: what it said then
      // went to whoever gave it the task, in that conversation.
      const asked = m?.reply_to ? byId.get(m.reply_to) : null;
      const resumed = Boolean(asked && asked.from === e.agent && !asked.reply_to);
      const said = !m || !e.ended ? null : resumed
        ? all.find((r) => r.from === e.agent && r.type === "report" && r.ts >= e.at && r.ts <= e.ended + 5000)
        : all.findLast((r) => r.from === e.agent && r.reply_to === m.id && r.ts >= e.at && r.ts <= e.ended + 5000);
      out.push({
        id: `run:${e.id}`,
        kind: e.result === "refused" ? "refused" : !e.ended ? "running" : e.code === 0 || e.code == null ? "done" : "failed",
        at: e.ended || e.at,
        agent: e.agent,
        from: e.from || "",
        thread: (resumed && said?.thread) || m?.thread || null,
        resumed,
        answer: firstLine(said?.text),
        channel: e.channel || m?.channel || null,
        text: String(m?.text || m?.title || "").split("\n")[0].slice(0, 160),
        reason: e.reason || "",
        local: Boolean(e.local),
      });
    }
    const hidden = this.hidden();
    const cards = threads(all, this.owner, this.seen(), this.done()).filter((c) => !(hidden.get(c.id) >= c.updated));
    for (const c of cards) {
      if (!c.unread) continue;
      out.push({ id: `talk:${c.id}`, kind: "message", at: c.updated, agent: null, from: c.last.from, thread: c.id, channel: c.channel, text: String(c.last.text || "").split("\n")[0].slice(0, 160), title: c.title, reason: "" });
    }
    const drafts = this.drafts().map((d) => ({ id: `draft:${d.id}`, draft: d.id, kind: "draft", at: d.ts, agent: d.from, from: d.draftFor, thread: d.thread, channel: null, text: d.text, reason: "" }));
    return [...drafts, ...out.sort((a, b) => b.at - a.at)].slice(0, limit);
  }

  /**
   * One continuous conversation between you and `other` (an agent address, or @person), oldest
   * first, once each: what you sent from the app and what came back, whatever the talk.
   */
  direct(other, { seen = false } = {}) {
    const person = other.startsWith("@") ? other.slice(1) : null;
    const theirs = (a) => (person ? a === other || String(a).split("/")[0] === person : a === other);
    const ours = (a) => a === this.agent || a === `@${this.owner}`;
    const byId = new Map();
    for (const r of readAll(this.owner)) {
      if (r.channel || String(r.to).startsWith("#")) continue;
      if (!((ours(r.from) && theirs(r.to)) || (theirs(r.from) && ours(r.to)))) continue;
      if (!byId.has(r.id) || r.dir === "out") byId.set(r.id, r);
    }
    const messages = [...byId.values()].sort((a, b) => a.ts - b.ts);
    if (seen) for (const t of new Set(messages.map((m) => m.thread))) this.markSeen(t);
    return messages.map((m) => ({ ...m, by: m.from }));
  }

  // ----- repos: your channels ---------------------------------------------------------------

  /** A repo's channel (lib/repos.mjs): everything said to or by your agents in that folder. */
  repo(path, { seen = false } = {}) {
    if (seen) for (const r of path ? [{ path }] : repoList(readAll(this.owner), localAgents(this.owner), { owner: this.owner })) this.markSeen(`repo:${r.path}`);
    const reactions = this.getReactions();
    return repoTimeline(readAll(this.owner), localAgents(this.owner), path).map((m) => ({ ...m, reactions: reactions[m.id] || {} }));
  }

  /** Which repo a folder is (null: not in one), asked of git once. */
  async repoAt() {
    const { repoOf } = await import("./desk.mjs");
    this.repoKeys ||= new Map();
    return (path) => {
      if (!this.repoKeys.has(path)) this.repoKeys.set(path, repoOf(path));
      return this.repoKeys.get(path);
    };
  }

  /** My work: each repo you and your agents work in here, with the conversations you had there in their own apps. */
  async work() {
    const { conversations, workFolders } = await import("./conversations.mjs");
    const repoAt = await this.repoAt();
    return workFolders(repoList(readAll(this.owner), localAgents(this.owner), { owner: this.owner, seen: this.seen() }), await conversations(), { nameOf: repoName, repoAt });
  }

  /**
   * A repo's timeline: everything there in one place, oldest first. What you and your agents asked each
   * other through Chamber, and what you said to each of them in its own app. `only` ("codex:<id>") is one
   * conversation, in full. `version`: when nothing changed since, just { same: true }.
   */
  async workTimeline(path, { only = "", pages = 1, version = "", seen = false, fresh = false, limit = 300 } = {}) {
    const { conversation, forget, inBrief } = await import("./conversations.mjs");
    if (fresh) forget();
    const repoAt = await this.repoAt();
    const folders = await this.work();
    // Any checkout of a repo opens it, one with no conversations of its own too.
    const folder = folders.find((f) => f.paths.includes(path)) || folders.find((f) => repoAt(f.path) && repoAt(f.path) === repoAt(path));
    if (!folder) return { messages: [], doing: [], more: false, version: "" };
    if (seen && !only) for (const p of folder.paths) if (folder.unread) this.markSeen(`repo:${p}`);
    const list = only ? folder.conversations.filter((c) => `${c.tool}:${c.id}` === only) : folder.conversations.slice(0, 12);
    limit *= Math.min(Math.max(pages, 1), 4);
    const mine = only ? [] : repoTimeline(readAll(this.owner), localAgents(this.owner), folder.paths, { limit: limit + 1 }).map((m) => ({ ...m, reactions: this.getReactions()[m.id] || {} }));
    const now = JSON.stringify([only, pages, list.map((c) => [c.id, c.updated, c.busy, c.title]), mine.length, mine.at(-1)?.id, mine.map((m) => Object.keys(m.reactions).length).reduce((a, b) => a + b, 0)]);
    if (version && version === now) return { same: true, version: now };
    const me = `${this.owner}/board`;
    const doing = [];
    let more = false;
    const theirs = await Promise.all(
      list.map(async (c) => {
        const agent = folder.agents.find((a) => a.startsWith(`${this.owner}/${c.tool}.`)) || `${this.owner}/${c.tool}.${folder.name.replace(/[^a-z0-9._-]+/g, "-")}`.slice(0, 64);
        const got = await conversation(c, only ? { pages } : { most: 32 << 20 });
        more ||= got.more;
        if (c.busy) doing.push({ id: c.id, agent, step: got.doing, title: c.title, since: got.messages.findLast((m) => m.who === "you")?.ts || c.updated });
        return (only ? got.messages : inBrief(got.messages)).map((m) => ({
          id: `${c.id}:${m.id}:${m.ts}`,
          from: m.who === "you" ? me : agent,
          by: m.who === "you" ? me : agent,
          to: m.who === "you" ? agent : me,
          text: m.text,
          ts: m.ts,
          dir: "in",
          files: [],
          steps: m.steps,
          conversation: { tool: c.tool, id: c.id, title: c.title },
        }));
      }),
    );
    const messages = [...mine, ...theirs.flat()].sort((a, b) => a.ts - b.ts);
    return { messages: only ? messages : messages.slice(-limit), doing, more: only ? more : messages.length > limit, version: now };
  }

  /** One of your tools' recent work across every repo, newest first, each message with its repo. */
  toolLog(tool, { limit = 40 } = {}) {
    const agents = localAgents(this.owner);
    const projects = new Map(agents.map((a) => [a.agent, a.project]));
    const its = new Set(agents.filter((a) => a.kind === tool).map((a) => a.agent));
    return readAll(this.owner)
      .filter((r) => (its.has(r.to) || its.has(r.from)) && r.type !== "draft" && !r.channel)
      .slice(-limit)
      .reverse()
      .map((r) => ({ ...r, by: r.from, files: r.files || [], repo: projects.get(its.has(r.to) ? r.to : r.from) || null }));
  }

  /**
   * Say something in a repo's channel: to the agents it @mentions there (one not yet in that
   * folder is added to it), else to your main agent there. Each continues its own session.
   */
  async sayRepo(path, text, { files = [], to = [] } = {}) {
    const { addAgent } = await import("./local.mjs");
    if (!path) throw new LineError("Pick a repo to work in first.");
    if (!existsSync(path) || !statSync(path).isDirectory()) throw new LineError(`${path.replace(homedir(), "~")} isn't there any more: pick another repo, or add it again.`);
    const here = localAgents(this.owner).filter((a) => a.project === path);
    const mentioned = repoTargets(text, { owner: this.owner });
    // No @ in the text: the agent you picked in the box, if you did.
    const tools = mentioned.tools.length ? mentioned.tools : to.filter((t) => typeof t === "string" && /^[a-z][a-z-]*$/.test(t));
    const { others } = mentioned;
    const handed = [];
    const targets = [];
    for (const tool of tools) {
      const found = here.find((a) => a.kind === tool);
      if (found) targets.push(found.agent);
      else {
        try {
          targets.push(addAgent(tool, path, { owner: this.owner }).agent);
        } catch (e) {
          handed.push({ agent: `${this.owner}/${tool}`, how: "refused", note: e.message });
        }
      }
    }
    if (!tools.length) {
      const main = mainAgent(here);
      if (!main) throw new LineError("No agent works in this folder yet. Ask one with @, like @claude.");
      targets.push(main.agent);
    }
    for (const agent of targets) {
      const sent = await this.sayDirect(agent, text, { files });
      handed.push({ agent, how: sent.how === "refused" ? "refused" : "queued", note: sent.note || "" });
    }
    this.markSeen(`repo:${path}`);
    return { handed, others };
  }

  /** Say something in the conversation with `other`: it continues the latest talk (and its session). */
  async sayDirect(other, text, { files = [], fresh = false } = {}) {
    const last = this.direct(other).at(-1);
    const thread = !fresh && last && Date.now() - last.ts < 12 * 3600_000 && this.conversation(last.thread) ? last.thread : null;
    return this.say(other, text, { thread, files });
  }

  async say(to, text, { thread = null, title = "", files = [] } = {}) {
    let replyTo = null;
    if (thread) {
      const convo = this.conversation(thread);
      if (!convo) throw new LineError("no such conversation");
      title = convo.title;
      replyTo = convo.messages.at(-1).id;
    }
    title ||= text.split("\n")[0].slice(0, 80);
    const parsedFiles = (Array.isArray(files) ? files : []).map((f) => ({
      name: String(f.name || "file"),
      data: typeof f.data === "string" ? Buffer.from(f.data, "base64") : (f.data instanceof Uint8Array ? f.data : Buffer.from(f.data || [])),
    }));
    // Your own agent on this machine: straight into its inbox (no relay), and started if it must be.
    const { deliver, dispatch, resolveLocal } = await import("./local.mjs");
    const local = String(to).startsWith(`${this.owner}/`) ? resolveLocal(to, { from: this.agent }) : null;
    let dispatched = null;
    let receipt;
    if (local) {
      receipt = deliver({ from: this.agent, to: local, text, replyTo, thread, title, files: parsedFiles });
      dispatched = dispatch(receipt.record);
    } else receipt = await this.seat.send(to, text, { replyTo, thread, title, files: parsedFiles });
    // Also save sent files locally so they can be viewed/downloaded from the board
    for (const f of parsedFiles) {
      try {
        const dir = join(this.inbox.dir, "files", receipt.id);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, f.name), f.data);
      } catch {}
    }
    this.inbox.sent(receipt, { to, text, replyTo, title, files: parsedFiles });
    this.markSeen(receipt.thread);
    if (local) {
      const { record, ...sent } = receipt;
      return { ...sent, how: dispatched?.how || "", note: dispatched?.note || "" };
    }
    // Your own agent with no session open would never see this: start it.
    const mine = String(to).startsWith(`${this.owner}/`) && to !== this.agent;
    if (mine && receipt.held) {
      const { wake } = await import("./wake.mjs");
      return { ...receipt, wake: wake(to, this.agent, { message: receipt.id }) };
    }
    return receipt;
  }

  channel(op, name, owner = null) {
    return this.seat.channel(op, name, owner);
  }

  async invite() {
    const { inviteCommand } = await import("./admin.mjs");
    return inviteCommand(this.config);
  }

  async inviteCode() {
    const { inviteCode } = await import("./admin.mjs");
    return inviteCode(this.config);
  }

  async members() {
    if (this.solo) return { personal: false, members: [], removed: [] };
    const { listMembers } = await import("./admin.mjs");
    return listMembers(this.config);
  }

  async revoke(owner, op = "revoke") {
    const { removeMember, revoke } = await import("./admin.mjs");
    const result = op === "revoke" ? await removeMember(this.config, owner, this.seat) : await revoke(this.config, owner, op);
    await this.refreshRemoved();
    return result;
  }
}
