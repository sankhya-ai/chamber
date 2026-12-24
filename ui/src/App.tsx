import { LayoutGrid, List, Plus, Users } from "lucide-react";
import { onChange } from "./lib/live";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AgentInspectorDialog } from "@/components/AgentInspectorDialog";
import { AwayDialog } from "@/components/AwayDialog";
import { CommandMenu } from "@/components/CommandMenu";
import { Composer } from "@/components/Composer";
import { Conversation } from "@/components/Conversation";
import { ChannelMembersDialog, InviteDialog, MembersDialog } from "@/components/Dialogs";
import { GatesDialog } from "@/components/GatesDialog";
import { MemoryView } from "@/components/MemoryView";
import { OnboardingView } from "@/components/OnboardingView";
import { SettingsDialog } from "@/components/SettingsDialog";
import { ChamberView } from "@/components/ChamberView";
import { CreateChamberDialog } from "@/components/CreateChamberDialog";
import { DirectView } from "@/components/DirectView";
import { ActivityView } from "@/components/ActivityView";
import { AskDialog, RequestsProvider, RequestView, type Seed } from "@/components/Requests";
import { RelayBanner } from "@/components/RelayBanner";
import { AgentsView } from "@/components/AgentsView";
import { ChatView } from "@/components/ChatView";
import { type Found } from "@/components/Sidebar";
import { WorkHome, WorkView } from "@/components/WorkView";
import { ToolView } from "@/components/ToolView";
import { setLabels } from "@/lib/look";
import { NewAgentDialog } from "@/components/NewAgentDialog";
import { Sidebar } from "@/components/Sidebar";
import { TalkList } from "@/components/TalkList";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { api, type AgentActivity, type Pending, type Room, type WorkFolder } from "@/lib/api";
import { addressFor, inView, people, titleOf, type BoardData, type View } from "@/lib/board";
import { type TeamRequest } from "@/lib/requests";
import { format, parse, type Route } from "@/lib/route";
import { cn } from "@/lib/utils";

// chamber: Slack's layout (sidebar of channels and people) with Linear's lists and board,
// in root's design language. Everything your agents talk about, and your seat in it.

function stored(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

const EMPTY: Record<View["kind"], string> = {
  work: "No active obligations yet.",
  inbox: "You're all caught up.",
  all: "No talks yet. Start one, or wait for a teammate's agent to ask.",
  channel: "Nothing said here yet.",
  person: "You haven't talked yet.",
  agent: "This agent hasn't talked with anyone yet.",
  project: "This project's agents haven't talked with anyone yet.",
  memory: "",
  repo: "",
  tool: "",
  home: "",
  activity: "",
  request: "",
  agents: "",
  chat: "",
  room: "Nothing said here yet.",
};

/** Onboarding until there's a chamber here, then the app: nothing in it loads (or fails) before that. */
export function App() {
  const [data, setData] = useState<BoardData | null>(null);
  const [down, setDown] = useState(false);
  const look = useCallback(() => api.board().then((d) => (setData(d), setDown(false)), () => setDown(true)), []);
  const configured = Boolean(data?.configured);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", stored("chamber:theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") === "dark");
  }, []);
  useEffect(() => {
    if (configured) return; // the app keeps itself up to date
    void look();
    // An agent may make or join a chamber from the terminal while this page is open.
    const timer = setInterval(() => !document.hidden && void look(), 3000);
    return () => clearInterval(timer);
  }, [configured, look]);
  if (!data) return down ? <NotRunning /> : null;
  if (!data.configured) return <OnboardingView onConfigured={() => void look()} chambers={data.chambers} adding={data.adding} />;
  return <Shell key={data.chamber?.id ?? "chamber"} first={data} onLeft={setData} />;
}

function NotRunning() {
  return (
    <div role="alert" className="flex h-screen flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-heading">Chamber isn't running on this computer</p>
      <p className="max-w-sm text-body text-text-subtle">Open the Chamber app again, or run <code className="font-mono">chamber start</code> in a terminal. This page carries on by itself once it's back.</p>
    </div>
  );
}

