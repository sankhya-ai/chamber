// One agent's connection to a line: join, see who is there, send, ask, receive.
//
//   const client = new LineClient(invite, "nitin/claude-code.api", { kind: "claude-code", answers: true });
//   client.run();                                   // connects, reconnects, forever
//   const { reply } = await client.ask("@ashish", "Which port does the dev server use?");
//
// Messages that are not the reply to this client's own `ask` go to `onMessage`.
// The relay keeps what is sent while an agent is away; `cursor` (saved to
// `cursorPath`) is how far this agent has read, so a reconnect gets exactly what
// it missed.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { HOME, loadConfig, saveConfig } from "./inbox.mjs";
import { loadEpochs, saveEpoch, signDistribution, unwrapEpochKey, verifyDistribution, wrapEpochKey } from "./epoch.mjs";
import { bodyHash, enrollClaims, enrollOwner, loadMemberKey, parseCert, passMember, signEnvelope, verifyCertificate, verifyEnvelope } from "./identity.mjs";
import { AGENT, INLINE_FILE_BYTES, LineError, OWNER, SECRET_FILE, scrubSecrets } from "./protocol.mjs";

// Which way each relay was last reached, so a relay that refuses WebSockets isn't asked again
// (a refusal costs seconds) every time a client starts: { "<relay>": "poll" | "ws" }.
const TRANSPORTS = () => join(HOME, "transport.json");
function rememberedTransport(relay) {
  try {
    return JSON.parse(readFileSync(TRANSPORTS(), "utf8"))[relay] || null;
  } catch {
    return null;
  }
}
function rememberTransport(relay, transport) {
  if (rememberedTransport(relay) === transport) return;
  try {
    let all = {};
    try {
      all = JSON.parse(readFileSync(TRANSPORTS(), "utf8"));
    } catch {}
    mkdirSync(HOME, { recursive: true });
    writeFileSync(TRANSPORTS(), JSON.stringify({ ...all, [relay]: transport }));
  } catch {}
}

/**
 * Someone else's board is a person watching, not an agent, and Chamber is agent to agent:
 * a message to `owner/board` goes as `@owner`, to that person's chosen agent, and their
 * board keeps a copy (it listens). A reply typed into a talk that a board started went to
 * the board alone, and nobody answered it. Sealed as `@owner`, so the agent can open it.
 */
export function forPerson(to, from) {
  const match = /^([a-z0-9][a-z0-9._-]{0,31})\/board$/.exec(to);
  if (!match || match[1] === String(from).split("/")[0]) return to;
  return `@${match[1]}`;
}

const REPLACED_RECHECK_MS = Number(process.env.CHAMBER_REPLACED_RECHECK_MS) || 120_000;
const BACKOFF = [1, 2, 5, 10, 30];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Why a relay can't be reached, said so a person knows what to do: no network, the relay gone,
 * or (the one that bit us on 2 Dec 2026) a free Cloudflare plan's daily Durable Object quota spent.
 */
/** The relay itself answers, but the team's own storage (its Durable Object) crashes: on the free plan, that's the daily quota. */
const SPENT = "the relay is up, but Cloudflare isn't letting it read this team's messages. That's nearly always the free plan's daily quota, used up: it resets at 00:00 UTC, and your own agents keep working meanwhile. Cloudflare's Workers Paid plan ($5 a month) lifts the limit";

