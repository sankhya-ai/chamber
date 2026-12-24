import { FileText, FolderGit2, Github, PanelRight, Play, Plus, X } from "lucide-react";
import { onChange } from "../lib/live";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { Avatar, AvatarStack } from "@/components/Avatar";
import { Composer } from "@/components/Composer";
import { draftMessage, PendingRows } from "@/components/PendingRows";
import { Markdown } from "@/components/Markdown";
import { RequestChip, useRequests } from "@/components/Requests";
import { api, type AgentActivity, type Pending, type Room, type RoomMessage } from "@/lib/api";
import { agoPhrase, type BoardData } from "@/lib/board";
import { agentLabel, cap, isAgent, kindOf, repoLink, shortRepo, toolName } from "@/lib/look";
import { cn } from "@/lib/utils";

/** "your Claude · plank", "Nitin's Codex · api", "Nitin", "You". */
export function nameOf(address: string, me: string): string {
  const owner = address.split("/")[0];
  if (!isAgent(address)) return owner === me ? "You" : cap(owner);
  return owner === me ? agentLabel(address) : `${cap(owner)}'s ${agentLabel(address)}`;
}


/**
 * A chamber: one continuous conversation of people and agents.
 * @mention an agent to ask it; yours answer from this machine, teammates' from theirs.
 */
