// The board's API, served by `chamber board` on this machine.

import type { BoardData, ChamberSummary, Talk } from "./board.ts";
import type { RequestStep, TeamRequest } from "./requests.ts";

/** A team's place on Chamber Cloud: its trial or plan, and (for the admin) the signed billing link. */
export interface CloudPlan {
  registered: boolean;
  trial: boolean;
  trialEnds: number;
  status: "trial" | "active" | "cancelled" | "enterprise";
  seats: number;
  members: number;
  access: boolean;
  reason: string;
  admin: boolean;
  billing: string | null;
}

export interface AgentTool {
  id: "claude" | "codex";
  label: string;
  installed: boolean;
  version: string | null;
  signedIn: boolean;
  job: { action: "install" | "login"; running: boolean; ok: boolean | null; output: string; link: string | null } | null;
}

export interface WakeRule {
  who: "nobody" | "team" | string[];
  can: "answer" | "work";
  idleReplies?: boolean;
}

export interface WakeEntry {
  id: string;
  at: number;
  agent: string;
  from: string;
  message: string | null;
  result: "woke" | "refused";
  reason?: string;
  can?: "answer" | "work";
  idleReply?: boolean;
  ended?: number;
  code?: number | null;
}

export interface Dream {
  ts: number;
  ms: number;
  ok: boolean;
  message: string;
  reason: string;
  inbox: number;
  steps: number;
  cost: number;
  model: string;
  changes: string[];
}

let cachedSessionToken = "";

async function getSessionToken(): Promise<string> {
  if (cachedSessionToken) return cachedSessionToken;
  try {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="chamber-token"]')?.content;
    if (meta) {
      cachedSessionToken = meta;
      return cachedSessionToken;
    }
  } catch {}
  try {
    const res = await fetch("/api/board/session");
    if (res.ok) {
      const data = await res.json();
      if (data?.token) {
        cachedSessionToken = data.token;
        return cachedSessionToken;
      }
    }
  } catch {}
  return "";
}

/** Chamber restarted (an update, a reboot) while this page was open: it has a new token. */
async function newToken(): Promise<boolean> {
  const old = cachedSessionToken;
  const data = await fetch("/api/board/session").then((r) => (r.ok ? r.json() : null), () => null);
  if (!data?.token || data.token === old) return false;
  cachedSessionToken = data.token;
  return true;
}

async function request<T>(path: string, init: RequestInit = {}, again = false): Promise<T> {
  const token = await getSessionToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { "x-chamber-token": token } : {}),
    ...((init.headers as Record<string, string>) ?? {}),
  };
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      detail = (await response.json()).detail ?? detail;
    } catch {
      /* not JSON */
    }
    if (!again && response.status === 403 && /session token/.test(String(detail)) && (await newToken())) return request<T>(path, init, true);
    throw new Error(String(detail));
  }
  return response.json() as Promise<T>;
}

const post = <T>(path: string, body: unknown = {}) => request<T>(path, { method: "POST", body: JSON.stringify(body) });

/** One entry in the decision ledger (lib/decisions.mjs). */
export interface Decision {
  id: string;
  title: string;
  status: "proposed" | "approved" | "rejected" | "superseded";
  rationale?: string;
  affects?: string;
  source?: string;
  "proposed-by"?: string;
  added?: string;
  conflicts?: string;
  supersedes?: string;
  "superseded-by"?: string;
  reviews?: string[];
  "decided-by"?: string;
  "decided-on"?: string;
  reason?: string;
}

/** A contract in the registry (lib/contracts.mjs), with each consumer's standing on the current version. */
export interface Contract {
  name: string;
  title: string;
  version: number;
  summary: string;
  producer: string;
  updated: string;
  decision: string;
  consumers: { agent: string; state: "outstanding" | "seen" | "adapted" | "object"; note: string; date: string; lastVersion: number }[];
  objections: { agent: string; version: number; note: string; date: string }[];
}

export interface AttachedFile {
  name: string;
  data: string; // base64
  size: number;
}

