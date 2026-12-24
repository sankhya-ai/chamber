import { ArrowLeft, Check, ChevronDown, FolderPlus, RefreshCw, X } from "lucide-react";
import { onChange } from "../lib/live";
import { useEffect, useMemo, useRef, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Group, group, Loading, nameOf } from "@/components/ChamberView";
import { Composer } from "@/components/Composer";
import { draftMessage, PendingRows, useSending } from "@/components/PendingRows";
import { api, type AgentActivity, type Pending, type RoomMessage, type WorkFolder, type WorkTimeline } from "@/lib/api";
import { ago, agoPhrase, recentOf, type BoardData } from "@/lib/board";
import { isAgent, kindOf, toolName } from "@/lib/look";

const short = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
const handle = (tool: string) => (tool === "claude-code" ? "claude" : tool);

const POLL_MS = 3000; // your agents' own apps don't tell Chamber when they write: look

/**
 * One repo in My work: everything said there, by you and by all your agents, in one timeline. What you
 * said to Claude, Codex or Antigravity in its own app, and what you and they asked each other through
 * Chamber. `only` is one of those conversations, in full. Private to this machine; teammates are in channels.
 */
export function WorkView({ path, only = "", folders, data, activity, pending, onChanged, onOpen }: { path: string; only?: string; folders: WorkFolder[] | null; data: BoardData | null; activity: AgentActivity[]; pending: Pending[]; onChanged: () => void; onOpen: (only?: string) => void }) {
  // The agent a message with no @ goes to: the one you picked, else your main agent there.
  const [picked, setPicked] = useState<string | null>(() => localStorage.getItem("chamber:work-agent"));
  const repo = folders?.find((f) => f.paths.includes(path)) ?? { path, paths: [path], name: (path.split("/").pop() || "").toLowerCase(), agents: [], last: 0, unread: false, conversations: [] };
  const target = repo.path;
  const conversation = repo.conversations.find((c) => `${c.tool}:${c.id}` === only);
  const me = data?.me ?? "";
  const [messages, setMessages] = useState<RoomMessage[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [seed, setSeed] = useState({ text: "", n: 0 });
  const { begin, rows } = useSending(only ? [] : pending.filter((p) => !p.channel && p.project && repo.paths.includes(p.project)));
  const [doing, setDoing] = useState<WorkTimeline["doing"]>([]);
  const [more, setMore] = useState(false);
  const [pages, setPages] = useState(1);
  const [problem, setProblem] = useState("");
  const load = useRef<(fresh?: boolean) => Promise<number>>(async () => 0);
  const end = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // Notes about what you just sent ("Codex is on it…") go once someone answers.
  const sentAt = useRef(0);
  useEffect(() => setNotes([]), [path]);
  useEffect(() => {
    if (notes.length && messages && messages.length > sentAt.current && messages.at(-1)?.from !== `${me}/board`) setNotes([]);
  }, [messages, notes, me]);

  useEffect(() => {
    let alive = true;
    let version = "";
    let asking = false;
    setMessages(null);
    setDoing([]);
    stick.current = pages === 1;
    load.current = async (fresh = false) => {
      const got = await api.workTimeline(path, { only, pages, version: fresh ? "" : version, seen: !document.hidden, fresh });
      if (!alive || got.same) return 0;
      version = got.version;
      setMessages(got.messages);
      setDoing(got.doing);
      setMore(got.more);
      return got.messages.length;
    };
    const look = () => {
      if (asking) return;
      asking = true;
      load
        .current()
        .then(() => alive && setProblem(""), (e: Error) => alive && (setProblem(e.message), setMessages((prev) => prev ?? [])))
        .finally(() => (asking = false));
    };
    look();
    const stop = onChange(["messages", "activity"], look);
    const timer = setInterval(() => !document.hidden && look(), POLL_MS);
    const back = () => !document.hidden && look(); // you came back to this tab: catch up now
    document.addEventListener("visibilitychange", back);
    return () => {
      alive = false;
      stop();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [path, only, pages]);
  const [sync, setSync] = useState<"" | "syncing" | "synced">("");
  useEffect(() => {
    if (sync !== "synced") return;
    const timer = setTimeout(() => setSync(""), 2500);
    return () => clearTimeout(timer);
  }, [sync]);
  const syncNow = async () => {
    setSync("syncing");
    stick.current = true; // what's new is at the end
    try {
      await load.current(true);
      setProblem("");
      setSync("synced");
      onChanged();
    } catch (e) {
      setProblem(`Couldn't sync: ${(e as Error).message}`);
      setSync("");
    }
  };
  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [messages, rows.length, doing.length]);

  const here = activity.filter((a) => repo.agents.includes(a.agent));
  const main = here.find((a) => kindOf(a.agent) === "claude-code") ?? [...here].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))[0];
  // Every tool you have can be asked here: one not yet in this folder is added when you @ it.
  // New here, with no agent added: the ones installed on this computer.
  const [installed, setInstalled] = useState<string[]>([]);
  const none = !activity.length;
  useEffect(() => {
    if (none) api.agentKinds().then((r) => setInstalled(r.kinds.filter((k) => k.installed).map((k) => k.kind)), () => undefined);
  }, [none]);
  const tools = none ? installed : [...new Set(activity.map((a) => kindOf(a.agent)))];
  const lastTool = repo.conversations[0]?.tool;
  const defaultTool = only && tools.includes(only.split(":")[0]) ? only.split(":")[0] : picked && tools.includes(picked) ? picked : main ? kindOf(main.agent) : lastTool && tools.includes(lastTool) ? lastTool : tools[0];
  const addresses = tools.map((t) => `${me}/${handle(t)}`);
  const groups = useMemo(() => group(messages ?? [], true), [messages]);
  const to = (m: RoomMessage) => {
    const list = (m.toAll ?? [m.to]).filter((a) => a && a !== `${me}/board` && a !== `@${me}`);
    const names = list.map((a) => nameOf(a, me)).join(", ");
    // Which conversation, when there are several; your own words to an agent already name it.
    const where = m.conversation && !only && repo.conversations.length > 1 ? m.conversation.title : "";
    return [names ? `→ ${names}` : "", where].filter(Boolean).join(" · ") || null;
  };
  const ask = (tool: string) => setSeed((s) => ({ text: `@${handle(tool)} `, n: s.n + 1 }));

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-h-16 shrink-0 items-center gap-3 border-b px-6 py-3">
        {only ? (
          <button type="button" onClick={() => onOpen()} aria-label={`Back to everything in ${repo.name}`} title={`Everything in ${repo.name}`} className="-ml-2 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-text-metadata hover:bg-affordance-hover hover:text-text-standard">
            <ArrowLeft className="size-4" />
          </button>
        ) : null}
        <div className="min-w-0">
          <h1 className="truncate text-heading">{only ? conversation?.title || "Conversation" : repo.name}</h1>
          <p className="truncate text-caption text-text-metadata" title={repo.paths.map(short).join("\n")}>
            {only
              ? `${toolName(only.split(":")[0])} in ${repo.name}${conversation?.busy ? " · working now" : conversation?.open ? " · open now" : conversation ? ` · ${agoPhrase(conversation.updated)}` : ""}`
              : `You and all your agents in ${short(repo.path)}${repo.paths.length > 1 ? ` and ${repo.paths.length - 1} more ${repo.paths.length === 2 ? "checkout" : "checkouts"}` : ""}. Only you see this.`}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={() => void syncNow()} disabled={sync === "syncing"} title={only ? `Read this conversation from ${toolName(only.split(":")[0])} again now` : "Read every conversation here again now"} className="mr-1.5 inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-label text-text-subtle hover:bg-affordance-hover hover:text-text-standard">
            {sync === "synced" ? <Check className="size-3.5" /> : <RefreshCw className={sync === "syncing" ? "size-3.5 animate-spin" : "size-3.5"} />}
            <span aria-live="polite">{sync === "syncing" ? "Syncing" : sync === "synced" ? "Synced" : "Sync"}</span>
          </button>
          {tools.map((t) => {
            const a = here.find((x) => kindOf(x.agent) === t);
            return a ? (
              <button key={t} onClick={() => ask(t)} title={`Ask ${toolName(t)}`} aria-label={`Ask ${toolName(t)}`} className="rounded-full">
                <Avatar name={a.agent} size={28} presence={a.run || repo.conversations.some((c) => c.tool === t && c.busy) ? "running" : a.state} />
              </button>
            ) : null;
          })}
        </div>
      </header>

      <div
        className="scroll-thin flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="mx-auto flex max-w-[52rem] flex-col px-6 pt-6 pb-2">
          {more && messages?.length ? (
            <button type="button" onClick={() => setPages((n) => n + 1)} disabled={pages >= 4} className="mx-auto mb-2 h-8 rounded-full px-4 text-label text-text-subtle hover:bg-affordance-hover disabled:opacity-50">
              {pages >= 4 ? only ? "The rest is in its own app" : "Open a conversation to read further back" : "Show earlier"}
            </button>
          ) : null}
          {problem ? <p role="alert" className="mb-2 text-center text-caption text-danger">{problem}</p> : null}
          {messages === null ? (
            <Loading />
          ) : !messages.length ? (
            <div className="py-16 text-center">
              <p className="text-heading">{only ? "Nothing to show from this conversation" : `Nothing said in ${repo.name} yet`}</p>
              <p className="mx-auto mt-1.5 max-w-md text-body text-text-subtle">
                Ask with @claude, @codex or @antigravity below. What you say to them in their own apps, in this repo, shows here too.
              </p>
            </div>
          ) : (
            groups.map((g) => <Group key={g.items[0].id} group={g} me={me} all={messages} onOpenAgent={(a) => isAgent(a) && ask(kindOf(a))} quotes={false} to={to} />)
          )}
          {doing.map((d) => (
            <button key={d.id} type="button" onClick={() => !only && onOpen(`${kindOf(d.agent)}:${d.id}`)} className="mt-4 flex w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left hover:bg-affordance-subtle">
              <Avatar name={d.agent} size={32} presence="running" />
              <span className="min-w-0">
                <span className="block truncate text-label font-medium">
                  {nameOf(d.agent, me)} {only ? null : <span className="text-caption font-normal text-text-metadata">{d.title}</span>}
                </span>
                <span className="shimmer block truncate text-body">{d.step}</span>
              </span>
            </button>
          ))}
          <PendingRows rows={rows} me={me} />
          <div ref={end} className="h-12 shrink-0" />
        </div>
      </div>

      <div className="mx-auto w-full max-w-[54rem] px-2">
        {notes.length ? (
          <div className="mx-4 mb-2 flex flex-wrap gap-1.5">
            {notes.map((n) => (
              <span key={n} className="inline-flex items-center gap-1.5 rounded-full bg-surface-inset px-3 py-1 text-caption text-text-subtle">
                {n}
                <button onClick={() => setNotes((all) => all.filter((x) => x !== n))} aria-label="Dismiss">
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <Composer
          placeholder={`Ask your agents in ${repo.name} · @ one to pick it`}
          people={addresses}
          label={(a) => toolName(kindOf(`${me}/${a.split("/")[1] === "claude" ? "claude-code" : a.split("/")[1]}`))}
          seed={seed}
          draftKey={`work:${repo.path}`}
          recipients={(text) => {
            // Who gets it: the agents @mentioned, else your main agent there; and in which repo.
            const named = [...new Set([...text.matchAll(/(?:^|\s)@(?:[\w-]+\/)?([a-z][\w-]*)/gi)].map((m) => (m[1].toLowerCase() === "claude" ? "claude-code" : m[1].toLowerCase())).filter((t) => tools.includes(t)))];
            const fallback = defaultTool;
            const lead = activity.find((x) => kindOf(x.agent) === (named[0] ?? fallback));
            return (
              <>
                <span className="text-caption text-text-metadata">to</span>
                {named.length ? (
                  named.map((t) => {
                    const a = activity.find((x) => kindOf(x.agent) === t);
                    return (
                      <span key={t} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-inset py-0.5 pr-2.5 pl-1 text-caption font-medium" title="You @mentioned it">
                        {a ? <Avatar name={a.agent} size={20} /> : null}
                        {toolName(t)}
                      </span>
                    );
                  })
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-inset py-0.5 pr-2 pl-1 text-caption font-medium hover:bg-affordance-hover" title="Who answers (or type @ to pick)">
                        {lead ? <Avatar name={lead.agent} size={20} /> : null}
                        {fallback ? toolName(fallback) : "pick an agent"}
                        <ChevronDown className="size-3.5 text-text-metadata" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" side="top" className="min-w-56 rounded-2xl p-1.5">
                      <p className="px-2 pt-1 pb-1.5 text-[11px] font-medium tracking-wide text-text-metadata uppercase">Ask</p>
                      {tools.map((t) => {
                        const a = activity.filter((x) => kindOf(x.agent) === t).sort((x, y) => Number(Boolean(y.run)) - Number(Boolean(x.run)))[0];
                        return (
                          <DropdownMenuItem key={t} onSelect={() => (setPicked(t), localStorage.setItem("chamber:work-agent", t))} className="gap-2 rounded-xl px-2 py-1.5">
                            <Check className={t === fallback ? "size-3.5" : "size-3.5 opacity-0"} />
                            {a ? <Avatar name={a.agent} size={22} presence={a.run ? "running" : a.state} /> : null}
                            <div className="min-w-0">
                              <p className="truncate text-label">{toolName(t)}</p>
                              <p className="truncate text-[11px] text-text-metadata">{a?.run ? "working" : a?.missing ? "its folder is gone" : a?.state === "closed" ? (a.canRun ? "starts when asked" : "not installed") : "open"}</p>
                            </div>
                          </DropdownMenuItem>
                        );
                      })}
                      <DropdownMenuSeparator />
                      <p className="px-2 py-1 text-[11px] text-text-metadata">Or type @ to ask one, or several.</p>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            );
          }}
          onSend={async (text, files) => {
            stick.current = true;
            // Who it goes to, as the board will decide it: the agents @mentioned, the one picked, else your main one.
            const named = [...new Set([...text.matchAll(/(?:^|\s)@(?:[\w-]+\/)?([a-z][\w-]*)/gi)].map((m) => (m[1].toLowerCase() === "claude" ? "claude-code" : m[1].toLowerCase())).filter((t) => tools.includes(t)))];
            const kinds = named.length ? named : defaultTool ? [defaultTool] : [];
            const agents = kinds.map((t) => here.find((a) => kindOf(a.agent) === t)?.agent ?? `${me}/${t}`);
            const sentOff = begin(agents);
            setMessages((all) => [...(all ?? []), { ...draftMessage(text, `${me}/board`, agents[0] ?? "", files), toAll: agents }]);
            let sent;
            try {
              sent = await api.sayRepo(target, text, files ?? [], kinds);
            } catch (e) {
              sentOff(true);
              setMessages((all) => (all ?? []).filter((m) => !m.id.startsWith("sending:")));
              throw e;
            }
            // What's happening with it shows in the conversation; only what won't happen needs a note.
            const said = sent.handed.filter((h) => h.how === "refused").map((h) => `${nameOf(h.agent, me)}: ${h.note}`);
            if (sent.others.length) said.push("Only your agents are here: ask teammates in a channel");
            setNotes(said);
            sentAt.current = await load.current(true);
            onChanged();
            sentOff(sent.handed.every((h) => h.how === "refused"));
            if (only) onOpen(); // it went to the agent, not into that conversation: its answer comes in the repo's timeline
          }}
        />
      </div>
    </section>
  );
}

/** My work: your repos, each opening its own timeline. */
export function WorkHome({ folders, me, onOpen, onNewRepo }: { folders: WorkFolder[] | null; me: string; onOpen: (path: string, only?: string) => void; onNewRepo: () => void }) {
  return (
    <div className="scroll-thin flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 pt-10 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-title">My work</h1>
          <button type="button" onClick={onNewRepo} className="inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-label hover:bg-affordance-hover">
            <FolderPlus className="size-4" /> Add a folder
          </button>
        </div>
        <p className="mt-1.5 text-body text-text-subtle">Each repo you use your agents in, with everything you and they said there. Only you see this.</p>
        {folders === null ? <div className="mt-8"><Loading /></div> : null}
        {folders && !folders.length ? <p className="mt-10 text-body text-text-metadata">Nothing yet. Open Claude Code, Codex or Antigravity in a folder, and it shows up here.</p> : null}
        {folders?.map((f) => (
          <section key={f.path} className="mt-8">
            <button type="button" onClick={() => onOpen(f.path)} className="-mx-2 flex w-[calc(100%+1rem)] items-baseline gap-2 rounded-xl px-2 py-1 text-left hover:bg-affordance-subtle">
              <h2 className="text-heading">{f.name}</h2>
              <span className="truncate text-caption text-text-metadata">{short(f.path)}</span>
              <span className="ml-auto shrink-0 text-caption text-text-metadata">{f.last ? ago(f.last) : ""}</span>
            </button>
            {recentOf(f.conversations, 4).map((c) => (
              <button key={c.id} type="button" onClick={() => onOpen(f.path, `${c.tool}:${c.id}`)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-affordance-subtle">
                <Avatar name={`${me}/${c.tool}`} size={28} presence={c.busy ? "running" : c.open ? "idle" : undefined} />
                <span className="min-w-0 flex-1 truncate text-body">{c.title}</span>
                <span className="shrink-0 text-caption text-text-metadata">{c.busy ? "working" : c.open ? "open" : ago(c.updated)}</span>
              </button>
            ))}
            {!f.conversations.length ? <p className="py-1 text-caption text-text-metadata">No conversations in the last two weeks.</p> : null}
          </section>
        ))}
      </div>
    </div>
  );
}