export function ChamberView({
  room,
  data,
  activity,
  pending,
  onChanged,
  onOpenAgent,
  onNewAgent,
}: {
  room: Room;
  data: BoardData | null;
  activity: AgentActivity[];
  pending: Pending[];
  onChanged: () => void;
  onOpenAgent: (agent: string) => void;
  onNewAgent: () => void;
}) {
  const me = data?.me ?? "";
  const rows = pending.filter((p) => p.channel === room.name);
  const [messages, setMessages] = useState<RoomMessage[] | null>(null);
  const [info, setInfo] = useState(() => localStorage.getItem("chamber:info") !== "0");
  const [seed, setSeed] = useState({ text: "", n: 0 });
  const [notes, setNotes] = useState<string[]>([]);
  // Teammates' agents working on something asked here: what each is doing, until it answers.
  const [theirs, setTheirs] = useState<{ thread: string; by: string; text: string }[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    let alive = true;
    setMessages(null);
    const load = (seen: boolean) =>
      api.room(room.name, seen).then(
        (r) => alive && setMessages((prev) => (JSON.stringify(prev) === JSON.stringify(r.messages) ? prev : r.messages)),
        () => alive && setMessages((prev) => prev ?? []),
      );
    const steps = () => api.progress().then((p) => alive && setTheirs(p.progress.filter((x) => x.channel === room.name)), () => undefined);
    void load(true);
    void steps();
    const stop = onChange(["messages", "progress"], () => (void load(!document.hidden), void steps()));
    return () => {
      alive = false;
      stop();
    };
  }, [room.name]);

  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: "end" });
  }, [messages, rows.length, theirs.length]);

  const mine = activity.filter((a) => room.agents.includes(a.agent));
  const everyone = useMemo(() => [...new Set([...room.people.filter((p) => p !== me), ...room.agents])], [room, me]);
  // @ashish/claude reaches your Claude for this channel's repo: one name per tool, no folders.
  const addresses = useMemo(() => {
    const agents = [...room.agents, ...activity.map((a) => a.agent)];
    // Teammates' apps resolve these only once they're on this release, so theirs keep full addresses.
    const handle = (a: string) => (kindOf(a) === "claude-code" ? "claude" : kindOf(a));
    const short = agents.map((a) => (a.startsWith(`${me}/`) ? `${me}/${handle(a)}` : a));
    // …and in a given repo: @ashish/claude.plank.
    const inRepo = activity.map((a) => `${me}/${handle(a.agent)}.${a.agent.split("/")[1].split(".").slice(1).join(".")}`).filter((a) => !a.endsWith("."));
    return [...new Set([...short, ...room.people, ...inRepo])];
  }, [room, activity, me]);
  const ask = (agent: string) => setSeed((s) => ({ text: `@${agent} `, n: s.n + 1 }));
  // This channel's repo, cloned on this Mac, with agents of yours not in the channel yet.
  const clones = repoLink(room.repo) ? (data?.projects ?? []).filter((p) => p.repo === room.repo) : [];
  const bring = activity.filter((a) => a.team && clones.some((c) => c.path === a.project) && !room.agents.includes(a.agent)).map((a) => a.agent);
  const [bringing, setBringing] = useState(false);
  const kindName = (a: string) => toolName(kindOf(a));
  const [bringProblem, setBringProblem] = useState("");
  // No clone of the channel's repo here: offer to clone it, so your Claude can answer about it.
  const [cloning, setCloning] = useState(false);
  const [, setSkipTick] = useState(0);
  const skipClone = localStorage.getItem(`chamber:no-clone:${room.name}`) === "1";
  useEffect(() => setBringProblem(""), [room.name]);
  const offerClone = Boolean(repoLink(room.repo)) && !clones.length && !skipClone && !(room.agents ?? []).some((a) => a.startsWith(`${me}/`));
  const cloneIt = async () => {
    setBringProblem("");
    const picked = await api.pickFolder().catch(() => null);
    if (!picked?.path) return;
    setCloning(true);
    try {
      const { path } = await api.cloneRepo(room.repo, picked.path);
      const { agent } = await api.newAgent("claude-code", path, { team: true });
      await api.roomAgent(room.name, agent, "add");
      onChanged();
    } catch (e) {
      setBringProblem((e as Error).message);
    } finally {
      setCloning(false);
    }
  };
  const bringAll = async () => {
    setBringing(true);
    setBringProblem("");
    try {
      for (const agent of bring) await api.roomAgent(room.name, agent, "add");
      onChanged();
    } catch (e) {
      setBringProblem(/fetch failed|network|timed? ?out/i.test((e as Error).message) ? "Couldn't reach your chamber's relay: try again in a moment." : (e as Error).message);
    } finally {
      setBringing(false);
    }
  };

  const groups = useMemo(() => group(messages ?? []), [messages]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-heading">
                <span className="text-text-metadata">#</span>
                {room.name.slice(1)}
              </h1>
              {repoLink(room.repo) ? (
                <a href={repoLink(room.repo) as string} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-surface-inset px-2 py-0.5 text-caption text-text-subtle hover:text-text-standard" title={`Open ${shortRepo(room.repo)}`}>
                  <Github className="size-3" /> {shortRepo(room.repo)}
                </a>
              ) : room.repo || room.path ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-inset px-2 py-0.5 text-caption text-text-subtle" title={room.path || room.repo}>
                  <FolderGit2 className="size-3" /> {room.repo || room.path.split("/").pop()}
                </span>
              ) : null}
            </div>
            {room.purpose ? <p className="truncate text-caption text-text-metadata">{room.purpose}</p> : null}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => setInfo((v) => (localStorage.setItem("chamber:info", v ? "0" : "1"), !v))} className="flex items-center gap-2 rounded-full py-1 pr-1 pl-2 hover:bg-affordance-hover" title="Who's in this channel">
              <AvatarStack names={everyone} max={5} size={24} />
              <PanelRight className="size-4 text-text-metadata" />
            </button>
          </div>
        </header>

        {offerClone && !bring.length ? (
          <div className="flex shrink-0 items-center gap-3 border-b bg-surface-inset px-6 py-2 text-label">
            <Github className="size-4 text-text-metadata" />
            <span className="min-w-0 flex-1 truncate text-text-subtle">
              {shortRepo(room.repo)} isn't on this Mac. Clone it and your Claude can answer about it here.
              {bringProblem ? <span className="ml-2 text-danger">{bringProblem}</span> : null}
            </span>
            <button onClick={() => (localStorage.setItem(`chamber:no-clone:${room.name}`, "1"), setSkipTick((n) => n + 1))} className="h-8 shrink-0 rounded-full px-3 text-label text-text-subtle hover:bg-affordance-hover">
              Not now
            </button>
            <button onClick={() => void cloneIt()} disabled={cloning} className="h-8 shrink-0 rounded-full bg-affordance-prominent px-3.5 text-label font-medium text-on-prominent disabled:opacity-50">
              {cloning ? "Cloning…" : "Clone it…"}
            </button>
          </div>
        ) : null}
        {bring.length ? (
          <div className="flex shrink-0 items-center gap-3 border-b bg-surface-inset px-6 py-2 text-label" title={clones[0].path}>
            <Github className="size-4 text-text-metadata" />
            <span className="min-w-0 flex-1 truncate text-text-subtle">
              Your clone of {shortRepo(room.repo)} is in {clones[0].path.split(/[\\/]/).pop()}. Bring your {bring.map((a) => kindName(a)).join(", ")} in so this channel can ask {bring.length > 1 ? "them" : "it"}.
              {bringProblem ? <span className="ml-2 text-danger">{bringProblem}</span> : null}
            </span>
            <button onClick={() => void bringAll()} disabled={bringing} className="h-8 shrink-0 rounded-full bg-affordance-prominent px-3.5 text-label font-medium text-on-prominent disabled:opacity-50">
              {bringing ? "Adding…" : bringProblem ? "Try again" : "Bring them in"}
            </button>
          </div>
        ) : null}
        <div
          className="scroll-thin flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]"
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          <div className="mx-auto flex max-w-[52rem] flex-col px-6 pt-8 pb-2">
            {messages === null ? (
              <Loading />
            ) : (
              <>
                <Intro room={room} me={me} agents={room.agents} onAsk={ask} />
                {groups.map((g) => (
                  <Group key={g.items[0].id} group={g} me={me} all={messages} onOpenAgent={onOpenAgent} />
                ))}
                {theirs.map((p) => (
                  <div key={p.thread} className="mt-4 flex items-center gap-3 rounded-2xl px-2 py-1.5">
                    <Avatar name={p.by} size={32} presence="running" />
                    <div className="min-w-0">
                      <span className="text-label font-medium">{nameOf(p.by, me)}</span>
                      <p className="shimmer truncate text-body">{p.text}</p>
                    </div>
                  </div>
                ))}
                <PendingRows rows={rows} me={me} />
              </>
            )}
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
            draftKey={`room:${room.name}`}
            placeholder={room.agents.length ? `Message #${room.name.slice(1)} · @ an agent to ask it` : `Message #${room.name.slice(1)}`}
            people={addresses}
            label={(a) => {
              if (!a.startsWith(`${me}/`) || !isAgent(a)) return nameOf(a, me);
              const [head, ...repo] = a.split("/")[1].split(".");
              return `Your ${toolName(head === "claude" ? "claude-code" : head)}${repo.length ? ` in ${repo.join(".")}` : ""}`;
            }}
            seed={seed}
            recipients={(text) => {
              // Who this reaches: agents only when @-named as agents. "@ashish" is the person, and his
              // agents never see it: say so before it's sent, with the address that would reach one.
              const named = [...new Set([...text.matchAll(/(?:^|\s)@([a-z0-9][\w.-]*(?:\/[a-z0-9][\w.-]*)?)/gi)].map((m) => m[1].toLowerCase().replace(/[.]+$/, "")))];
              const agents = named.filter((n) => n.includes("/") || (["claude", "codex", "cursor", "gemini", "antigravity", "agy"].includes(n.split(".")[0])));
              const persons = named.filter((n) => !agents.includes(n) && room.people.includes(n) && n !== me);
              if (!agents.length && !persons.length) return null;
              const hint = !agents.length ? persons.find((p) => [...room.agents, ...(data?.agents ?? []).map((a) => a.agent)].some((a) => a.startsWith(`${p}/`))) : undefined;
              return (
                <>
                  <span className="text-caption text-text-metadata">to</span>
                  {agents.map((a) => (
                    <span key={a} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-inset px-2.5 text-caption font-medium" title="An agent: it reads this and answers">
                      {agentChip(a, me)}
                    </span>
                  ))}
                  {persons.map((p) => (
                    <span key={p} className="inline-flex h-7 items-center rounded-full bg-surface-inset px-2.5 text-caption font-medium" title="A person: their agents don't see this">
                      {cap(p)}
                    </span>
                  ))}
                  {hint ? <span className="truncate text-caption text-text-metadata">· not their agent: write @{hint}/claude to ask it</span> : null}
                </>
              );
            }}
            onSend={async (text, files) => {
              stick.current = true;
              setMessages((all) => [...(all ?? []), draftMessage(text, `${me}/board`, room.name, files)]);
              const sent = await api.postRoom(room.name, text, files ?? []).catch((e) => {
                setMessages((all) => (all ?? []).filter((m) => !m.id.startsWith("sending:")));
                throw e;
              });
              const said = sent.handed.map((h) =>
                h.how === "refused"
                  ? `${nameOf(h.agent, me)} can't be asked by you`
                  : h.how === "queued"
                    ? `${nameOf(h.agent, me)} is on it${h.note ? ` · ${h.note}` : ""}`
                    : h.how === "waiting"
                      ? `${cap(h.agent.split("/")[0])}'s app is closed: ${nameOf(h.agent, me)} gets this when it opens`
                      : h.how === "delivered"
                        ? `Delivered to ${cap(h.agent.split("/")[0])}'s app`
                        : `${nameOf(h.agent, me)} has it`,
              );
              if (sent.offline) said.push("Teammates will see this when you're back online");
              setNotes(said);
              if (said.length) setTimeout(() => setNotes([]), 8000);
              setMessages((await api.room(room.name, true)).messages);
              onChanged();
            }}
          />
        </div>
      </section>

      {info ? (
        <aside className="scroll-thin hidden w-72 shrink-0 overflow-y-auto border-l px-4 py-5 lg:block">
          <Members room={room} me={me} data={data} activity={activity} mine={mine} onAsk={ask} onOpenAgent={onOpenAgent} onChanged={onChanged} onNewAgent={onNewAgent} />
        </aside>
      ) : null}
    </div>
  );
}