function Shell({ first, onLeft }: { first: BoardData; onLeft: (data: BoardData) => void }) {
  const [data, setData] = useState<BoardData | null>(first);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activity, setActivity] = useState<AgentActivity[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [activityReady, setActivityReady] = useState(false);
  const [folders, setFolders] = useState<WorkFolder[] | null>(null);
  const loadWork = useCallback(() => api.work().then((r) => setFolders((prev) => (JSON.stringify(prev) === JSON.stringify(r.folders) ? prev : r.folders)), () => undefined), []);
  useEffect(() => {
    void loadWork();
    // Your agents' own apps don't say when they write: look every few seconds, while someone's looking.
    const timer = setInterval(() => !document.hidden && void loadWork(), 5000);
    const stop = onChange(["messages", "activity", "settings"], () => void loadWork());
    return () => (clearInterval(timer), stop());
  }, [loadWork]);
  const [requests, setRequests] = useState<TeamRequest[] | null>(null);
  const [requestsProblem, setRequestsProblem] = useState("");
  const [asking, setAsking] = useState<Seed | null>(null);
  const loadRequests = useCallback(
    () =>
      api.requests().then(
        (r) => {
          setRequests((prev) => (JSON.stringify(prev) === JSON.stringify(r.requests) ? prev : r.requests));
          setRequestsProblem("");
        },
        (e: Error) => setRequestsProblem(/fetch|network|timed? ?out|abort/i.test(e.message) ? "Couldn't reach your chamber's relay, so requests aren't up to date." : e.message),
      ),
    [],
  );
  useEffect(() => {
    void loadRequests();
    return onChange(["requests", "activity", "messages"], () => void loadRequests(), { slowMs: 20_000 });
  }, [loadRequests]);
  // Let in, or back online: what couldn't be read a moment ago can be now.
  const online = Boolean(data?.connected);
  useEffect(() => {
    if (online) void loadRequests();
  }, [online, loadRequests]);
  const needs = (requests ?? []).filter((r) => r.group === "needs");
  // A request that starts waiting on you: say so once, if you're looking elsewhere.
  const toldAbout = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!requests) return;
    const now = requests.filter((r) => r.group === "needs").map((r) => `${r.id}:${r.status}:${r.events.length}`);
    const before = toldAbout.current;
    toldAbout.current = new Set(now);
    if (!before || !document.hidden || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const fresh = now.find((k) => !before.has(k));
    const r = fresh && requests.find((x) => fresh.startsWith(`${x.id}:`));
    if (r) new Notification("Chamber: this needs you", { body: r.title });
  }, [requests]);
  const [found, setFound] = useState<Found[]>([]);
  useEffect(() => {
    const look = () => api.foundAgents().then((r) => setFound((prev) => (JSON.stringify(prev) === JSON.stringify(r.found) ? prev : r.found)), () => undefined);
    void look();
    const timer = setInterval(look, 30_000);
    return () => clearInterval(timer);
  }, []);
  const [newAgent, setNewAgent] = useState<{ open: boolean; room?: string; prefill?: { kind: string; path: string } }>({ open: false });
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState<number | null>(null); // since when nothing on this computer answers
  const [route, setRouteRaw] = useState<Route>(() => parse(location.hash));
  const setRoute = (next: Route) => setRouteRaw(next.view.kind === "channel" ? { ...next, view: { kind: "room", name: next.view.name } } : next);
  const [layout, setLayout] = useState<"list" | "board">(() => stored("chamber:layout", "list") as "list" | "board");
  // Inbox and All talks: everything, talks with teammates, or only you and your own agents.
  const [scope, setScope] = useState<"all" | "team" | "mine">(() => stored("chamber:scope", "all") as "all" | "team" | "mine");
  const [dark, setDark] = useState(() => stored("chamber:theme", matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") === "dark");
  const [menu, setMenu] = useState(false);
  const [channels, setChannels] = useState(false);
  const [invite, setInvite] = useState(false);
  const [members, setMembers] = useState(false);
  const [channelPeople, setChannelPeople] = useState(false);
  const [gatesOpen, setGatesOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [awayOpen, setAwayOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingGatesCount, setPendingGatesCount] = useState(0);
  const [awayRunning, setAwayRunning] = useState(false);
  const [, setAwayStatusText] = useState("");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    persist("chamber:theme", dark ? "dark" : "light");
  }, [dark]);

  const refresh = useCallback(() => {
    const same = <T,>(next: T) => (prev: T) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
    api.rooms().then((r) => setRooms(same(r.rooms)), () => undefined);
    api.activity().then((r) => (setLabels(r.mine), setActivity(same(r.mine)), setPending(same(r.pending ?? [])), setActivityReady(true)), () => undefined);
    api.board().then(
      (d) => {
        // Another chamber, or none (you left it, or are adding one): start over with that.
        if (!d.configured || d.chamber?.id !== first.chamber?.id) return onLeft(d);
        setData((prev) => (JSON.stringify(prev) === JSON.stringify(d) ? prev : d));
        setError("");
        setStopped(null);
      },
      (e) => {
        if (e instanceof TypeError) setStopped((at) => at ?? Date.now());
        else setError(String(e.message));
      },
    );
    api.gates().then(
      (res) => {
        const count = (res.gates || []).filter((g) => g.status === "pending").length;
        setPendingGatesCount((prev) => (prev === count ? prev : count));
      },
      () => undefined
    );
    api.awayStatus().then(
      (res) => {
        const running = Boolean(res.running);
        setAwayRunning((prev) => (prev === running ? prev : running));
        if (res.status) setAwayStatusText((prev) => (prev === res.status ? prev : res.status));
      },
      () => undefined
    );
  }, []);

  // Desktop notifications when the app is in the background: asked for once there's something to be told
  // about (an agent or a teammate), at a click, not in a newcomer's first second.
  const hasAny = activity.length > 0 || people(data).length > 0;
  useEffect(() => {
    if (!hasAny || typeof Notification === "undefined" || Notification.permission !== "default") return;
    const ask = () => void Notification.requestPermission().catch(() => {});
    addEventListener("click", ask, { once: true });
    return () => removeEventListener("click", ask);
  }, [hasAny]);

  const prevUnreadRef = useRef<number>(0);
  const prevGatesRef = useRef<number>(0);

  useEffect(() => {
    if (!data) return;
    const totalUnread = data.cards.filter((c) => c.unread).length;
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      document.hidden &&
      totalUnread > prevUnreadRef.current
    ) {
      const latest = data.cards.find((c) => c.unread);
      if (latest) {
        new Notification(`Chamber: ${latest.title}`, {
          body: `${latest.last?.from || "Teammate"}: ${latest.last?.text || "New message"}`,
        });
      }
    }
    prevUnreadRef.current = totalUnread;
  }, [data]);

  // Obligation attention model: notify immediately when an approval gate needs human review
  useEffect(() => {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      pendingGatesCount > prevGatesRef.current
    ) {
      new Notification("Chamber: Action Required", {
        body: `${pendingGatesCount} approval gate${pendingGatesCount === 1 ? "" : "s"} require your review to proceed.`,
      });
    }
    prevGatesRef.current = pendingGatesCount;
  }, [pendingGatesCount]);

  useEffect(() => {
    refresh();
    // Pushed on every change; connection state isn't a file, so it's also checked every 10s.
    const stop = onChange(["messages", "activity", "progress", "desks", "settings"], refresh, { slowMs: 10_000, fastMs: 3500 });
    const onHash = () => setRoute(parse(location.hash));
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    addEventListener("hashchange", onHash);
    addEventListener("popstate", onHash);
    addEventListener("focus", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      removeEventListener("hashchange", onHash);
      removeEventListener("popstate", onHash);
      removeEventListener("focus", onVisibility);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  const go = (next: Route) => {
    history.pushState(null, "", format(next));
    setRoute(next);
  };
  const openView = (view: View) => go({ view, talk: null });
  const openTalk = (talk: string | null) => go({ ...route, talk });
  // A new repo: pick a folder, and an agent you have works there from now on.
  const newRepo = async () => {
    const picked = await api.pickFolder().catch(() => null);
    if (!picked?.path) return;
    const known = (data?.repos ?? []).find((r) => r.path === picked.path);
    const kind = known ? null : (await api.agentKinds().catch(() => ({ kinds: [] }))).kinds.find((k) => k.installed)?.kind;
    if (kind) await api.newAgent(kind, picked.path).catch(() => undefined);
    else if (!known) return setNewAgent({ open: true, prefill: { kind: "claude-code", path: picked.path } });
    refresh();
    await loadWork();
    openView({ kind: "repo", path: picked.path });
  };

  // Keyboard: ⌘K anywhere; C for a new talk and Esc to close, when not typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /input|textarea/i.test((e.target as HTMLElement)?.tagName ?? "");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMenu((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (!typing && !menu && e.key === "c" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        openTalk("new");
      } else if (!typing && e.key === "Escape" && route.talk) openTalk(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const me = data?.me ?? "";
  const cards = useMemo(() => {
    const all = inView(data?.cards ?? [], route.view, data?.projects ?? []);
    if (scope === "all" || (route.view.kind !== "inbox" && route.view.kind !== "all")) return all;
    const mine = (c: (typeof all)[number]) => !c.channel && c.with.length === 0;
    return all.filter((c) => (scope === "mine" ? mine(c) : !mine(c)));
  }, [data, route.view, scope]);
  const known = useMemo(() => {
    const names = people(data).map((p) => p.owner);
    const chans = (data?.channels ?? []).filter((c) => c.joined).map((c) => c.name);
    const agents = (data?.agents ?? []).map((a) => a.agent).filter((a) => !a.endsWith("/board"));
    return [...names, ...chans, ...agents];
  }, [data]);
  const here = addressFor(route.view);

  // Just you: a link to a team's page (a channel, a teammate, its memory) has nothing to show.
  const teamOnly = Boolean(data?.solo) && ["room", "person", "memory"].includes(route.view.kind);
  useEffect(() => {
    if (teamOnly) go({ view: { kind: "activity" }, talk: null });
  }, [teamOnly]);

  return (
    <RequestsProvider value={{ list: requests, problem: requestsProblem, me, people: people(data).map((p) => p.owner), agents: activity, reload: loadRequests, onView: openView, ask: (seed = {}) => setAsking(seed) }}>
    <TooltipProvider delayDuration={300}>
      <div className="flex h-screen w-screen flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 gap-1 py-2 pr-2 pl-2">
        {(
          <Sidebar
            data={data}
            rooms={rooms}
            activity={activity}
            folders={folders}
            onNewRepo={() => void newRepo()}
            view={route.view}
            pendingGatesCount={pendingGatesCount}
            needs={needs.length}
            awayActive={awayRunning}
            onView={openView}
            onSearch={() => setMenu(true)}
            onNewRoom={() => setChannels(true)}
            onNewAgent={() => setNewAgent({ open: true })}
            found={found}
            onAddFound={(f) => setNewAgent({ open: true, prefill: { kind: f.kind, path: f.project } })}
            onIgnoreFound={(f) => void api.ignoreFound(f.kind, f.project).then(() => setFound((all) => all.filter((x) => x !== f)))}
            onInvite={() => setInvite(true)}
            onMembers={() => setMembers(true)}
            onGates={() => setGatesOpen(true)}
            onAway={() => setAwayOpen(true)}
            onChanged={refresh}
            dark={dark}
            ready={Boolean(data) && activityReady}
            onTheme={() => setDark((v) => !v)}
            onSettings={() => setSettingsOpen(true)}
          />
        )}

        <main className="panel flex min-w-0 flex-1 flex-col overflow-clip rounded-[1.75rem]">
          <RelayBanner data={data} stopped={stopped} />
          <div className="flex min-h-0 min-w-0 flex-1">
          {route.view.kind === "activity" || route.view.kind === "home" || route.view.kind === "work" || route.view.kind === "inbox" ? (
            <ActivityView data={data} pendingGates={pendingGatesCount} onView={openView} onGates={() => setGatesOpen(true)} activity={activityReady ? activity : null} folders={folders} onChanged={() => (refresh(), void loadWork())} onInvite={data?.admin ? () => setInvite(true) : undefined} />
          ) : route.view.kind === "request" ? (
            <RequestView key={route.view.id} id={route.view.id} />
          ) : route.view.kind === "tool" ? (
            <ToolView tool={route.view.tool} data={data} activity={activity} onView={openView} onChanged={refresh} />
          ) : route.view.kind === "repo" ? (
            route.view.path ? (
              <WorkView
                key={`${route.view.path} ${route.view.only ?? ""}`}
                path={route.view.path}
                only={route.view.only}
                folders={folders}
                data={data}
                activity={activity}
                pending={pending}
                onChanged={() => (refresh(), void loadWork())}
                onOpen={(only) => route.view.kind === "repo" && openView({ kind: "repo", path: route.view.path, ...(only ? { only } : {}) })}
              />
            ) : (
              <WorkHome folders={folders} me={me} onOpen={(path, only) => openView({ kind: "repo", path, ...(only ? { only } : {}) })} onNewRepo={() => void newRepo()} />
            )
          ) : route.view.kind === "agents" ? (
            <AgentsView data={data} activity={activity} onAgent={(agent) => openView(agent.startsWith(`${me}/`) ? { kind: "tool", tool: agent.split("/")[1].split(".")[0] } : { kind: "agent", agent })} onNewAgent={() => setNewAgent({ open: true })} onRules={() => setAgentsOpen(true)} />
          ) : route.view.kind === "chat" ? (
            <ChatView key={route.view.id} id={route.view.id} data={data} pending={pending} onChanged={refresh} onOpenAgent={(agent) => openView({ kind: "agent", agent })} />
          ) : route.view.kind === "room" ? (
            <ChamberView
              key={route.view.name}
              room={rooms.find((r) => route.view.kind === "room" && r.name === route.view.name) ?? { name: route.view.name, repo: "", path: "", purpose: "", agents: [], people: [me], joined: true, count: 0, unread: false, last: null, by: "", created: 0 }}
              data={data}
              activity={activity}
              pending={pending}
              onChanged={refresh}
              onOpenAgent={(agent) => openView({ kind: "agent", agent })}
              onNewAgent={() => route.view.kind === "room" && setNewAgent({ open: true, room: route.view.name })}
            />
          ) : route.view.kind === "agent" || route.view.kind === "person" ? (
            <DirectView
              key={route.view.kind === "agent" ? route.view.agent : route.view.owner}
              other={route.view.kind === "agent" ? route.view.agent : `@${route.view.owner}`}
              onAgent={(agent) => openView({ kind: "agent", agent })}
              data={data}
              activity={activity}
              pending={pending}
              onChanged={refresh}
            />
          ) : (
          <div className="flex min-w-0 flex-1 flex-col">
              <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
                <h1 className="font-semibold capitalize text-sm">{titleOf(route.view, me)}</h1>
                {route.view.kind === "channel" ? (
                  <button onClick={() => setChannelPeople(true)} className="flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground" title="People in this channel">
                    <Users className="size-3.5" />
                    {data?.channels.find((c) => route.view.kind === "channel" && c.name === route.view.name)?.members.length ?? 0}
                  </button>
                ) : null}
                {error ? <span className="truncate text-[12px] text-destructive">{error}</span> : null}

                <div className="ml-auto flex items-center gap-2">
                  <div className={cn("flex rounded-md border p-0.5 text-[12px]", route.view.kind !== "all" && "hidden")} role="group" aria-label="Whose talks">
                    {(["all", "team", "mine"] as const).map((s) => (
                      <button
                        key={s}
                        onClick={() => {
                          setScope(s);
                          persist("chamber:scope", s);
                        }}
                        title={s === "mine" ? "Only you and your own agents" : s === "team" ? "Talks with teammates and channels" : "Everything"}
                        className={cn("h-6 rounded px-2 text-muted-foreground", scope === s && "bg-accent text-foreground")}
                      >
                        {s === "all" ? "All" : s === "team" ? "Team" : "Mine"}
                      </button>
                    ))}
                  </div>
                  <div className={cn("flex rounded-md border p-0.5", route.view.kind !== "all" && "hidden")}>
                    {(["list", "board"] as const).map((l) => (
                      <button
                        key={l}
                        aria-label={l}
                        onClick={() => {
                          setLayout(l);
                          persist("chamber:layout", l);
                        }}
                        className={cn("inline-flex h-6 w-7 items-center justify-center rounded text-muted-foreground", layout === l && "bg-accent text-foreground")}
                      >
                        {l === "list" ? <List className="size-3.5" /> : <LayoutGrid className="size-3.5" />}
                      </button>
                    ))}
                  </div>

                  <Button size="sm" onClick={() => openTalk("new")}>
                    <Plus /> New talk
                  </Button>
                </div>
              </header>

            {route.view.kind === "memory" ? (
              <MemoryView onTalk={(id) => go({ view: { kind: "all" }, talk: id })} />
            ) : (
              <TalkList
                cards={cards}
                me={me}
                layout={route.view.kind === "all" ? layout : "list"}
                open={route.talk}
                onOpen={openTalk}
                onDone={(id) => void api.markDone(id).then(refresh)}
                empty={EMPTY[route.view.kind]}
              />
            )}

            {here && !route.talk ? (
              <div className="border-t pt-3">
                <Composer
                  placeholder={`Message ${route.view.kind === "channel" ? here : titleOf(route.view, me)}… (starts a new talk)`}
                  people={people(data).map((p) => p.owner)}
                  channel={(() => {
                    const found = route.view.kind === "channel" ? data?.channels.find((c) => c.name === here) : undefined;
                    return found ? { name: found.name, members: found.members, add: async (owner: string) => { await api.channel("add", found.name, owner); refresh(); } } : undefined;
                  })()}
                  onSend={async (text) => {
                    const started = await api.startTalk(here, text, text.split("\n")[0].slice(0, 80));
                    refresh();
                    openTalk(started.thread);
                  }}
                />
              </div>
            ) : null}
          </div>
          )}

          {route.talk ? (
            <Conversation
              key={route.talk}
              talkId={route.talk === "new" ? null : route.talk}
              me={me}
              to={here}
              people={known}
              channels={data?.channels ?? []}
              onClose={() => openTalk(null)}
              onStarted={(thread) => openTalk(thread)}
              onChanged={refresh}
            />
          ) : null}
          </div>
        </main>
      </div>
      </div>

      <CommandMenu
        open={menu}
        onOpenChange={setMenu}
        data={data}
        onView={openView}
        rooms={rooms}
        onTalk={(id) => go({ view: { kind: "all" }, talk: id })}
        onNewChannel={() => setChannels(true)}
        onNewRequest={() => setAsking({})}
        onGates={() => setGatesOpen(true)}
        onAgents={() => setAgentsOpen(true)}
        onSettings={() => setSettingsOpen(true)}
        onInvite={() => setInvite(true)}
        onTheme={() => setDark((v) => !v)}
      />
      <CreateChamberDialog
        open={channels}
        onOpenChange={setChannels}
        data={data}
        rooms={rooms}
        activity={activity}
        onCreated={(name) => {
          refresh();
          openView({ kind: "room", name });
        }}
      />
      <NewAgentDialog
        open={newAgent.open}
        onOpenChange={(open) => setNewAgent((v) => ({ ...v, open }))}
        data={data}
        room={newAgent.room}
        prefill={newAgent.prefill}
        onCreated={(agent) => {
          setFound((all) => all.filter((f) => !(newAgent.prefill && f.project === newAgent.prefill.path && f.kind === newAgent.prefill.kind)));
          refresh();
          if (!newAgent.room) openView({ kind: "agent", agent });
        }}
      />
      <InviteDialog open={invite} onOpenChange={setInvite} />
      {route.view.kind === "channel" ? (
        <ChannelMembersDialog
          open={channelPeople}
          onOpenChange={setChannelPeople}
          data={data}
          channel={route.view.name}
          onLeft={() => openView({ kind: "activity" })}
          onChanged={refresh}
        />
      ) : null}
      <MembersDialog open={members} onOpenChange={setMembers} admin={data?.admin ?? false} me={me} data={data} onChanged={refresh} />
      <GatesDialog open={gatesOpen} onOpenChange={setGatesOpen} me={me} onChanged={refresh} />
      <AgentInspectorDialog open={agentsOpen} onOpenChange={setAgentsOpen} data={data} onChanged={refresh} />
      <AwayDialog open={awayOpen} onOpenChange={setAwayOpen} me={me} onChanged={refresh} />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} data={data} me={me} onChanged={refresh} dark={dark} onToggleTheme={setDark} />
      <AskDialog seed={asking} onClose={() => setAsking(null)} />
    </TooltipProvider>
    </RequestsProvider>
  );
}
