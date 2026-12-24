import { waitingToJoin } from "@/components/RelayBanner";
import { Briefcase, ChevronRight, Folder, Home, Search, BookOpen, Hash, Moon, Plus, Settings, Shield, Sun, UserPlus, Users } from "lucide-react";

import { useState } from "react";

import { Avatar } from "@/components/Avatar";
import { ChamberSwitcher } from "@/components/ChamberSwitcher";
import { PlanNote } from "@/components/PlanNote";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type AgentActivity, type Room, type WorkFolder } from "@/lib/api";
import { inView, people, recentOf, type BoardData, type Card, type View } from "@/lib/board";
import { byTool, cap, isAgent } from "@/lib/look";
import { cn } from "@/lib/utils";

export type Scope = "all" | "solo" | "team";
export interface Found {
  kind: string;
  project: string;
  pid: number;
}

interface Props {
  data: BoardData | null;
  rooms: Room[];
  activity: AgentActivity[];
  folders: WorkFolder[] | null;
  onNewRepo: () => void;
  view: View;
  pendingGatesCount?: number;
  /** Requests waiting on you. */
  needs?: number;
  awayActive?: boolean;
  onView: (view: View) => void;
  onSearch: () => void;
  onNewRoom: () => void;
  onNewAgent: () => void;
  found: Found[];
  onAddFound: (found: Found) => void;
  onIgnoreFound: (found: Found) => void;
  onInvite: () => void;
  onMembers: () => void;
  onGates?: () => void;
  onAway?: () => void;
  onChanged: () => void;
  dark: boolean;
  /** Your data and agents have loaded: until then, no "add your first…" prompts (they'd flash and jump). */
  ready: boolean;
  onTheme: () => void;
  onSettings: () => void;
}

const same = (a: View, b: View) => JSON.stringify(a) === JSON.stringify(b);

/** A chat's name: its title, without the "From claude-code.plank:" agents put in front. */
export function chatTitle(c: Card): string {
  const raw = c.title && c.title !== "undefined" ? c.title : String(c.last?.text || "");
  const clean = raw.replace(/^(?:fyi\s+)?from\s+[\w./-]+(?:\s*\([^)]*\))?\s*[:—-]\s*/i, "").trim();
  return clean || "Untitled chat";
}

/** Your solo chats: talks only you and your own agents are in. */
export function soloChats(cards: Card[], me: string): Card[] {
  return cards.filter((c) => !c.channel && c.with.length === 0 && c.people.some((p) => isAgent(p) && p.startsWith(`${me}/`))).sort((a, b) => b.updated - a.updated);
}

function Row({ active, onClick, children, end, strong }: { active: boolean; onClick: () => void; children: React.ReactNode; end?: React.ReactNode; strong?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group flex h-8 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[13.5px] text-text-subtle transition-colors hover:bg-affordance-hover hover:text-text-standard",
        strong && "font-medium text-text-standard",
        active && "bg-affordance-selected font-medium text-text-standard hover:bg-affordance-selected",
      )}
    >
      {children}
      {end ? <span className="ml-auto flex shrink-0 items-center">{end}</span> : null}
    </button>
  );
}

function Sub({ title, action, onClick, active }: { title: string; action?: React.ReactNode; onClick?: () => void; active?: boolean }) {
  return (
    <div className="mt-1.5 mb-0.5 flex h-6 items-center justify-between pr-1 pl-2.5 text-[12.5px] text-text-metadata">
      {onClick ? (
        <button type="button" onClick={onClick} className={cn("-ml-1 rounded-md px-1 hover:text-text-standard", active && "font-medium text-text-standard")} title={`All ${title.toLowerCase()}`}>
          {title}
        </button>
      ) : (
        title
      )}
      {action}
    </div>
  );
}