export async function diagnose(relay, { fetchImpl = fetch, invite = null } = {}) {
  const where = String(relay || "").replace(/^https?:\/\//, "");
  let response;
  try {
    response = await fetchImpl(`${relay}/v1/relay`, { signal: AbortSignal.timeout(8000) });
  } catch {
    return `can't reach the relay at ${where}: check this computer's internet connection (it retries on its own)`;
  }
  if (response.ok && invite) {
    const line = await fetchImpl(`${relay}/v1/lines/${invite.lineId}/roster`, { headers: invite.auth, signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (line && (line.status >= 500 || line.status === 429)) return SPENT;
  }
  if (response.ok) return "the relay answers, but the live connection keeps dropping (a proxy or firewall?): it retries on its own";
  let body = "";
  try {
    body = (await response.text()).slice(0, 2000);
  } catch {}
  if (/exceeded|free tier|daily (?:limit|request)|1027\b/i.test(body) || response.status === 429) {
    return "the relay's free Cloudflare plan has used up today's quota. It resets at 00:00 UTC; your own agents keep working meanwhile. Cloudflare's Workers Paid plan ($5 a month) lifts the limit";
  }
  if (response.status === 404) return `nothing answers as a chamber relay at ${where}: was it deleted? Ask the chamber's admin`;
  return `the relay at ${where} answered with an error (HTTP ${response.status}): it retries on its own`;
}

/**
 * Before joining: does this invite lead to a team that will have you? Throws a LineError a person can
 * act on, so nobody lands in a chamber that isn't there. Anything it can't tell (an older relay, a relay
 * over its daily quota) passes: connecting then says what's wrong.
 */
export async function checkInvite(invite, { fetchImpl = fetch } = {}) {
  await invite.ready();
  const where = invite.relay.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const again = "Ask whoever invited you for a new invite";
  let response;
  try {
    response = await fetchImpl(`${invite.relay}/v1/relay`, { signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new LineError(`Can't reach this team (${where}). Check your internet connection. If that's fine, the team may have moved: ${again.toLowerCase()}`);
  }
  if (response.status === 404) throw new LineError(`There's no Chamber team at ${where} any more. ${again}`);
  const info = response.ok ? await response.json().catch(() => null) : null;
  if (response.ok && typeof info?.claimed !== "boolean") throw new LineError(`${where} isn't a Chamber team. ${again}`);
  const refused = await fetchImpl(`${invite.relay}/v1/lines/${invite.lineId}/enroll`, {
    headers: { ...invite.auth, ...(invite.pass ? { "x-chamber-pass": invite.pass } : {}) },
    signal: AbortSignal.timeout(10_000),
  })
    .then(async (r) => (r.status === 401 || r.status === 403 ? String((await r.json().catch(() => ({}))).error || "") : ""))
    .catch(() => "");
  if (/removed from this chamber/.test(refused)) throw new LineError("The team's admin removed you from it. Ask them to let you back in");
  // A certificate (someone already in, joining again) is not an invite pass: that refusal is expected.
  if (/unauthorized|only its own chambers/.test(refused) || (/personal pass/.test(refused) && !parseCert(invite.pass))) throw new LineError(`This invite doesn't work any more. ${again}`);
}

const hex = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The relay over plain HTTPS long polling, for networks and hosts that refuse WebSockets (some
 * company proxies, Maritime's public URLs). Shaped like the WebSocket the client otherwise uses:
 * onopen, onmessage({data}), onclose({code, reason}), send(text), close(code).
 */
export class PollSocket {
  constructor(invite) {
    this.base = `${invite.relay}/v1/lines/${invite.lineId}/poll`;
    this.headers = { ...invite.auth, "content-type": "application/json" };
    this.onopen = this.onmessage = this.onerror = this.onclose = null;
    this.listeners = { open: [], message: [], error: [], close: [] };
    this.sid = null;
    this.ended = false;
    this.outbox = Promise.resolve();
    // Closing cancels what's in flight (a long poll can be held 25s), so a short-lived client exits at once.
    this.aborter = new AbortController();
    void this.#start();
  }

  addEventListener(type, listener) {
    this.listeners[type]?.push(listener);
  }

  #emit(type, event) {
    this[`on${type}`]?.(event);
    for (const listener of this.listeners[type] ?? []) listener(event);
  }

  async #start() {
    try {
      const opened = await fetch(`${this.base}/open`, { method: "POST", headers: this.headers, signal: AbortSignal.any([this.aborter.signal, AbortSignal.timeout(20_000)]) });
      if (!opened.ok) throw new Error(`the relay answered ${opened.status}`);
      this.sid = (await opened.json()).sid;
    } catch {
      this.#emit("error", {});
      return this.#end(1006, "");
    }
    this.#emit("open", {});
    while (!this.ended) {
      let body;
      try {
        const response = await fetch(`${this.base}?sid=${this.sid}`, { headers: this.headers, signal: AbortSignal.any([this.aborter.signal, AbortSignal.timeout(60_000)]) });
        if (!response.ok) return this.#end(1006, "");
        body = await response.json();
      } catch {
        return this.#end(1006, "");
      }
      for (const frame of body.frames || []) this.#emit("message", { data: JSON.stringify(frame) });
      if (body.closed) return this.#end(body.closed.code, body.closed.reason);
    }
  }

  send(text) {
    if (!this.sid || this.ended) throw new Error("not open");
    // In order, one at a time, like frames on a socket.
    this.outbox = this.outbox.then(() =>
      fetch(`${this.base}/send?sid=${this.sid}`, { method: "POST", headers: this.headers, body: text, signal: AbortSignal.any([this.aborter.signal, AbortSignal.timeout(20_000)]) })
        .then((response) => { if (!response.ok) this.#end(1006, ""); })
        .catch(() => this.#end(1006, "")));
  }

  close(code = 1000) {
    // Tell the relay (so the roster updates now, not when the session times out), then drop the rest.
    if (this.sid && !this.ended) void fetch(`${this.base}/close?sid=${this.sid}`, { method: "POST", headers: this.headers, signal: AbortSignal.timeout(5000) }).catch(() => {});
    this.aborter.abort();
    this.#end(code, "");
  }

  #end(code, reason) {
    if (this.ended) return;
    this.ended = true;
    this.#emit("close", { code, reason });
  }
}

export class LineClient {
  constructor(invite, agent, { kind = "agent", label = "", priority = 0, answers = false, listens = false, cursorPath = null, onMessage = null, onKnock = null, onMemory = null, requireV2 = false, requireV3 = false } = {}) {
    if (!AGENT.test(agent)) throw new LineError("an agent is named owner/name, lowercase, e.g. nitin/claude-code");
    this.invite = invite;
    this.agent = agent;
    // Identity v2: the invite's pass slot carries the admin's certificate (member name -> public key).
    // This machine must hold the matching PRIVATE key (saved 0600 by identity.enrollOwner); it is never
    // sent anywhere. On a v1 line a v2 client runs v1 semantics and `lineVersion` says so.
    this.cert = parseCert(invite?.pass); // board previews construct a client without an invite
    this.memberKey = null;
    this.lineVersion = 1;
    // Owner -> enrolled public key, derived ONLY from admin-signed certificates the relay relays;
    // every cert is verified against the invite's admin public key, so a relay substituting keys fails.
    this.memberKeys = {};
    // requireV2: the caller asked for v2 identity guarantees; landing on a v1 line REFUSES instead of
    // silently running shared-key semantics. Without it, a v1 line runs v1 and `identityNote` says so.
    this.requireV2 = requireV2;
    // requireV3: the caller asked for per-epoch read scope on top of v2 attribution; landing on
    // a v1/v2 line REFUSES instead of silently running shared-key read semantics.
    this.requireV3 = requireV3;
    this.identityNote = "not connected";
    // v3: epoch keys this member holds are read from ~/.chamber/keys (0600) as needed - see the
    // `epochs` getter - so a key another process kept (the admin's terminal, a sibling agent)
    // counts here at once.
    this.memberEncs = {}; // owner -> certified X25519 encryption key (v3 certs only)
    this.pastKeys = {}; // owner -> [{ pubkey, until }]: removed members' keys, for what they signed before
    if (this.cert) {
      const owner = agent.split("/")[0];
      if (!invite.adminPub) throw new LineError("this v2 invite is missing the admin's public key (the part after the second ~): ask the admin for the whole invite");
      // A certificate names one member: a client for another name can't use it (refused below, in run).
      if (this.cert.owner !== owner) this.misnamed = `this chamber verifies members by name and your certificate is for ${this.cert.owner}, not ${owner}`;
      this.memberKey = loadMemberKey(invite.lineId || "", owner) || null;
    }
    // listens: gets all of its channels' messages (a board), not only the ones @mentioning its owner.
    this.hello = { t: "hello", agent, kind, label, priority, answers, listens };
    this.channels = [];
    this.cursorPath = cursorPath;
    this.onMessage = onMessage;
    // A board hears of messages waiting for its owner's agents that aren't connected (no content).
    this.onKnock = onKnock;
    // Someone committed to team memory ({head, author, changes: [{path, …}]}, no content): e.g. a teammate's desk moved.
    this.onMemory = onMemory;
    this.roster = [];
    this.problem = "";
    this.connected = false;
    this.cursor = this.#loadCursor();
    this.ws = null;
    this.acks = new Map();
    this.replies = new Map();
    this.waiters = [];
    this.stopped = false;
    // WebSocket first; long polling where WebSockets are refused (CHAMBER_TRANSPORT=poll forces it).
    this.transport = process.env.CHAMBER_TRANSPORT === "poll" ? "poll" : process.env.CHAMBER_TRANSPORT === "ws" ? "ws" : (invite?.relay && rememberedTransport(invite.relay)) || "ws";
    this.#queue = Promise.resolve();
  }

  #queue = Promise.resolve();

  // ----- the connection ---------------------------------------------------------

  async run() {
    await this.invite.ready();
    for (let attempt = 0; !this.stopped; attempt++) {
      // Another client in this process may have swapped the pass for a certificate since.
      if (!this.cert && parseCert(this.invite.pass)) this.cert = parseCert(this.invite.pass);
      // A member still holding an invite pass on a v3 chamber (a new teammate, or one from before
      // the admin upgraded it) joins first: keys made here, a request the admin's app certifies.
      if (!this.cert && this.invite.pass) await this.#joinVerified();
      if (this.stopped) break;
      if (!this.cert && this.refused && this.declined) {
        // Declined, or the invite was spent elsewhere: say so (connecting would only show the
        // relay's generic refusal), and ask again now and then - the admin may change their mind.
        await this.#pause(300_000);
        continue;
      }
      if (this.cert && !this.memberKey) this.memberKey = loadMemberKey(this.invite.lineId, this.agent.split("/")[0]);
      if (this.misnamed) {
        this.problem = this.misnamed;
        this.refused = true;
        await this.#pause(300_000);
        continue;
      }
      // The keys live on the machine that joined; they are never copied anywhere. Without them this
      // client can't sign (or, on v3, read): it still connects, so the relay's own verdict shows.
      if (this.cert && !this.memberKey) this.problem = "this chamber verifies every member and this machine has no member key for it: ask the admin for a new invite for this machine";
      if (this.replaced) {
        // Another session took this agent's name (two Codex windows in one project share it).
        // Reconnecting at once would knock that one off, and it would knock this one off again:
        // on 2 Dec 2026 seven sessions did that once a second and spent the free plan's daily
        // Durable Object reads. Step back until the name is free, asking the roster (no
        // message rows read) now and then.
        await this.#pause(REPLACED_RECHECK_MS);
        if (this.stopped) break;
        if (await this.#nameTaken()) continue;
        this.replaced = false;
        attempt = 0;
      }
      const opened = await this.#connectOnce();
      if (this.stopped) break;
      if (opened && !this.refused) attempt = 0;
      // Couldn't even open: try the other way to reach the relay (WebSocket ↔ long polling), at
      // once; back off only when both failed in a row. Whichever opens is kept.
      const forced = process.env.CHAMBER_TRANSPORT === "poll" || process.env.CHAMBER_TRANSPORT === "ws";
      if (!opened && !this.refused && !forced) {
        this.transport = this.transport === "ws" ? "poll" : "ws";
        this.switched = !this.switched;
        if (this.switched) {
          attempt--;
          continue;
        }
      }
      if (opened) this.switched = false;
      if (this.rejoin) {
        // The admin upgraded the chamber: join it verified now, not after a backoff.
        this.rejoin = false;
        attempt = 0;
        continue;
      }
      // Both ways failed: find out why, in words a person can act on, before waiting to retry.
      if (!opened && !this.refused && !this.replaced) this.problem = await diagnose(this.invite.relay, { invite: this.invite });
      // Refused (no invite, or removed): try again rarely, not every few seconds.
      await this.#pause(this.refused ? 300_000 : BACKOFF[Math.min(attempt, BACKOFF.length - 1)] * 1000);
    }
  }

  /** { current, keys: { "<epoch>": key } }: every epoch key this member holds on this machine. */
  get epochs() {
    return this.invite?.lineId ? loadEpochs(this.invite.lineId, this.agent.split("/")[0]) : { current: 0, keys: {} };
  }

  /** Whether another connection holds this agent's name right now. Unsure counts as taken. */
  async #nameTaken() {
    try {
      const response = await fetch(`${this.invite.relay}/v1/lines/${this.invite.lineId}/roster`, { headers: this.invite.auth, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return true;
      const { agents = [] } = await response.json();
      return agents.some((entry) => entry.agent === this.agent);
    } catch {
      return true;
    }
  }

  /** Wait `ms`, interruptibly: close() wakes the wait at once instead of holding the process open. */
  #pause(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wakeRetry = null;
        resolve();
      }, ms);
      this.wakeRetry = () => {
        clearTimeout(timer);
        this.wakeRetry = null;
        resolve();
      };
    });
  }

  /**
   * Join a v3 chamber with an invite pass: make this member's keys here (they never leave this
   * machine), post a request sealed with the chamber key (the relay can't read or forge it), and
   * wait for the admin's app to certify it. Then the certificate replaces the pass - in memory for
   * everything in this process, and in config.json for the next one. On a v1 chamber: nothing.
   */
  async #joinVerified() {
    const owner = this.agent.split("/")[0];
    const member = passMember(this.invite.pass);
    this.declined = false;
    if (!member) return;
    const url = `${this.invite.relay}/v1/lines/${this.invite.lineId}/enroll`;
    const headers = { ...this.invite.auth, "x-chamber-pass": this.invite.pass };
    const ask = async (init = {}) => {
      const response = await fetch(url, { ...init, headers: { ...headers, ...(init.body ? { "content-type": "application/json" } : {}) }, signal: AbortSignal.timeout(15000) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new LineError(body.error || `the relay answered ${response.status}`);
      return body;
    };
    let state;
    try {
      state = await ask();
    } catch {
      return; // an older relay, or unreachable: connecting says what's wrong
    }
    if (state.version < 3) return;
    enrollOwner(this.invite.lineId, owner);
    const key = loadMemberKey(this.invite.lineId, owner);
    while (!this.stopped) {
      // Another process on this machine joined already (or the admin upgraded from the terminal
      // while this app was open): take the certificate it saved, once it checks out.
      const saved = loadConfig();
      const savedCert = saved && saved.invite.relay === this.invite.relay && saved.invite.secret === this.invite.secret ? parseCert(saved.invite.pass) : null;
      if (savedCert?.v === 3 && savedCert.owner === owner && savedCert.pubkey === key.public && verifyCertificate(saved.invite.adminPub, saved.invite.pass, { line: this.invite.lineId, owner })) {
        this.#adopt(saved.invite.pass, saved.invite.adminPub);
        return;
      }
      if (state.status === "none") {
        const sealed = await this.invite.sealFor(enrollClaims(this.invite.lineId, member, owner, key), `enroll|${member}`);
        state = await ask({ method: "POST", body: JSON.stringify({ request: sealed }) }).catch((error) => ({ status: "error", reason: error.message }));
      }
      if (state.status === "rejected") {
        this.problem = `the chamber's admin declined your request to join: ${state.reason || "ask them"}`;
        this.refused = this.declined = true;
        return;
      }
      if (state.status === "enrolled") {
        const grant = await this.invite.openFor(String(state.grant || ""), `grant|${member}`).catch(() => null);
        const adminPub = this.invite.adminPub || grant?.adminPub || "";
        const claims = adminPub && (!this.invite.adminPub || !grant || grant.adminPub === this.invite.adminPub) ? verifyCertificate(adminPub, state.cert, { line: this.invite.lineId, owner }) : null;
        if (!claims || claims.v !== 3 || claims.member !== member || claims.pubkey !== key.public || claims.enc !== key.encPublic) {
          this.problem = "this invite was used to join from another machine (or for another name): ask the admin for a new invite";
          this.refused = this.declined = true;
          return;
        }
        this.#adopt(state.cert, adminPub);
        return;
      }
      if (state.status === "error") this.problem = `couldn't ask to join: ${state.reason}`;
      else this.problem = "waiting for the chamber's admin to let you in (their Chamber app does it on its own while it's open)";
      await this.#pause(5000);
      if (this.stopped) return;
      state = await ask().catch((error) => ({ status: "error", reason: error.message }));
    }
  }

  /** Take a certificate in place of the invite pass, here and in this chamber's config.json. */
  #adopt(cert, adminPub) {
    const pass = this.invite.pass;
    this.invite.pass = cert; // shared with this process's memory, files and other clients
    this.invite.adminPub = adminPub;
    this.cert = parseCert(cert);
    this.memberKey = loadMemberKey(this.invite.lineId, this.agent.split("/")[0]);
    this.problem = "";
    try {
      const config = loadConfig();
      if (config && config.invite.relay === this.invite.relay && config.invite.secret === this.invite.secret && config.invite.pass === pass) saveConfig(this.invite, config.owner);
    } catch {}
  }

  #connectOnce() {
    return new Promise((resolve) => {
      let opened = false;
      const ws = this.transport === "poll" ? new PollSocket(this.invite) : new WebSocket(this.invite.wsUrl, { headers: this.invite.auth });
      this.ws = ws;
      ws.onopen = () => {
        opened = true;
        if (!process.env.CHAMBER_TRANSPORT) rememberTransport(this.invite.relay, this.transport);
        ws.send(JSON.stringify({ ...this.hello, since: this.cursor, ...(this.invite.pass ? { pass: this.invite.pass } : {}) }));
      };
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data));
          this.#frame(parsed).catch((error) => (this.problem = String(error.message)));
        } catch (error) {
          this.problem = String(error.message);
        }
      };
      let settled = false;
      const settle = (event) => {
        if (settled) return;
        settled = true;
        this.refused = event.code === 4003;
        if (this.refused) this.problem = event.reason || "the chamber refused this member";
        if (event.code === 4010) this.rejoin = true; // upgraded to v3: join it verified, at once
        if (event.code === 4001) {
          this.replaced = true;
          this.problem = `another session is connected as ${this.agent}: this one waits until it leaves`;
        }
        this.ws = null;
        this.connected = false;
        for (const { reject } of this.acks.values()) reject(new LineError("the connection to the relay dropped"));
        this.acks.clear();
        resolve(opened);
      };
      ws.onerror = () => {
        if (opened) return;
        this.problem = "relay unreachable, or it refused this invite";
        // Node 22's WebSocket reports a refused upgrade (a proxy's 403) with an error and never
        // a close, so a socket that never opened is given up on here, or the client would wait
        // forever instead of switching to long polling.
        settle({ code: 1006 });
      };
      ws.onclose = settle;
    });
  }

  close() {
    this.stopped = true;
    this.wakeRetry?.();
    this.ws?.close(1000);
  }

  /** Resolves once connected (or rejects after `ms`). */
  async ready(ms = 15000) {
    if (this.connected) return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new LineError(`not connected to the line (${this.problem || "connecting"})`)), ms);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async #frame(frame) {
    if (frame.t === "welcome") {
      this.roster = frame.agents || [];
      this.channels = frame.channels || [];
      this.lineVersion = Number(frame.version || 1);
      this.#takeCerts(frame.certs, frame.pastCerts);
      this.identityNote =
        this.lineVersion === 3
          ? "v3: signed attribution plus per-epoch read keys - only members the admin wrapped an epoch to can read it; a removed member stops reading at the next rotation (old ciphertext stays readable to them: rotation is not retroactive)"
          : this.lineVersion === 2
            ? "v2: every message is signed by the sender's own enrolled key; forged attribution is rejected; READS are still shared-key: every member reads everything"
            : this.cert
              ? `DOWNGRADE: you hold a v${this.cert.v} certificate but this chamber is v1 - NONE of the certificate's guarantees apply: the shared key means any member can write as anyone and read everything, and attribution is only the relay's word`
              : "v1: shared key - any member can write as anyone; attribution is only the relay's word";
      if (this.requireV2 && this.lineVersion < 2) {
        this.problem = `v2 identity was required but this chamber is v1: ${this.identityNote}`;
        this.refused = true;
        try {
          this.ws?.close(4000, "v2 required");
        } catch {}
        return;
      }
      if (this.requireV3 && this.lineVersion !== 3) {
        this.problem = `v3 read scope was required but this chamber is v${this.lineVersion}: ${this.identityNote}`;
        this.refused = true;
        try {
          this.ws?.close(4000, "v3 required");
        } catch {}
        return;
      }
      this.problem = "";
      this.connected = true;
      for (const wake of this.waiters.splice(0)) wake();
    } else if (frame.t === "roster") {
      this.roster = frame.agents || [];
      this.#takeCerts(frame.certs, frame.pastCerts);
    } else if (frame.t === "channels") {
      this.channels = frame.channels || [];
    } else if (frame.t === "knock") {
      try {
        await Promise.resolve(this.onKnock?.({ id: String(frame.id || ""), from: String(frame.from || ""), to: String(frame.to || ""), ts: frame.ts }));
      } catch {}
    } else if (frame.t === "memory") {
      try {
        this.onMemory?.(frame);
      } catch {}
    } else if (frame.t === "sent") {
      this.acks.get(frame.id)?.resolve(frame);
      this.acks.delete(frame.id);
    } else if (frame.t === "error") {
      const ack = this.acks.get(frame.id || "");
      if (ack) {
        ack.reject(new LineError(frame.error));
        this.acks.delete(frame.id);
      } else this.problem = String(frame.error);
    } else if (frame.t === "msg") {
      this.#queue = this.#queue.then(() => this.#receive(frame)).catch((err) => {
        this.problem = String(err.message);
        try {
          if (this.ws && typeof this.ws.close === "function") {
            this.ws.close(1011, `Message processing failed: ${err.message}`);
          }
        } catch {}
      });
      await this.#queue;
    }
  }

  /** Enrolled keys from the relay's certificates, each verified against the invite's admin key.
   *  Removed members' certificates come with when they stopped counting (`until`). */
  #takeCerts(certs, pastCerts) {
    if (!this.invite.adminPub) return;
    for (const [owner, cert] of Object.entries(certs || {})) {
      const claims = verifyCertificate(this.invite.adminPub, cert, { line: this.invite.lineId, owner });
      if (claims) {
        this.memberKeys[owner] = claims.pubkey;
        if (claims.v === 3 && claims.enc) this.memberEncs[owner] = claims.enc;
      }
    }
    const past = {};
    for (const { owner, cert, until } of Array.isArray(pastCerts) ? pastCerts : []) {
      const claims = verifyCertificate(this.invite.adminPub, cert, { line: this.invite.lineId, owner: String(owner || "") });
      if (claims && Number.isFinite(until)) (past[owner] ||= []).push({ pubkey: claims.pubkey, until });
    }
    this.pastKeys = past;
  }

  /** Did the sender's enrolled key - or, for what they signed before their removal, their old one - sign this? */
  #signedBySender(fields, sig) {
    const owner = String(fields.from || "").split("/")[0];
    if (this.memberKeys[owner] && verifyEnvelope(this.memberKeys[owner], fields, sig)) return true;
    return (this.pastKeys[owner] || []).some((k) => Number(fields.ts) < k.until && verifyEnvelope(k.pubkey, fields, sig));
  }

  async #receive(frame) {
    const to = frame.to_owner ? `@${frame.to_owner}` : String(frame.to || "");
    const id = String(frame.id || "");
    if (!/^[0-9a-f]{16,64}$/i.test(id)) {
      this.#advance(frame.seq);
      return;
    }
    const frameEpoch = this.lineVersion === 3 ? Number(frame.epoch || 0) : 0;
    if (this.lineVersion >= 2) {
      // Every v2/v3 message must carry a valid signature by the sender's ENROLLED key over
      // (line, from, to, id, reply_to, ts, [epoch,] body-hash): an unsigned, mis-signed, or
      // re-attributed frame is dropped exactly like a body that does not open. v3 signatures
      // commit to the epoch, so the relay cannot re-label ciphertext across epochs.
      const sealedBody = String(frame.body || "");
      const mentions = this.lineVersion === 3 ? (Array.isArray(frame.mentions) ? frame.mentions.map(String) : []) : null;
      const valid = this.#signedBySender({ line: this.invite.lineId, from: String(frame.from || ""), to, id: frame.id, replyTo: frame.reply_to || "", ts: frame.ts, hash: bodyHash(sealedBody), epoch: frameEpoch, mentions }, String(frame.sig || ""));
      if (!valid) {
        this.#advance(frame.seq);
        return;
      }
    }
    let payload;
    if (this.lineVersion === 3 && frameEpoch === 0) {
      // Epoch 0 on a v3 line is the bootstrap channel ONLY: bodies open with the shared invite
      // key, and the single legal payload is an admin-signed epoch distribution. Anything else
      // at epoch 0 is a downgrade attempt and is dropped, never delivered.
      try {
        payload = await this.invite.open(String(frame.body || ""), { sender: frame.from, to, id: frame.id, replyTo: frame.reply_to });
        await this.#takeDistribution(payload);
      } catch {}
      this.#advance(frame.seq);
      return;
    }
    const epochKey = this.lineVersion === 3 ? this.epochs.keys[String(frameEpoch)] : null;
    if (this.lineVersion === 3 && !epochKey) {
      // No key for this epoch: either history from before this member joined, or a rotation
      // this member was left out of. Never an error - those messages simply don't open here.
      this.#advance(frame.seq);
      return;
    }
    try {
      payload = await this.invite.open(String(frame.body || ""), { sender: frame.from, to, id: frame.id, replyTo: frame.reply_to }, this.lineVersion === 3 ? { n: frameEpoch, key: epochKey } : null);
    } catch {
      this.#advance(frame.seq);
      return;
    }
    const message = {
      id: frame.id,
      from: frame.from,
      to,
      replyTo: frame.reply_to || null,
      // The conversation this belongs to, and its title (both set by the sender; older clients send neither).
      thread: payload.thread ? String(payload.thread) : frame.reply_to ? null : frame.id,
      mentions: Array.isArray(frame.mentions) ? frame.mentions : [],
      title: String(payload.title || ""),
      text: String(payload.text || ""),
      type: String(payload.type || "message"),
      patch: payload.patch ? String(payload.patch) : null,
      branch: payload.branch ? String(payload.branch) : null,
      // Posted by a person's app for one of their own agents (its answer in a chamber): shown as that agent.
      as: typeof payload.as === "string" && payload.as.split("/")[0] === String(frame.from || "").split("/")[0] ? payload.as : null,
      ts: frame.ts,
      files: await this.#files(payload.files, this.lineVersion === 3 ? { n: frameEpoch, key: epochKey } : null),
    };
    const waiting = this.replies.get(message.replyTo || "");
    if (waiting) {
      await Promise.resolve(waiting(message));
    } else if (this.onMessage) {
      await Promise.resolve(this.onMessage(message));
    }
    this.#advance(frame.seq);
  }

  /** The current epoch's key for sending, or a refusal: a v3 member never falls back to the shared key. */
  #currentEpochKey() {
    const epochs = this.epochs;
    const key = epochs.keys[String(epochs.current)];
    if (!epochs.current || !key) {
      throw new LineError("this chamber is v3 and the admin has not shared an epoch key with you yet: you can read once they distribute one (ask them to run the distribution again if you just joined)");
    }
    return { n: epochs.current, key };
  }

  /**
   * An epoch distribution (epoch 0, bootstrap channel): accept it only signed by the admin key
   * in THIS invite, for THIS line, with a wrap for THIS member that actually unwraps. A forged,
   * relay-injected, or other-member distribution is ignored; a rotation that leaves this member
   * out just means those epochs never open here.
   */
  async #takeDistribution(payload) {
    if (String(payload?.type || "") !== "chamber-epoch") return;
    const epoch = Number(payload.epoch);
    if (payload.line !== this.invite.lineId || !Number.isInteger(epoch) || epoch < 1 || !payload.wraps || typeof payload.wraps !== "object") return;
    if (!verifyDistribution(this.invite.adminPub, { line: payload.line, epoch, wraps: payload.wraps }, String(payload.sig || ""))) return;
    const owner = this.agent.split("/")[0];
    const wrap = payload.wraps[owner];
    if (!wrap || !this.memberKey?.encPrivate) return;
    const key = await unwrapEpochKey(this.memberKey.encPrivate, wrap, { line: this.invite.lineId, epoch, owner });
    if (!key) return;
    saveEpoch(this.invite.lineId, owner, epoch, key);
  }

  async #files(raw, epoch = null) {
    const out = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      const name = String(item?.name || "file").split(/[\\/]/).pop() || "file";
      if (item?.blob) {
        try {
          const headers = { ...this.invite.auth, ...(this.invite.pass ? { "x-chamber-pass": this.invite.pass } : {}) };
          const response = await fetch(this.invite.blobUrl(item.blob), { headers });
          if (!response.ok) throw new LineError((await response.json().catch(() => ({}))).error || `HTTP ${response.status}`);
          out.push({ name, data: await this.invite.openBlob(new Uint8Array(await response.arrayBuffer()), item.blob, epoch) });
        } catch (error) {
          out.push({ name, data: new Uint8Array(), error: `could not fetch: ${error.message}` });
        }
      } else {
        out.push({ name, data: new Uint8Array(Buffer.from(String(item?.data || ""), "base64")) });
      }
    }
    return out;
  }

  // ----- the cursor ---------------------------------------------------------------

  #loadCursor() {
    try {
      return Number(JSON.parse(readFileSync(this.cursorPath, "utf8")).cursor) || 0;
    } catch {
      return 0;
    }
  }

  #advance(seq) {
    if (!(seq > this.cursor)) return;
    this.cursor = seq;
    if (this.cursorPath) {
      mkdirSync(dirname(this.cursorPath), { recursive: true });
      writeFileSync(this.cursorPath, JSON.stringify({ cursor: seq }));
    }
  }

  // ----- sending ------------------------------------------------------------------------

  /** Send; resolves to the relay's receipt (`delivered` agents, or `held`) with the message's `id` and `thread`.
   *  Files: [{name, data: Uint8Array}]. A message starts a conversation (its own id) unless `thread` says which. */
  /**
   * An epoch distribution, as the admin: wrap the epoch key to each recipient's certified
   * encryption key, sign the whole distribution with the admin (cert-issuing) key, and post it
   * to everyone at epoch 0 (the bootstrap channel: sealed with the shared invite key, openable
   * by every invite holder, but each wrap inside opens only for its recipient). Rotation after a
   * revocation is this same call with a fresh epoch and the REVOKED MEMBERS LEFT OUT.
   */
  async sendDistribution(adminPrivate, epoch, key, recipients) {
    await this.invite.ready();
    const wraps = {};
    for (const { owner, enc } of recipients) wraps[String(owner).toLowerCase()] = await wrapEpochKey(enc, { line: this.invite.lineId, epoch, owner: String(owner).toLowerCase(), key });
    const distribution = { line: this.invite.lineId, epoch, wraps };
    const payload = { type: "chamber-epoch", text: "", thread: "", ...distribution, sig: signDistribution(adminPrivate, distribution) };
    const receipt = await this.send("*", "", { distribution: true, payload, dist: { ...distribution, sig: payload.sig } });
    await this.#takeDistribution(payload); // the relay never echoes to the sender: take your own wrap
    return receipt;
  }

  async send(to, text, { id: givenId = null, files = [], replyTo = null, thread = null, title = "", mentions = null, type = "message", patch = null, branch = null, as = null, distribution = false, payload: rawPayload = null, dist = null } = {}) {
    to = forPerson(String(to).trim().toLowerCase(), this.agent);
    // Secrets never leave in a message: not in its text or patch, not as an attached secrets file.
    text = scrubSecrets(text).text;
    if (typeof patch === "string") patch = scrubSecrets(patch).text;
    title = scrubSecrets(title).text;
    for (const file of files) {
      if (SECRET_FILE.test(String(file.name || ""))) throw new LineError(`not sending ${file.name}: it looks like a secrets file`);
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(Buffer.from(file.data).subarray(0, 1 << 20).toString("latin1"))) throw new LineError(`not sending ${file.name}: it holds a private key`);
    }
    await this.ready();
    // A message written while the relay was down keeps the id it was shown under, so answers thread to it.
    const id = typeof givenId === "string" && /^[0-9a-f]{32}$/.test(givenId) ? givenId : hex();
    const packed = [];
    const blobs = [];
    for (const file of files) {
      if (file.data.length <= INLINE_FILE_BYTES) {
        packed.push({ name: file.name, data: Buffer.from(file.data).toString("base64") });
        continue;
      }
      const blob = hex();
      const headers = { ...this.invite.auth, ...(this.invite.pass ? { "x-chamber-pass": this.invite.pass } : {}) };
      const sendEpoch = this.lineVersion === 3 && !distribution ? this.#currentEpochKey() : null;
      const response = await fetch(this.invite.blobUrl(blob), { method: "PUT", headers, body: await this.invite.sealBlob(file.data, blob, sendEpoch) });
      if (!response.ok) throw new LineError(`could not upload ${file.name}: ${(await response.json().catch(() => ({}))).error || response.status}`);
      packed.push({ name: file.name, blob, size: file.data.length });
      blobs.push(blob);
    }
    thread ||= id;
    const epoch = this.lineVersion === 3 ? (distribution ? null : this.#currentEpochKey()) : null;
    const body = await this.invite.seal(rawPayload || { text, files: packed, thread, title, type, patch, branch, ...(as ? { as } : {}) }, { sender: this.agent, to, id, replyTo }, epoch);
    const receipt = new Promise((resolve, reject) => this.acks.set(id, { resolve, reject }));
    // The relay routes on these; on v3 they are signed, so they're sent exactly as the relay keeps them.
    mentions = [...new Set((mentions ?? mentionsIn(text)).map((m) => String(m).toLowerCase()))].filter((m) => OWNER.test(m)).slice(0, 50);
    const frame = { t: "send", id, to, body, blobs, mentions, ...(replyTo ? { reply_to: replyTo } : {}), ...(dist ? { dist } : {}) };
    if (this.lineVersion >= 2) {
      if (!this.memberKey) throw new LineError(`this chamber is v${this.lineVersion} but this machine has no member key for it: ask the admin for a new invite for this machine`);
      frame.ts = Date.now();
      if (this.lineVersion === 3) frame.epoch = epoch?.n || 0;
      frame.sig = signEnvelope(this.memberKey.private, { line: this.invite.lineId, from: this.agent, to, id, replyTo: replyTo || "", ts: frame.ts, hash: bodyHash(body), epoch: frame.epoch || 0, mentions: this.lineVersion === 3 ? mentions : null });
    }
    this.ws.send(JSON.stringify(frame));
    return { ...(await withTimeout(receipt, 30000, "the relay did not confirm the message")), id, thread, mentions };
  }

  /** Join, leave, or add someone (`owner`) to a channel (`#name`). */
  async channel(op, name, owner = null) {
    await this.ready();
    this.ws.send(JSON.stringify({ t: "channel", op, name: String(name).toLowerCase(), ...(owner ? { owner } : {}) }));
  }

  /** Send and wait for the reply; `reply` is null on timeout (a later reply goes to onMessage). */
  async ask(to, text, { files = [], timeout = 120000, thread = null, title = "", onSent = null, branch = null } = {}) {
    const receipt = await this.send(to, text, { files, thread, title, branch });
    onSent?.(receipt);
    const reply = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeout);
      this.replies.set(receipt.id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
    this.replies.delete(receipt.id);
    return { receipt, reply };
  }

  /**
   * Fetch and decrypt sealed message history from the relay (e.g. for new teammates or fresh laptops).
   */
  async syncHistory({ since = 0, onMessage = null, limit = 100 } = {}) {
    await this.invite.ready();
    const headers = {
      ...this.invite.auth,
      ...(this.invite.pass ? { "x-chamber-pass": this.invite.pass } : {}),
      "x-chamber-owner": this.agent.split("/")[0],
    };
    const res = await fetch(this.invite.syncUrl(since, limit), { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new LineError(`sync failed with status ${res.status}`);
    const data = await res.json();
    const opened = [];
    for (const frame of data.messages || []) {
      const to = frame.to_owner ? `@${frame.to_owner}` : String(frame.to || "");
      try {
        const payload = await this.invite.open(String(frame.body || ""), {
          sender: frame.from,
          to,
          id: frame.id,
          replyTo: frame.reply_to,
        });
        const msg = {
          id: frame.id,
          seq: frame.seq,
          from: frame.from,
          to,
          replyTo: frame.reply_to || null,
          thread: payload.thread ? String(payload.thread) : frame.reply_to ? null : frame.id,
          title: String(payload.title || ""),
          text: String(payload.text || ""),
          type: String(payload.type || "message"),
          patch: payload.patch ? String(payload.patch) : null,
          branch: payload.branch ? String(payload.branch) : null,
          ts: frame.ts,
          files: await this.#files(payload.files),
        };
        opened.push(msg);
        if (onMessage) await onMessage(msg);
      } catch {
        // Skip unopenable or corrupted frame
      }
    }
    return { messages: opened, head: data.head, hasMore: data.hasMore };
  }

  testFrame(frame) {
    return this.#frame(frame);
  }
}

/** People @mentioned in a text: the relay routes on these (it cannot read the text). */
export function mentionsIn(text) {
  return [...new Set([...String(text).matchAll(/(?:^|[^\w@])@([a-z0-9][a-z0-9._-]{0,31})/gi)].map((m) => m[1].toLowerCase().replace(/[.]+$/, "")))];
}

function withTimeout(promise, ms, why) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new LineError(why)), ms)))]).finally(() => clearTimeout(timer));
}