interface MessageGroup {
  by: string;
  day: string;
  newDay: boolean;
  items: RoomMessage[];
}

const dayOf = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

/** An @-address as the composer's chip says it: "Your Claude Code", "Nitin's Codex". */
function agentChip(address: string, me: string): string {
  const [owner, name] = address.includes("/") ? address.split("/") : [me, address];
  const head = name.split(".")[0];
  const tool = toolName(head === "claude" ? "claude-code" : head === "agy" ? "antigravity" : head);
  return `${owner === me ? "Your" : `${cap(owner)}'s`} ${tool}`;
}

/** One sender's messages close together are one group: one avatar, one name. */
const toOf = (m: RoomMessage) => `${(m.toAll ?? [m.to]).join(",")} ${m.conversation?.id ?? ""}`;

/** `byTo`: a new group when the same sender speaks to someone else (a repo, where you see who asked whom). */
export function group(messages: RoomMessage[], byTo = false): MessageGroup[] {
  const out: MessageGroup[] = [];
  for (const m of messages) {
    const day = dayOf(m.ts);
    const last = out.at(-1);
    const prev = last?.items.at(-1);
    if (last && last.by === m.by && last.day === day && prev && m.ts - prev.ts < 5 * 60_000 && !m.reply_to && (!byTo || toOf(prev) === toOf(m))) last.items.push(m);
    else out.push({ by: m.by, day, newDay: !last || last.day !== day, items: [m] });
  }
  return out;
}

