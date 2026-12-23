import { Check, ChevronDown, FolderGit2, FolderPlus, X } from "lucide-react";
import { onChange } from "../lib/live";
import { useEffect, useMemo, useRef, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Group, group, Loading, nameOf } from "@/components/ChamberView";
import { Composer } from "@/components/Composer";
import { draftMessage, PendingRows, useSending } from "@/components/PendingRows";
import { api, type AgentActivity, type Pending, type RoomMessage } from "@/lib/api";
import { type BoardData, type Repo } from "@/lib/board";
import { isAgent, kindOf, toolName } from "@/lib/look";

const short = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
const handle = (tool: string) => (tool === "claude-code" ? "claude" : tool);

/**
 * My work: you and your agents on this machine, private. Everything you asked them and what they
 * asked each other (Claude asking Antigravity to run the tests), across every repo, with a filter
 * per repo. Ask any of your agents with @ (@codex, @antigravity…) and it works in the repo picked
 * below the conversation; with no @, your main agent there answers. Teammates are in channels.
 */
export function WorkView({ path, repos, data, activity, pending, onChanged, onFilter, onNewRepo }: { path: string; repos: Repo[]; data: BoardData | null; activity: AgentActivity[]; pending: Pending[]; onChanged: () => void; onFilter: (path: string) => void; onNewRepo: () => void }) {
  // The repo a new message is for: the one filtered to, else the one worked in last.
  // The agent a message with no @ goes to: the one you picked, else your main agent there.
  const [picked, setPicked] = useState<string | null>(() => localStorage.getItem("chamber:work-agent"));
  const [target, setTarget] = useState(path || repos[0]?.path || "");
  // The repo you were in, while it is still one of yours (its folder can be deleted or moved).
  useEffect(() => setTarget((t) => path || (repos.some((r) => r.path === t) ? t : repos[0]?.path || "")), [path, repos]);
  const repo = repos.find((r) => r.path === target) ?? { path: target, name: target.split("/").pop() || "", agents: [], last: 0, unread: false };
  const me = data?.me ?? "";
  const [messages, setMessages] = useState<RoomMessage[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [seed, setSeed] = useState({ text: "", n: 0 });
  const { begin, rows } = useSending(pending.filter((p) => !p.channel && p.project && (!path || p.project === path)));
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
    setMessages(null);
    const load = (seen: boolean) =>
      api.repo(path, seen).then(
        (r) => alive && setMessages((prev) => (JSON.stringify(prev) === JSON.stringify(r.messages) ? prev : r.messages)),
        () => alive && setMessages((prev) => prev ?? []),
      );
    void load(true);
    const stop = onChange(["messages", "activity"], () => void load(!document.hidden));
    return () => {
      alive = false;
      stop();
    };
  }, [path]);
  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [messages, rows.length]);

  const here = activity.filter((a) => repo.agents.includes(a.agent));
  const main = here.find((a) => kindOf(a.agent) === "claude-code") ?? [...here].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))[0];
  // Every tool you have can be asked here: one not yet in this folder is added when you @ it.
  const tools = [...new Set(activity.map((a) => kindOf(a.agent)))];
  const addresses = tools.map((t) => `${me}/${handle(t)}`);
  const groups = useMemo(() => group(messages ?? [], true), [messages]);
  const to = (m: RoomMessage) => {
    const list = (m.toAll ?? [m.to]).filter((a) => a && a !== `${me}/board` && a !== `@${me}`);
    const names = list.map((a) => nameOf(a, me)).join(", ");
    const repoOf = (m as RoomMessage & { repo?: string }).repo;
    const where = !path && repoOf ? `in ${repoOf.split("/").pop()?.toLowerCase()}` : "";
    return [names ? `→ ${names}` : "", where].filter(Boolean).join(" · ") || null;
  };
  const ask = (tool: string) => setSeed((s) => ({ text: `@${handle(tool)} `, n: s.n + 1 }));

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="border-b px-6 pt-4 pb-3">
        <div className="flex items-center gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-title">My work</h1>
            <p className="truncate text-caption text-text-metadata">You and your agents on this machine. Only you see this; teammates are in channels.</p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {tools.map((t) => {
              const a = activity.filter((x) => kindOf(x.agent) === t).sort((x, y) => Number(Boolean(y.run)) - Number(Boolean(x.run)) || (y.lastActive ?? 0) - (x.lastActive ?? 0))[0];
              return a ? (
                <button key={t} onClick={() => ask(t)} title={`Ask ${toolName(t)}`} className="rounded-full">
                  <Avatar name={a.agent} size={28} presence={a.run ? "running" : a.state} />
                </button>
              ) : null;
            })}
          </div>
        </div>
        {path ? (
          <button onClick={() => onFilter("")} className="mt-2.5 inline-flex h-7 items-center gap-1.5 rounded-full bg-affordance-selected px-3 text-caption font-medium" title="Show every repo">
            Only {repos.find((r) => r.path === path)?.name ?? path.split("/").pop()} <X className="size-3" />
          </button>
        ) : null}
      </header>

      <div
        className="scroll-thin flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className="mx-auto flex max-w-[52rem] flex-col px-6 pt-6 pb-2">
          {messages === null ? (
            <Loading />
          ) : !messages.length ? (
            <div className="py-16 text-center">
              <p className="text-heading">Give your agents work</p>
              <p className="mx-auto mt-1.5 max-w-md text-body text-text-subtle">
                Pick a repo below and ask with @codex, @antigravity… It works in that folder. What your agents ask each other shows here too.
              </p>
            </div>
          ) : (
            groups.map((g) => <Group key={g.items[0].id} group={g} me={me} all={messages} onOpenAgent={(a) => isAgent(a) && ask(kindOf(a))} quotes={false} to={to} />)
          )}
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
          placeholder={repo.name ? `Ask your agents in ${repo.name} · @ one to pick it` : "Add a repo first"}
          people={addresses}
          label={(a) => toolName(kindOf(`${me}/${a.split("/")[1] === "claude" ? "claude-code" : a.split("/")[1]}`))}
          seed={seed}
          draftKey="work"
          recipients={(text) => {
            // Who gets it: the agents @mentioned, else your main agent there; and in which repo.
            const named = [...new Set([...text.matchAll(/(?:^|\s)@(?:[\w-]+\/)?([a-z][\w-]*)/gi)].map((m) => (m[1].toLowerCase() === "claude" ? "claude-code" : m[1].toLowerCase())).filter((t) => tools.includes(t)))];
            const fallback = picked && tools.includes(picked) ? picked : main ? kindOf(main.agent) : tools[0];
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
                <span className="text-caption text-text-metadata">in</span>
<DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="inline-flex h-7 max-w-40 items-center gap-1 rounded-full bg-surface-inset pr-2 pl-2.5 text-caption font-medium hover:bg-affordance-hover" title={short(target)}>
                      <FolderGit2 className="size-3.5 shrink-0 text-text-metadata" />
                      <span className="truncate">{repo.name || "pick a repo"}</span>
                      <ChevronDown className="size-3.5 shrink-0 text-text-metadata" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" side="top" className="min-w-56 rounded-2xl p-1.5">
                    <p className="px-2 pt-1 pb-1.5 text-[11px] font-medium tracking-wide text-text-metadata uppercase">Work in</p>
                    {repos.map((r) => (
                      <DropdownMenuItem key={r.path} onSelect={() => setTarget(r.path)} className="gap-2 rounded-xl px-2 py-1.5">
                        <Check className={r.path === target ? "size-3.5" : "size-3.5 opacity-0"} />
                        <div className="min-w-0">
                          <p className="truncate text-label">{r.name}</p>
                          <p className="truncate text-[11px] text-text-metadata">{short(r.path)}</p>
                        </div>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={onNewRepo} className="gap-2 rounded-xl px-2 py-1.5 text-label">
                      <FolderPlus className="size-3.5" /> Add a repo…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            );
          }}
          onSend={async (text, files) => {
            stick.current = true;
            // Who it goes to, as the board will decide it: the agents @mentioned, the one picked, else your main one.
            const named = [...new Set([...text.matchAll(/(?:^|\s)@(?:[\w-]+\/)?([a-z][\w-]*)/gi)].map((m) => (m[1].toLowerCase() === "claude" ? "claude-code" : m[1].toLowerCase())).filter((t) => tools.includes(t)))];
            const kinds = named.length ? named : picked && tools.includes(picked) ? [picked] : main ? [kindOf(main.agent)] : [];
            const agents = kinds.map((t) => here.find((a) => kindOf(a.agent) === t)?.agent ?? `${me}/${t}`);
            const sentOff = begin(agents);
            setMessages((all) => [...(all ?? []), { ...draftMessage(text, `${me}/board`, agents[0] ?? "", files), toAll: agents, repo: target } as RoomMessage]);
            let sent;
            try {
              sent = await api.sayRepo(target, text, files ?? [], picked && tools.includes(picked) ? [picked] : []);
            } catch (e) {
              sentOff(true);
              setMessages((all) => (all ?? []).filter((m) => !m.id.startsWith("sending:")));
              throw e;
            }
            // What's happening with it shows in the conversation; only what won't happen needs a note.
            const said = sent.handed.filter((h) => h.how === "refused").map((h) => `${nameOf(h.agent, me)}: ${h.note}`);
            if (sent.others.length) said.push("Only your agents are here: ask teammates in a channel");
            setNotes(said);
            const now = (await api.repo(path, true)).messages;
            sentAt.current = now.length;
            setMessages(now);
            onChanged();
            sentOff(sent.handed.every((h) => h.how === "refused"));
          }}
        />
      </div>
    </section>
  );
}