function Add({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button aria-label={label} onClick={onClick} className="inline-flex size-6 items-center justify-center rounded-full text-text-metadata hover:bg-affordance-hover hover:text-text-standard">
          <Plus className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button aria-label={label} onClick={onClick} className="inline-flex size-8 items-center justify-center rounded-full text-text-metadata hover:bg-affordance-hover hover:text-text-standard">
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

const KIND_NAME: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity", cursor: "Cursor", gemini: "Gemini CLI" };

const Dot = () => <span className="size-1.5 rounded-full bg-text-standard" />;

const SHOWN = 5;

/**
 * My work, opening to the repos you use your agents in. Under each: the conversations open there now,
 * and, in the repo you're looking at, the recent ones too.
 */
function MyWork({ folders, me, view, running, onView, onNewRepo }: { folders: WorkFolder[] | null; me: string; view: View; running: Set<string>; onView: (view: View) => void; onNewRepo: () => void }) {
  const [open, setOpen] = useState(() => localStorage.getItem("chamber:work-open") !== "0");
  const [all, setAll] = useState("");
  const set = (v: boolean) => (localStorage.setItem("chamber:work-open", v ? "1" : "0"), setOpen(v));
  const root = view.kind === "repo" && !view.path;
  const works = (f: WorkFolder) => f.conversations.some((c) => c.busy) || f.agents.some((a) => running.has(a));
  const list = folders ?? [];
  return (
    <>
      <div className="group/w relative">
        <Row active={root} onClick={() => (root ? set(!open) : (set(true), onView({ kind: "repo", path: "" })))} strong={!open && list.some((f) => f.unread)} end={!open && list.some(works) ? <Working /> : !open && list.some((f) => f.unread) ? <Dot /> : null}>
          <Briefcase className="size-4" /> My work
        </Row>
        <div className="absolute top-1 right-1 flex items-center">
          <span className="opacity-0 group-hover/w:opacity-100 focus-within:opacity-100">
            <Add label="Add a folder" onClick={onNewRepo} />
          </span>
          <button type="button" aria-expanded={open} aria-label={open ? "Hide your repos" : "Show your repos"} onClick={() => set(!open)} className={cn("inline-flex size-6 items-center justify-center rounded-full text-text-metadata hover:bg-affordance-hover hover:text-text-standard", !open && list.some((f) => f.unread || works(f)) && "opacity-0 group-hover/w:opacity-100 focus-visible:opacity-100")}>
            <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          </button>
        </div>
      </div>
      {open
        ? list.map((f) => {
            const here = view.kind === "repo" && Boolean(view.path) && f.paths.includes(view.path);
            const only = here && view.kind === "repo" ? view.only : undefined;
            const wide = here && all === f.path;
            const shown = here ? wide ? [...f.conversations] : recentOf(f.conversations, SHOWN) : f.conversations.filter((c) => c.open);
            // The one you're reading stays listed, however old.
            const reading = f.conversations.find((c) => `${c.tool}:${c.id}` === only);
            if (reading && !shown.includes(reading)) shown.push(reading);
            return (
              <div key={f.path} className="pl-3">
                <Row active={here && !only} onClick={() => onView({ kind: "repo", path: f.path })} strong={f.unread} end={works(f) ? <Working /> : f.unread ? <Dot /> : null}>
                  <Folder className="size-4 shrink-0 opacity-70" /> <span className="truncate">{f.name}</span>
                </Row>
                {shown.map((c) => (
                  <div key={c.id} className="pl-4">
                    <Row active={only === `${c.tool}:${c.id}`} onClick={() => onView({ kind: "repo", path: f.path, only: `${c.tool}:${c.id}` })}>
                      <Avatar name={`${me}/${c.tool}`} size={18} presence={c.busy ? "running" : c.open ? "idle" : undefined} />
                      <span className="truncate text-caption" title={c.title}>{c.title}</span>
                    </Row>
                  </div>
                ))}
                {here && !wide && f.conversations.length > SHOWN ? (
                  <button type="button" onClick={() => setAll(f.path)} className="ml-4 px-2.5 py-1 text-left text-caption text-text-metadata hover:text-text-standard">
                    Show all {f.conversations.length}
                  </button>
                ) : null}
              </div>
            );
          })
        : null}
    </>
  );
}

const Working = () => <span className="size-1.5 animate-pulse rounded-full bg-status-working" title="Working" />;

/** The sidebar: Home, My work, Channels, Agents, Direct messages, Memory. */
export function Sidebar({ onSearch, data, rooms, activity, folders, onNewRepo, view, pendingGatesCount = 0, needs = 0, awayActive = false, onView, onNewAgent, found, onAddFound, onIgnoreFound, onInvite, onMembers, onGates, onAway, onChanged, dark, ready, onTheme, onSettings, onNewRoom }: Props) {
  const me = data?.me ?? "";
  const solo = data?.solo ?? false;
  const running = new Set(activity.filter((a) => a.state === "running").map((a) => a.agent));
  const joined = rooms.filter((r) => r.joined);
  const unread = (v: View) => (data ? inView(data.cards, v, data.projects).filter((c) => c.unread).length : 0);
  const agents = activity;
  const tools = byTool(activity);

  return (
    <aside className="flex h-full w-[260px] shrink-0 flex-col pt-2 pr-2 pb-2.5">
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <ChamberSwitcher data={data} onChanged={onChanged} />
        <span
          className={cn("mr-1 size-2 shrink-0 rounded-full", solo ? "bg-[var(--accent-strong)]" : data?.connected ? "bg-status-online" : "bg-[var(--border-prominent)]")}
          title={solo ? "Just you: no team yet" : data?.connected ? "Connected" : data?.problem || "Connecting…"}
        />
      </div>

      <button onClick={onSearch} className="mx-1 mb-2 flex h-8 items-center gap-2 rounded-full bg-surface-inset px-3 text-label text-text-metadata hover:bg-affordance-hover">
        <Search className="size-4" /> Search
        <kbd className="ml-auto font-sans text-caption">⌘K</kbd>
      </button>
      <nav className="scroll-thin mt-1 flex-1 overflow-y-auto px-1">
        <Row
          active={view.kind === "activity" || view.kind === "home" || view.kind === "request"}
          onClick={() => onView({ kind: "activity" })}
          end={pendingGatesCount + needs ? <span title="Waiting on you" className="rounded-full bg-affordance-prominent px-1.5 text-[11px] font-medium text-on-prominent">{pendingGatesCount + needs}</span> : null}
        >
          <Home className="size-4" /> Home
        </Row>

        <MyWork folders={folders} me={me} view={view} running={running} onView={onView} onNewRepo={onNewRepo} />

        {/* Channels: with your teammates, like Slack. Any of anyone's agents can be asked there. */}
        {solo ? null : (
          <>
            <Sub title="Channels" action={<Add label="New channel" onClick={onNewRoom} />} />
            {joined.map((r) => {
              const v: View = { kind: "room", name: r.name };
              return (
                <Row key={r.name} active={same(view, v)} onClick={() => onView(v)} strong={r.unread} end={r.unread ? <Dot /> : null}>
                  <Hash className="size-4 opacity-70" /> <span className="truncate">{r.name.slice(1)}</span>
                </Row>
              );
            })}
            {ready && data?.connected && !joined.length ? (
              <button onClick={onNewRoom} className="px-2.5 py-1 text-left text-caption text-text-metadata hover:text-text-standard">
                Make a channel with your team →
              </button>
            ) : null}
          </>
        )}

        <Sub title="Agents" onClick={() => onView({ kind: "agents" })} active={view.kind === "agents"} action={<Add label="Add an agent" onClick={onNewAgent} />} />
        {(agents.length ? found.slice(0, 1) : []).map((f) => (
          <div key={`${f.kind}|${f.project}`} className="mx-1 mb-2 rounded-2xl border bg-surface-raised p-3 shadow-xs">
            <div className="flex items-center gap-2">
              <Avatar name={`${me}/${f.kind}`} size={22} presence="running" />
              <p className="min-w-0 flex-1 truncate text-caption">
                <span className="font-medium text-text-standard">{KIND_NAME[f.kind] ?? f.kind}</span> is running in {f.project.split("/").pop()}
              </p>
            </div>
            <div className="mt-2 flex gap-1.5">
              <button onClick={() => onAddFound(f)} className="h-7 flex-1 rounded-full border text-caption font-medium hover:bg-affordance-hover">
                Add it here
              </button>
              <button onClick={() => onIgnoreFound(f)} className="h-7 rounded-full px-3 text-caption text-text-metadata hover:bg-affordance-hover">
                Not now
              </button>
            </div>
          </div>
        ))}
        {tools.map((t) => {
          const busy = t.repos.find((r) => r.state === "running");
          return (
            <Row key={t.tool} active={same(view, { kind: "tool", tool: t.tool })} onClick={() => onView({ kind: "tool", tool: t.tool })} end={busy ? <span className="shimmer max-w-24 truncate text-caption">in {(busy.project ?? "").split("/").pop()}</span> : null}>
              <Avatar name={t.lead.agent} size={20} presence={busy ? "running" : t.lead.state} />
              <span className="truncate">{t.name}</span>
              {!solo && t.lead.team ? <Users className="size-3 shrink-0 text-text-metadata" aria-label="On your team" /> : null}
            </Row>
          );
        })}
        {ready && !agents.length && view.kind !== "activity" && view.kind !== "home" ? (
          <button onClick={onNewAgent} className="mx-1 mt-1 rounded-xl border border-dashed border-border-strong px-3 py-2.5 text-left text-caption text-text-subtle hover:bg-affordance-hover">
            Add your first agent: Claude Code, Codex, Antigravity…
          </button>
        ) : null}

        {solo ? !agents.length ? null : (
          <div className="mx-1 mt-5 rounded-2xl border-2 border-dashed border-border-strong p-3.5">
            <p className="text-label font-medium">Bring in your team</p>
            <p className="mt-1 text-caption text-text-subtle">Share a repo and your teammates' agents can ask yours, and yours theirs.</p>
            <button onClick={() => void api.addChamber().then(onChanged)} className="mt-3 h-8 rounded-full border px-3.5 text-caption font-medium hover:bg-affordance-hover">
              Create or join a team
            </button>
          </div>
        ) : (
          <>
            <Sub title="Direct messages" />
            {people(data).map(({ owner, online }) => {
              const v: View = { kind: "person", owner };
              const n = unread(v);
              return (
                <Row key={owner} active={same(view, v)} onClick={() => onView(v)} strong={n > 0} end={n ? <Dot /> : null}>
                  <Avatar name={owner} size={20} online={online} /> <span className="truncate">{cap(owner)}</span>
                </Row>
              );
            })}
            {ready && !people(data).length && !(data?.admin && data.connected) ? (
              <p className="px-2.5 py-1 text-caption text-text-metadata">{waitingToJoin(data) ? "Waiting for your admin to let you in" : "Your teammates show up here"}</p>
            ) : null}
            {ready && data?.admin && data.connected && !people(data).length ? (
              <button onClick={onInvite} className="px-2.5 py-1 text-left text-caption text-text-metadata hover:text-text-standard">
                Invite a teammate →
              </button>
            ) : null}
            <div className="mt-3">
              <Row active={view.kind === "memory"} onClick={() => onView({ kind: "memory" })}>
                <BookOpen className="size-4 opacity-70" /> <span className="truncate">Memory</span>
              </Row>
            </div>
          </>
        )}
      </nav>

      {pendingGatesCount ? (
        <button onClick={onGates} className="mx-1 mb-2 flex items-center gap-2 rounded-2xl bg-[var(--accent-fill)] px-3 py-2 text-left text-label text-[var(--accent-ink)]">
          <Shield className="size-4" /> {pendingGatesCount} waiting for your approval
        </button>
      ) : null}
      <PlanNote />
      <div className="mt-1 flex items-center gap-1 px-1" style={data ? undefined : { visibility: "hidden" }}>
        <button onClick={onSettings} aria-label="You and settings" className="mr-1 rounded-full">
          <Avatar name={me || "?"} size={28} />
        </button>
        {data?.admin && !solo ? (
          <IconButton label="Invite a teammate" onClick={onInvite}>
            <UserPlus className="size-4" />
          </IconButton>
        ) : null}
        {!solo ? (
          <IconButton label="Members" onClick={onMembers}>
            <Users className="size-4" />
          </IconButton>
        ) : null}
        <IconButton label={dark ? "Light mode" : "Dark mode"} onClick={onTheme}>
          {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </IconButton>
        <IconButton label="Settings" onClick={onSettings}>
          <Settings className="size-4" />
        </IconButton>
        <button onClick={onAway} title="Away: your agents answer teammates while you're gone" className={cn("ml-auto rounded-full px-3 py-1 text-caption font-medium", awayActive ? "bg-[var(--accent-fill)] text-[var(--accent-ink)]" : "text-text-metadata hover:bg-affordance-hover")}>
          {awayActive ? "Away" : "Here"}
        </button>
      </div>
    </aside>
  );
}