/** One line of Activity (board.feed). */
export interface FeedItem {
  id: string;
  kind: "running" | "done" | "failed" | "refused" | "message" | "draft";
  draft?: string; // for kind "draft": the held answer's id
  at: number;
  agent: string | null;
  from: string;
  thread: string | null;
  channel: string | null;
  text: string;
  answer?: string; // what the run came back with
  resumed?: boolean; // it went on with its own task once this answer came
  title?: string;
  reason: string;
  local?: boolean;
}

/** A chamber: a room of people and agents (lib/rooms.mjs). */
export interface GithubRepo {
  repo: string; // github.com/org/repo
  name: string; // Org/Repo as GitHub writes it
  description: string;
  private: boolean;
}

export interface Room {
  name: string;
  repo: string;
  path: string;
  purpose: string;
  agents: string[];
  people: string[];
  joined: boolean;
  count: number;
  unread: boolean;
  last: { by: string; text: string; ts: number } | null;
  by: string;
  created: number;
}

export interface RoomMessage {
  /** In a talk view: this message answers another (reply_to is cleared there, so it isn't quoted). */
  answers?: boolean;
  id: string;
  from: string;
  by: string; // who said it: the agent an app posted for, else the sender
  to: string;
  text: string;
  title?: string;
  type?: string;
  thread?: string;
  reply_to?: string | null;
  channel?: string;
  ts: number;
  dir: "in" | "out";
  files: { name: string; size?: number; path?: string; error?: string }[];
  reactions?: Record<string, string[]>;
  toAll?: string[]; // said once to several agents
  steps?: number; // what the agent did before saying this, in its own app
  conversation?: { tool: string; id: string; title: string }; // said in an agent's own app, not through Chamber
  unsent?: boolean; // written while the relay was down: teammates get it once it's back
}

/** A conversation you had with an agent in its own app (lib/conversations.mjs). */
export interface WorkConversation {
  tool: string;
  id: string;
  title: string;
  updated: number;
  open: boolean; // its session is open now
  busy: boolean; // and working
}

/** A repo in My work: every checkout of it, the agents in it, and your conversations there. */
export interface WorkFolder {
  path: string;
  paths: string[];
  name: string;
  agents: string[];
  last: number;
  unread: boolean;
  conversations: WorkConversation[];
}

export interface WorkTimeline {
  same?: boolean; // nothing changed since `version`
  messages: RoomMessage[];
  doing: { id: string; agent: string; step: string; title: string; since: number }[];
  more: boolean;
  version: string;
}

/** One of your agents on this machine and what it's doing (lib/local.mjs activity). */
export interface AgentActivity {
  agent: string;
  name: string;
  kind: string;
  label: string; // the name you gave it, or ""
  team: boolean; // registered with your team: teammates can reach it
  missing?: boolean; // its folder was deleted or moved
  ask: boolean; // "Ask me first": answers to teammates wait for your OK
  project: string | null;
  open: boolean;
  state: "running" | "working" | "idle" | "closed";
  canRun: boolean;
  lastActive: number;
  run: { id: string; message: string; from: string; channel: string | null; started: number; step: string } | null;
}

/** A message with no answer yet, and where it stands (lib/local.mjs pending). */
export interface Pending {
  id: string;
  thread: string;
  agent: string;
  from: string;
  channel: string | null;
  project: string | null;
  since: number;
  phase: "sent" | "connecting" | "waiting" | "late" | "thinking";
  step: string;
}