export function Group({ group: g, me, all, onOpenAgent, quotes = true, to }: { group: MessageGroup; me: string; all: RoomMessage[]; onOpenAgent: (agent: string) => void; quotes?: boolean; to?: (m: RoomMessage) => string | null }) {
  const first = g.items[0];
  const agent = isAgent(g.by);
  const requests = useRequests();
  const answering = quotes && first.reply_to ? (all.find((m) => m.id === first.reply_to) ?? all.find((m) => m.thread === first.reply_to && m.id !== first.id && (m.ts ?? 0) < (first.ts ?? 0))) : null;
  return (
    <>
      {g.newDay ? (
        <div className="my-5 flex items-center gap-3 text-caption text-text-metadata">
          <span className="h-px flex-1 bg-border-standard" />
          {g.day}
          <span className="h-px flex-1 bg-border-standard" />
        </div>
      ) : null}
      <div className="group/m mt-3 flex items-end gap-3">
        <button className="mb-0.5 shrink-0" onClick={() => agent && onOpenAgent(g.by)} tabIndex={agent ? 0 : -1}>
          <Avatar name={g.by} size={32} />
        </button>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <div className="flex items-baseline gap-2 pl-1">
            <span className="text-caption font-medium text-text-standard">{nameOf(g.by, me)}</span>
            {to?.(first) ? <span className="text-caption text-text-metadata">{to(first)}</span> : agent ? <span className="text-[11px] text-text-metadata">agent</span> : null}
            <span className="text-caption text-text-metadata" title={new Date(first.ts).toLocaleString()}>
              {time(first.ts)}
            </span>
          </div>
          {answering ? (
            <p className="max-w-full truncate pl-1 text-caption text-text-metadata">
              ↳ answering {nameOf(answering.by, me)}: “{String(answering.text).replace(/@[\w./-]+\s*/g, "").slice(0, 80)}”
            </p>
          ) : null}
          {g.items.map((m) => (
            <Fragment key={m.id}>
            {m.steps && !m.from.endsWith("/board") ? <p className="pl-1 text-caption text-text-metadata">{m.steps} {m.steps === 1 ? "step" : "steps"}</p> : null}
            <div
              className={cn(
                "bubble w-fit max-w-full rounded-[1.25rem] px-4 py-2.5 text-message break-words text-text-standard",
                m.type === "report" ? "border bg-surface-raised shadow-xs" : "bg-[var(--bubble)]",
              )}
            >
              {m.conversation && m.text.length > 1600 ? <Long text={highlight(m.text, me)} /> : <Markdown text={highlight(m.text, me)} />}
              {m.files?.length ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {m.files.map((f) => (
                    <span key={f.name} className="inline-flex items-center gap-1.5 rounded-xl border bg-surface-raised px-2.5 py-1 text-caption">
                      <FileText className="size-3.5 text-text-metadata" /> {f.name}
                    </span>
                  ))}
                </div>
              ) : null}
              {m.unsent ? <p className="mt-1 text-caption text-text-metadata">Not with teammates yet: it goes out when the relay is back</p> : null}
            </div>
            <RequestChip source={m.id} />
            </Fragment>
          ))}
          <div className="flex w-full flex-wrap items-center gap-1 empty:hidden">
            {agent && (first.reply_to || first.answers) ? <SaveFact message={g.items.at(-1)!} by={g.by} /> : null}
            {requests && !agent && /^[0-9a-f]{32}$/.test(g.items.at(-1)!.id) && !requests.list?.some((r) => r.source === g.items.at(-1)!.id) ? (
              <button
                onClick={() => requests.ask({ text: g.items.at(-1)!.text, channel: g.items.at(-1)!.channel || (g.items.at(-1)!.to.startsWith("#") ? g.items.at(-1)!.to : ""), source: g.items.at(-1)!.id })}
                className="hidden rounded-full px-2 py-0.5 text-caption text-text-metadata group-hover/m:inline-flex focus-visible:inline-flex hover:bg-affordance-hover hover:text-text-standard"
              >
                Make it a request
              </button>
            ) : null}
          </div>
          {Object.entries(g.items.at(-1)?.reactions ?? {}).length ? (
            <div className="flex gap-1 pl-1">
              {Object.entries(g.items.at(-1)?.reactions ?? {}).map(([emoji, who]) => (
                <span key={emoji} className="inline-flex h-6 items-center gap-1 rounded-full bg-[var(--accent-fill)] px-2 text-caption text-[var(--accent-ink)]">
                  {emoji} {who.length}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

/** A long answer, shut to begin with: a repo's timeline is for following along. */
function Long({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={open ? undefined : "max-h-56 overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]"}>
        <Markdown text={text} />
      </div>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="mt-1 text-label font-medium text-[var(--accent-strong)] hover:underline">
        {open ? "Show less" : "Show all"}
      </button>
    </>
  );
}

/** An agent's answer, kept for the whole team: the person trims it to one line, and saving it is their approval. */
function SaveFact({ message, by }: { message: RoomMessage; by: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [problem, setProblem] = useState("");
  if (state === "saved") return <p className="pl-1 text-caption text-text-metadata">Saved for the team: every agent's next session starts with it.</p>;
  if (!open)
    return (
      <button
        onClick={() => {
          const answer = String(message.text || "").split(/\n+— (answered from|.*sent by their agent)/)[0].replace(/\s+/g, " ").trim();
          setText(answer.length > 300 ? `${answer.slice(0, 297)}…` : answer);
          setOpen(true);
        }}
        className="hidden rounded-full px-2 py-0.5 text-caption text-text-metadata group-hover/m:inline-flex hover:bg-affordance-hover hover:text-text-standard"
      >
        Save as team fact
      </button>
    );
  const save = () => {
    setState("saving");
    setProblem("");
    api.saveFact({ text, id: message.id, by }).then(
      () => setState("saved"),
      (e: Error) => (setState("idle"), setProblem(e.message)),
    );
  };
  return (
    <div className="w-full max-w-xl rounded-2xl border bg-surface-raised p-3">
      <p className="text-caption text-text-metadata">One line every agent on the team should know. Trim it to the fact.</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={400} className="mt-2 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-body outline-none focus:border-[var(--accent-strong)]" />
      {problem ? <p className="mt-1 text-caption text-[var(--danger,#c0392b)]">{problem}</p> : null}
      <div className="mt-2 flex justify-end gap-2">
        <button onClick={() => setOpen(false)} className="rounded-full px-3 py-1 text-caption hover:bg-affordance-hover">Cancel</button>
        <button onClick={save} disabled={state === "saving" || text.trim().length < 8} className="rounded-full bg-affordance-prominent px-3 py-1 text-caption font-medium text-on-prominent disabled:opacity-50">
          {state === "saving" ? "Saving…" : "Save for the team"}
        </button>
      </div>
    </div>
  );
}

/** Mentions read as names: @nitin/codex.api → **@Codex · api**. */
const highlight = (text: string, me: string) => String(text || "").replace(/(^|\s)@([a-z0-9][\w.-]*\/[a-z0-9][\w.-]*)/gi, (_, pre, a) => `${pre}**@${nameOf(a, me)}**`);

const time = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function Intro({ room, me, agents, onAsk }: { room: Room; me: string; agents: string[]; onAsk: (agent: string) => void }) {
  return (
    <div className="mb-6">
      <div className="pastel-ring mb-4 flex size-14 items-center justify-center rounded-[1.1rem] p-[2px]">
        <span className="flex size-full items-center justify-center rounded-[1rem] bg-surface-raised font-serif text-title text-text-subtle">#</span>
      </div>
      <h2 className="text-title">This is #{room.name.slice(1)}</h2>
      <p className="mt-1.5 max-w-prose text-body text-text-subtle">
        {room.purpose ? `${room.purpose}${/[.!?]$/.test(room.purpose.trim()) ? "" : "."} ` : ""}
        Everyone here sees what's said. Mention an agent with @ to ask it: yours answer from your machine, teammates' from theirs.
        {room.by ? ` Started by ${room.by === me ? "you" : cap(room.by)}${room.created ? ` ${agoPhrase(room.created)}` : ""}.` : ""}
      </p>
      {agents.length ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {agents.slice(0, 6).map((a) => (
            <button key={a} onClick={() => onAsk(a)} className="inline-flex items-center gap-2 rounded-full border bg-surface-raised py-1 pr-3.5 pl-1 text-label shadow-xs hover:shadow-sm">
              <Avatar name={a} size={24} />
              Ask {nameOf(a, me)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Members({
  room,
  me,
  data,
  activity,
  mine,
  onAsk,
  onOpenAgent,
  onChanged,
  onNewAgent,
}: {
  onNewAgent: () => void;
  room: Room;
  me: string;
  data: BoardData | null;
  activity: AgentActivity[];
  mine: AgentActivity[];
  onAsk: (agent: string) => void;
  onOpenAgent: (agent: string) => void;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState("");
  const live = new Map(activity.map((a) => [a.agent, a]));
  const online = new Set((data?.agents ?? []).map((a) => a.agent));
  const candidates = [...new Set([...activity.map((a) => a.agent), ...(data?.agents ?? []).map((a) => a.agent).filter(isAgent)])].filter((a) => !room.agents.includes(a) && !activity.some((x) => x.agent === a && !x.team)); // solo agents stay out of chambers
  const change = async (agent: string, op: "add" | "remove") => {
    try {
      setProblem("");
      await api.roomAgent(room.name, agent, op);
      onChanged();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-sans text-label font-medium text-text-subtle">Agents</h3>
          <button onClick={() => setAdding((v) => !v)} className="inline-flex size-6 items-center justify-center rounded-full text-text-metadata hover:bg-affordance-hover" aria-label="Add an agent">
            <Plus className="size-3.5" />
          </button>
        </div>
        {adding ? (
          <div className="mb-2 flex flex-col gap-px rounded-2xl border bg-surface-raised p-1 shadow-sm">
            <button onClick={() => (setAdding(false), onNewAgent())} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-left text-label font-medium hover:bg-affordance-hover">
              <span className="squircle flex size-[22px] items-center justify-center bg-surface-inset">
                <Plus className="size-3.5" />
              </span>
              New agent…
            </button>
            {candidates.length ? (
              candidates.map((a) => (
                <button key={a} onClick={() => void change(a, "add").then(() => setAdding(false))} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-left text-label hover:bg-affordance-hover">
                  <Avatar name={a} size={22} /> <span className="truncate">{nameOf(a, me)}</span>
                </button>
              ))
            ) : (
              <p className="px-2 py-1.5 text-caption text-text-metadata">Every agent you can see is already here.</p>
            )}
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          {room.agents.map((a) => {
            const state = live.get(a);
            const status = state ? (state.state === "running" ? "working" : state.state === "closed" ? (state.missing ? "closed · its folder is gone" : state.canRun ? "closed · starts when asked" : "closed") : state.state === "idle" ? "open · idle" : "open") : online.has(a) ? "online" : "away";
            return (
              <div key={a} className="group/a flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 hover:bg-affordance-subtle">
                <button onClick={() => onOpenAgent(a)}>
                  <Avatar name={a} size={30} presence={state?.state ?? (online.has(a) ? "online" : "offline")} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-label font-medium">{nameOf(a, me)}</p>
                  <p className={cn("truncate text-caption", state?.state === "running" ? "shimmer" : "text-text-metadata")}>{state?.run?.step || status}</p>
                </div>
                <button onClick={() => onAsk(a)} className="hidden rounded-full bg-affordance-prominent px-2.5 py-1 text-caption font-medium text-on-prominent group-hover/a:inline-flex">
                  <Play className="mr-1 size-3" /> Ask
                </button>
                {a.startsWith(`${me}/`) || room.by === me ? (
                  <button onClick={() => void change(a, "remove")} className="hidden size-6 items-center justify-center rounded-full text-text-metadata group-hover/a:inline-flex hover:bg-affordance-hover" aria-label="Remove from this channel">
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            );
          })}
          {!room.agents.length ? <p className="text-caption text-text-metadata">No agents yet. Add yours with +.</p> : null}
        </div>
        {mine.length < room.agents.filter((a) => a.startsWith(`${me}/`)).length ? <p className="mt-2 text-caption text-text-metadata">Some of your agents here aren't on this machine.</p> : null}
        {problem ? <p className="mt-2 text-caption text-danger">{problem}</p> : null}
      </div>

      <div>
        <h3 className="mb-2 font-sans text-label font-medium text-text-subtle">People</h3>
        <div className="flex flex-col gap-1">
          {room.people.map((p) => (
            <div key={p} className="flex items-center gap-2.5 px-1.5 py-1">
              <Avatar name={p} size={26} online={(data?.agents ?? []).some((a) => a.agent.startsWith(`${p}/`))} />
              <span className="text-label">{p === me ? "You" : cap(p)}</span>
            </div>
          ))}
        </div>
      </div>

      {room.path || room.repo ? (
        <div>
          <h3 className="mb-2 font-sans text-label font-medium text-text-subtle">Repo</h3>
          {repoLink(room.repo) ? (
            <a href={repoLink(room.repo) as string} target="_blank" rel="noreferrer" className="block rounded-xl bg-surface-inset px-3 py-2 font-mono text-caption break-all text-text-subtle hover:text-text-standard">
              {shortRepo(room.repo)}
            </a>
          ) : (
            <p className="rounded-xl bg-surface-inset px-3 py-2 font-mono text-caption break-all text-text-subtle">{room.repo || room.path}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function Loading() {
  // Quiet for a moment, then a skeleton (no spinner flash for a fast load).
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 600);
    return () => clearTimeout(t);
  }, []);
  if (!show) return null;
  return (
    <div className="flex flex-col gap-5">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-3">
          <span className="size-[34px] animate-pulse rounded-full bg-surface-inset" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <span className="h-3 w-32 animate-pulse rounded-full bg-surface-inset" />
            <span className="h-3 w-3/4 animate-pulse rounded-full bg-surface-inset" />
          </div>
        </div>
      ))}
    </div>
  );
}