export const api = {
  rooms: () => request<{ rooms: Room[] }>("/api/board/rooms"),
  room: (name: string, seen = false) => request<{ messages: RoomMessage[] }>(`/api/board/rooms/${encodeURIComponent(name.replace(/^#/, ""))}${seen ? "?seen=1" : ""}`),
  postRoom: (name: string, text: string, files: AttachedFile[] = [], thread?: string) =>
    post<{ id: string; thread: string; offline: string; handed: { agent: string; how: string; note?: string }[] }>(`/api/board/rooms/${encodeURIComponent(name.replace(/^#/, ""))}`, { text, files, thread }),
  cloneRepo: (repo: string, parent: string) => post<{ path: string }>("/api/board/github/clone", { repo, parent }),
  githubRepos: () => request<{ repos: GithubRepo[]; problem: string }>("/api/board/github/repos"),
  createRoom: (room: { name: string; repo?: string; path?: string; agents?: string[]; purpose?: string }) => post<{ room: Room }>("/api/board/rooms", room),
  roomAgent: (name: string, agent: string, op: "add" | "remove" = "add") => post<{ room: Room }>("/api/board/rooms/agents", { name, agent, op }),
  toolLog: (tool: string) => request<{ messages: (RoomMessage & { repo: string | null })[] }>(`/api/board/tool?tool=${encodeURIComponent(tool)}`),
  work: () => request<{ folders: WorkFolder[] }>("/api/board/work"),
  workTimeline: (path: string, opts: { only?: string; pages?: number; version?: string; seen?: boolean; fresh?: boolean } = {}) =>
    request<WorkTimeline>(`/api/board/work/timeline?${new URLSearchParams({ path, only: opts.only ?? "", pages: String(opts.pages ?? 1), version: opts.version ?? "", ...(opts.seen ? { seen: "1" } : {}), ...(opts.fresh ? { fresh: "1" } : {}) })}`),
  sayRepo: (path: string, text: string, files: AttachedFile[] = [], to: string[] = []) => post<{ handed: { agent: string; how: string; note?: string }[]; others: string[] }>("/api/board/repo", { path, text, files, to }),
  direct: (other: string, seen = false) => request<{ messages: RoomMessage[] }>(`/api/board/direct?with=${encodeURIComponent(other)}${seen ? "&seen=1" : ""}`),
  sayDirect: (to: string, text: string, files: AttachedFile[] = [], fresh = false) => post<{ id: string; thread: string; how?: string; note?: string; held?: boolean }>("/api/board/direct", { to, text, files, fresh }),
  agentKinds: () => request<{ kinds: { kind: string; label: string; installed: boolean }[] }>("/api/board/agents/kinds"),
  newAgent: (kind: string, path: string, opts: { room?: string; label?: string; team?: boolean } = {}) => post<{ agent: string; installed: boolean }>("/api/board/agents/new", { kind, path, ...opts }),
  setTool: (tool: string, meta: { team?: boolean; ask?: boolean }) => post<{ tool: { team?: boolean; ask?: boolean } }>("/api/board/tools", { tool, ...meta }),
  removeAgent: (agent: string) => post<{ ok: boolean }>("/api/board/agents/remove", { agent }),
  foundAgents: () => request<{ found: { kind: string; project: string; pid: number }[] }>("/api/board/agents/found"),
  ignoreFound: (kind: string, project: string) => post<{ ok: boolean }>("/api/board/agents/found/ignore", { kind, project }),
  agentMeta: (agent: string, meta: { label?: string; team?: boolean; ask?: boolean }) => post<{ meta: { label?: string; team?: boolean } }>("/api/board/agents/meta", { agent, ...meta }),
  soloOnboarding: (as?: string, project?: string) => post<{ ok: boolean; owner: string; solo: boolean }>("/api/board/onboarding/solo", { as, project }),
  requests: () => request<{ requests: TeamRequest[] }>("/api/board/requests"),
  askRequest: (r: { title: string; details?: string; to?: string; agent?: string; channel?: string; source?: string }) => post<{ request: TeamRequest; note: string }>("/api/board/requests", { step: "ask", ...r }),
  stepRequest: (id: string, step: RequestStep, r: { text?: string; link?: string; agent?: string; to?: string } = {}) => post<{ request: TeamRequest; note: string }>("/api/board/requests", { id, step, ...r }),
  feed: () => request<{ items: FeedItem[]; week: string; friday: boolean }>("/api/board/feed"),
  settleDraft: (id: string, op: "send" | "discard", text?: string) => post<{ ok: boolean; sent: boolean }>(`/api/board/drafts/${id}`, { op, text }),
  activity: () => request<{ mine: AgentActivity[]; pending?: Pending[]; online: string[] }>("/api/board/activity"),
  board: () => request<BoardData>("/api/board"),
  session: () => request<{ token: string; me: string }>("/api/board/session"),
  talk: (id: string) => request<Talk>(`/api/board/talks/${encodeURIComponent(id)}?seen=1`), // opening a talk marks it read
  say: (id: string, to: string, text: string, files: AttachedFile[] = []) =>
    post<{ id: string; thread: string; held?: boolean; wake?: { woke: boolean; reason?: string } }>(`/api/board/talks/${encodeURIComponent(id)}`, { to, text, files }),
  startTalk: (to: string, text: string, title: string, files: AttachedFile[] = []) =>
    post<{ id: string; thread: string; held?: boolean; wake?: { woke: boolean; reason?: string } }>("/api/board/talks", { to, text, title, files }),
  deleteTalk: (id: string) => request<{ ok: boolean }>(`/api/board/talks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  markDone: (id: string, done = true) => post<{ ok: boolean; done: boolean }>(`/api/board/talks/${encodeURIComponent(id)}/done`, { done }),
  channel: (op: "join" | "leave" | "add", name: string, owner?: string) => post<{ ok: boolean; channel: string }>("/api/board/channels", { op, name, owner }),
  addWorkspace: (path: string) => post<{ output: string }>("/api/board/workspaces", { path }),
  pickFolder: () => post<{ path?: string; cancelled?: boolean }>("/api/board/workspaces/pick"),
  removeWorkspace: (path: string) => post<{ output: string }>("/api/board/workspaces/remove", { path }),
  logout: () => post<{ ok: boolean }>("/api/board/logout", {}),
  chambers: () => request<{ chambers: ChamberSummary[] }>("/api/board/chambers"),
  switchChamber: (id: string) => post<{ ok: boolean }>("/api/board/chambers/switch", { id }),
  addChamber: () => post<{ ok: boolean }>("/api/board/chambers/add"),
  cancelAddChamber: () => post<{ ok: boolean }>("/api/board/chambers/cancel-add"),
  renameChamber: (name: string) => post<{ ok: boolean }>("/api/board/chambers/rename", { name }),
  invite: (message = false) => request<{ command: string; code?: string; message?: string; expires?: number | null }>(`/api/board/invite${message ? "?message=1" : ""}`),
  memory: () => request<{ files: { path: string; version: number; author: string; ts: number }[] }>("/api/board/memory"),
  memoryFile: (path: string, version = 0) => request<{ path: string; version: number; text: string | null }>(`/api/board/memory/file?path=${encodeURIComponent(path)}${version ? `&version=${version}` : ""}`),
  saveMemoryFile: (path: string, text: string, message?: string, base?: number) =>
    post<{ ok: boolean; seq?: number; current?: unknown }>("/api/board/memory/file", { path, text, message, base }),
  memoryHistory: () => request<{ commits: { seq: number; author: string; message: string; ts: number; changes: { path: string; from: number; to: number; deleted: boolean }[] }[] }>("/api/board/memory/history"),
  memorySearch: (q: string) => request<{ hits: { path: string; line: number; text: string }[] }>(`/api/board/memory/search?q=${encodeURIComponent(q)}`),
  decisions: () => request<{ entries: Decision[] }>("/api/board/decisions"),
  decide: (id: string, outcome: "approve" | "reject", reason = "") => post<{ entry: Decision }>("/api/board/decisions/decide", { id, outcome, reason }),
  contracts: () => request<{ contracts: Contract[] }>("/api/board/contracts"),
  dreams: () => request<{ dreams: Dream[]; running: { started: number; log: { kind: string; text: string; ts: number }[] } | null }>("/api/board/memory/dreams"),
  dream: () => post<{ started: boolean }>("/api/board/memory/dream"),
  service: () => request<{ supported: boolean; on: boolean; url: string }>("/api/board/service"),
  setService: (on: boolean) => post<{ supported: boolean; on: boolean; url: string }>("/api/board/service", { on }),
  settings: () => request<{ hasKey: boolean; dreamModel: string; lastDream: number; remindMe: boolean; shareAnswers: boolean }>("/api/board/settings"),
  saveSettings: (changes: { openrouterKey?: string; dreamModel?: string; remindMe?: boolean; shareAnswers?: boolean }) => post<{ hasKey: boolean; dreamModel: string; lastDream: number; remindMe: boolean; shareAnswers: boolean }>("/api/board/settings", changes),
  members: () => request<{ personal: boolean; members: { owner: string; online: boolean; since: number }[]; removed?: { owner: string; at: number }[] }>("/api/board/members"),
  revoke: (owner: string, op: "revoke" | "restore" = "revoke") => post<{ ok: boolean }>("/api/board/revoke", { owner, op }),
  setName: (name: string) => post<{ name: string }>("/api/board/name", { name }),
  search: (q: string, channel = "", type = "") =>
    request<{ hits: SearchHit[] }>(`/api/board/search?q=${encodeURIComponent(q)}${channel ? `&channel=${encodeURIComponent(channel)}` : ""}${type ? `&type=${encodeURIComponent(type)}` : ""}`),
  gates: () => request<{ gates: Gate[] }>("/api/board/gates"),
  resolveGate: (gateId: string, decision: "approve" | "reject", token?: string) =>
    post<{ gate: Gate }>("/api/board/gates", { gateId, decision, token }),
  awayStatus: () => request<{ running: boolean; status: string }>("/api/board/away"),
  setAway: (enabled: boolean, status?: string) => post<{ running: boolean; status: string }>("/api/board/away", { enabled, status }),
  reviewPatch: (patch: string, workspacePath?: string) =>
    post<{ appliesCleanly: boolean; stat: string; error?: string | null }>("/api/board/review_patch", { patch, workspacePath }),
  applyPatch: (patch: string, workspacePath?: string) =>
    post<{ success: boolean; output: string }>("/api/board/apply_patch", { patch, workspacePath }),
  coordinationTasks: (status?: string, op?: string) =>
    request<{ tasks: CoordinationTask[] }>(`/api/board/coordination${status || op ? `?${status ? `status=${encodeURIComponent(status)}&` : ""}${op ? `op=${encodeURIComponent(op)}` : ""}` : ""}`),
  claimCoordination: (id: string, agent?: string) =>
    post<{ task: CoordinationTask }>("/api/board/coordination", { action: "claim", id, agent }),
  resolveCoordination: (id: string, resolution: string, evidence?: any, contract?: string) =>
    post<{ task: CoordinationTask }>("/api/board/coordination", { action: "resolve", id, resolution, evidence, contract }),
  rejectCoordination: (id: string, reason?: string) =>
    post<{ task: CoordinationTask }>("/api/board/coordination", { action: "reject", id, reason }),
  quota: () => request<QuotaInfo>("/api/board/quota"),
  joinOnboarding: (invite: string, as?: string, project?: string, name?: string) =>
    post<{ ok: boolean; owner: string; relay: string }>("/api/board/onboarding/join", { invite, as, project, name }),
  newOnboarding: (relay: string, as?: string, project?: string, name?: string) =>
    post<{ ok: boolean; owner: string; relay: string; admin?: boolean }>("/api/board/onboarding/new", { relay, as, project, name }),
  cloudflareAuth: () =>
    request<{ authenticated: boolean; account: string | null }>("/api/board/onboarding/cloudflare-auth"),
  plan: () => request<{ plan: CloudPlan | null }>("/api/board/plan"),
  openExternal: (url: string) => post<{ ok: boolean }>("/api/board/open", { url }),
  agentTools: () => request<{ tools: AgentTool[] }>("/api/board/agent-tools"),
  startAgentTool: (tool: string, action: "install" | "login") => post<{ tools: AgentTool[] }>("/api/board/agent-tools", { tool, action }),
  wakeRules: () => request<{ agents: Record<string, WakeRule>; log: WakeEntry[] }>("/api/board/wake"),
  setWakeRule: (agent: string, rule: WakeRule) => post<{ agents: Record<string, WakeRule>; log: WakeEntry[] }>("/api/board/wake", { agent, ...rule }),
  wakeRun: (id: string) => request<{ events: any[] }>(`/api/board/wake/${id}`),
  cloudflareProgress: () => request<{ running: boolean; progress: string }>("/api/board/onboarding/cloudflare-progress"),
  cloudflareCancel: () => post<{ ok: boolean }>("/api/board/onboarding/cloudflare-cancel"),
  cloudflareSetup: (as?: string, project?: string, storage = true, name?: string) =>
    post<{ ok: boolean; relay: string; owner: string; inviteCommand: string; files: boolean }>("/api/board/onboarding/cloudflare-setup", { as, project, storage, name }),
  cloudflareLogin: () => post<{ authenticated: boolean; account: string | null }>("/api/board/onboarding/cloudflare-login"),
  r2Status: () => request<R2Status>("/api/board/onboarding/r2-status"),
  storage: () => request<StorageInfo>("/api/board/storage"),
  enableStorage: () => post<{ ok: boolean; files: boolean }>("/api/board/storage/enable"),
  saveFact: (fact: { text: string; id?: string; by?: string }) => post<{ ok: boolean; text: string; already?: boolean }>("/api/board/facts", fact),
  progress: () => request<{ progress: { thread: string; by: string; text: string; ts: number; channel: string | null }[] }>("/api/board/progress"),
  updateRelay: () => post<{ ok: boolean; relay: number | null }>("/api/board/relay/update"),
  detectHarnesses: () =>
    request<{ harnesses: Record<string, boolean>; project: string }>("/api/board/detect"),
  toggleReaction: (messageId: string, emoji: string) =>
    post<{ messageId: string; reactions: Record<string, string[]> }>("/api/board/reactions", { messageId, emoji }),
  getUserStatus: () =>
    request<{ emoji?: string; text?: string }>("/api/board/user_status"),
  setUserStatus: (emoji: string, text: string) =>
    post<{ emoji: string; text: string }>("/api/board/user_status", { emoji, text }),
};

/** The signed-in Cloudflare account's R2: off until its owner turns it on in the dashboard. */
export interface R2Status {
  authenticated: boolean;
  enabled: boolean;
  bucket: boolean;
  dashboard: string;
  reason?: string;
}

/** Whether the chamber's relay holds files up to 25 MB (null: an older relay that doesn't say). */
export interface StorageInfo {
  files: boolean | null;
  cloudflare: boolean;
  admin: boolean;
  progress: string;
  relay?: number | null; // the team's live relay version
  expected?: number | null; // the version this app ships
}

export interface CoordinationTask {
  id: string;
  op: "ask" | "delegate" | "review" | "propose" | "resolve" | "handoff";
  status: "requested" | "claimed" | "in_progress" | "resolved" | "rejected" | "timed_out";
  from: string;
  to: string;
  title: string;
  description: string;
  branch?: string | null;
  contract?: string | null;
  files: string[];
  evidence?: any;
  resolution?: string | null;
  rejectionReason?: string | null;
  claimedBy?: string | null;
  deadlineMs: number;
  createdAt: number;
  updatedAt: number;
}

export interface QuotaInfo {
  day: string;
  dailyRequests: number;
  dailyRequestsLimit: number;
  requestsPercentage: number;
  r2StorageBytes: number;
  r2StorageLimitBytes: number;
  warning: boolean;
  status: "healthy" | "warning" | "unknown";
}

export interface SearchHit {
  id: string;
  talkId: string;
  messageId: string;
  sender: string;
  channel: string;
  type: string;
  title: string;
  text: string;
  createdAt: string;
  score: number;
  citation: string;
}

export interface GateActionDetails {
  command?: string;
  diff?: string;
  files?: string[];
  environment?: string;
  cwd?: string;
  approvers?: string[];
  policy?: string;
}

export interface Gate {
  id: string;
  token?: string;
  lineId?: string;
  mobileUrl?: string;
  description: string;
  action: string | GateActionDetails;
  requestedBy: string;
  status: "pending" | "approved" | "rejected" | "expired";
  createdAt: number;
  expiresAt: number;
  resolvedAt?: number;
  resolvedBy?: string;
}
