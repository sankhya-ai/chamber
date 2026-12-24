import { ArrowLeft, Bot, Check, ExternalLink, Inbox, Loader2, MessageCircle } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { Loading, nameOf } from "@/components/ChamberView";
import { Markdown } from "@/components/Markdown";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, type AgentActivity } from "@/lib/api";
import { ago, agoPhrase, type View } from "@/lib/board";
import { agentLabel, cap } from "@/lib/look";
import { actions, person, PILL, SAID, standing, titleFrom, type Action, type RequestStatus, type RequestStep, type TeamRequest } from "@/lib/requests";
import { cn } from "@/lib/utils";

/** What a new request starts from: a message, a channel, or nothing. */
export interface Seed {
  text?: string;
  channel?: string;
  source?: string;
}

interface Ctx {
  list: TeamRequest[] | null;
  problem: string;
  me: string;
  people: string[];
  agents: AgentActivity[];
  reload: () => Promise<void>;
  onView: (view: View) => void;
  ask: (seed?: Seed) => void;
}
const RequestsContext = createContext<Ctx | null>(null);
export const RequestsProvider = RequestsContext.Provider;
export const useRequests = () => useContext(RequestsContext);

const TONE: Record<RequestStatus, string> = {
  new: "bg-surface-inset text-text-subtle",
  working: "bg-[var(--pastel-sky)] text-[var(--ink-sky)]",
  blocked: "bg-[var(--pastel-peach)] text-[var(--ink-peach)]",
  review: "bg-[var(--accent-fill)] text-[var(--accent-ink)]",
  done: "bg-[var(--pastel-mint)] text-[var(--ink-mint)]",
  declined: "bg-surface-inset text-text-subtle",
  dropped: "bg-surface-inset text-text-metadata",
};

export const Pill = ({ status }: { status: RequestStatus }) => <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium ${TONE[status]}`}>{PILL[status]}</span>;

const btn = "inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-label disabled:opacity-50";
const primary = `${btn} bg-affordance-prominent font-medium text-on-prominent`;
const quiet = `${btn} text-text-subtle hover:bg-affordance-hover`;

/** The steps you can take on a request; a step that needs words opens a box for them. */
export function Actions({ r, small = false }: { r: TeamRequest; small?: boolean }) {
  const ctx = useRequests();
  const [open, setOpen] = useState<Action | null>(null);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");
  if (!ctx) return null;
  const all = actions(r, ctx.me);
  // On a card: what moves it on. Dropping it or giving it back is on its page.
  const shown = small ? all.filter((a) => !["drop", "release", "block"].includes(a.step)) : all;
  const canGive = all.some((a) => a.step === "take");
  const go = (step: RequestStep, more: { text?: string; link?: string; agent?: string } = {}) => {
    setBusy(true);
    setProblem("");
    setNote("");
    api
      .stepRequest(r.id, step, more)
      .then(async (done) => {
        setNote(done.note);
        setOpen(null);
        await ctx.reload();
      })
      .catch(async (e: Error) => {
        setProblem(e.message);
        await ctx.reload();
      })
      .finally(() => setBusy(false));
  };
  const start = (a: Action) => {
    setProblem("");
    if (!a.ask) return go(a.step);
    // Your agent already said what it did: start from its words.
    setText(a.step === "finish" ? (r.run?.said?.text ?? "") : "");
    setLink(a.step === "finish" ? r.link : "");
    setOpen(a);
  };
  if (!shown.length && !problem) return null;
  return (
    <div className="mt-3" onClick={(e) => e.stopPropagation()}>
      {open ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go(open.step, { text, link });
          }}
        >
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(2, text.split("\n").length))} placeholder={open.ask} aria-label={open.ask} className="w-full resize-y rounded-2xl border bg-surface-base px-4 py-2.5 text-body outline-none placeholder:text-text-metadata focus:border-border-strong" />
          {open.step === "finish" ? (
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link to see it: a pull request or preview (optional)" aria-label="Link" className="mt-2 h-10 w-full rounded-full border bg-surface-base px-4 text-body outline-none placeholder:text-text-metadata focus:border-border-strong" />
          ) : null}
          <div className="mt-2 flex justify-end gap-1.5">
            <button type="button" onClick={() => setOpen(null)} className={quiet}>Cancel</button>
            <button type="submit" disabled={busy || !text.trim()} className={primary}>{busy ? "Saving…" : open.label}</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {canGive ? <GiveToAgent agents={ctx.agents} busy={busy} onGive={(agent) => go("take", { agent })} /> : null}
          {shown.map((a, i) => (
            <button key={a.step} type="button" disabled={busy} onClick={() => start(a)} className={i === 0 && !canGive ? primary : quiet}>
              {a.step === "accept" ? <Check className="size-3.5" /> : null}
              {a.label}
            </button>
          ))}
        </div>
      )}
      {problem ? <p role="alert" className="mt-2 text-caption text-danger">{problem}</p> : null}
      {note ? <p className="mt-2 text-caption text-text-metadata">{note}</p> : null}
    </div>
  );
}

const folder = (path: string | null) => (path ?? "").split(/[\\/]/).pop() || "no folder";

function GiveToAgent({ agents, busy, onGive }: { agents: AgentActivity[]; busy: boolean; onGive: (agent: string) => void }) {
  const able = agents.filter((a) => !a.missing && (a.open || a.canRun)).sort((a, b) => b.lastActive - a.lastActive);
  if (!able.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={busy} className={primary}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Bot className="size-3.5" />} Give it to my agent
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
        {able.map((a) => (
          <DropdownMenuItem key={a.agent} onSelect={() => onGive(a.agent)} className="gap-2.5">
            <Avatar name={a.agent} size={24} />
            <span className="min-w-0">
              <span className="block truncate text-label">{agentLabel(a.agent)}</span>
              <span className="block truncate text-caption text-text-metadata">works in {folder(a.project)}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The last thing someone said about it that you'd want before acting. */
function Word({ r, me }: { r: TeamRequest; me: string }) {
  if (r.status === "working" && r.run?.said) return <p className="mt-1 line-clamp-3 text-body text-text-subtle">{r.run.said.text}</p>;
  if (r.status === "review" || r.status === "done") return r.result ? <p className="mt-1 line-clamp-3 text-body text-text-subtle">{r.result}</p> : null;
  const step = { blocked: "block", declined: "decline", new: "return" }[r.status as string];
  const e = [...r.events].reverse().find((x) => x.text && (x.step === step || (r.status === "new" && x.step === "answer")));
  return e ? <p className="mt-1 line-clamp-3 text-body text-text-subtle"><span className="text-text-metadata">{nameOf(e.by, me)}:</span> {e.text}</p> : null;
}

export const SeeIt = ({ link }: { link: string }) =>
  link ? (
    <a href={link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="mt-2 inline-flex items-center gap-1.5 text-label font-medium text-[var(--accent-strong)] hover:underline">
      <ExternalLink className="size-3.5" /> {/github\.com\/.+\/pull\/\d+/.test(link) ? `Pull request #${/pull\/(\d+)/.exec(link)![1]}` : "See it"}
    </a>
  ) : null;

/** Something waiting on you: enough to decide, and the buttons to do it. */
export function NeedsCard({ r }: { r: TeamRequest }) {
  const ctx = useRequests()!;
  return (
    <article className="rounded-3xl border bg-surface-raised p-5">
      <div className="flex items-start gap-3">
        <Avatar name={r.status === "new" ? person(r.by) : (r.status === "working" && r.agent) || r.to || person(r.by)} size={32} />
        <div className="min-w-0 flex-1">
          <p className="text-caption text-text-metadata">
            {standing(r, ctx.me, (a) => nameOf(a, ctx.me))} · {agoPhrase(r.updated)}
          </p>
          <button type="button" onClick={() => ctx.onView({ kind: "request", id: r.id })} className="mt-0.5 block max-w-full text-left text-message font-medium break-words hover:underline">
            {r.title}
          </button>
          <Word r={r} me={ctx.me} />
          <SeeIt link={r.link} />
          <Actions r={r} small />
        </div>
        {r.status === "new" || r.status === "working" ? null : <Pill status={r.status} />}
      </div>
    </article>
  );
}

/** One line in In progress or Shipped. */
export function RequestRow({ r }: { r: TeamRequest }) {
  const ctx = useRequests()!;
  return (
    <button type="button" onClick={() => ctx.onView({ kind: "request", id: r.id })} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-affordance-subtle">
      <Avatar name={r.agent || r.to || person(r.by)} size={32} presence={r.run?.busy ? "running" : undefined} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body">{r.title}</span>
        <span className="block truncate text-caption text-text-metadata">
          {r.status === "done" && r.result ? r.result.replace(/\s+/g, " ") : standing(r, ctx.me, (a) => nameOf(a, ctx.me))}
        </span>
      </span>
      <Pill status={r.status} />
      <span className="w-8 shrink-0 text-right text-caption text-text-metadata">{ago(r.updated)}</span>
    </button>
  );
}

/** Under a message that became a request: where that stands. */
export function RequestChip({ source }: { source: string }) {
  const ctx = useRequests();
  const r = ctx?.list?.find((x) => x.source === source);
  if (!ctx || !r) return null;
  return (
    <button type="button" onClick={() => ctx.onView({ kind: "request", id: r.id })} className="inline-flex max-w-full items-center gap-2 rounded-full border bg-surface-raised py-1 pr-3 pl-1 text-caption hover:bg-affordance-hover">
      <Pill status={r.status} />
      <span className="truncate text-text-subtle">{standing(r, ctx.me, (a) => nameOf(a, ctx.me))}</span>
    </button>
  );
}

/** One request: what was asked, what came back, everything said on the way. */
export function RequestView({ id }: { id: string }) {
  const ctx = useRequests()!;
  const r = ctx.list?.find((x) => x.id === id);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const back = (
    <button type="button" onClick={() => ctx.onView({ kind: "activity" })} className="-ml-2 inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-label text-text-subtle hover:bg-affordance-hover">
      <ArrowLeft className="size-4" /> Home
    </button>
  );
  if (!r)
    return (
      <div className="mx-auto w-full max-w-3xl px-8 pt-8">
        {back}
        <div className="mt-8">{ctx.list || ctx.problem ? <p className="text-body text-text-subtle">{ctx.problem || "That request isn't here any more."}</p> : <Loading />}</div>
      </div>
    );
  const say = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    api
      .stepRequest(r.id, "comment", { text: comment })
      .then(() => (setComment(""), ctx.reload()))
      .catch((x: Error) => setProblem(x.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="scroll-thin flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 pt-8 pb-16">
        {back}
        <div className="mt-6 flex items-center gap-2.5">
          <Pill status={r.status} />
          <span className="text-caption text-text-metadata">{standing(r, ctx.me, (a) => nameOf(a, ctx.me))}</span>
        </div>
        <h1 className="mt-3 text-title break-words">{r.title}</h1>
        <p className="mt-1.5 text-caption text-text-metadata">
          {nameOf(r.by, ctx.me)} asked {!r.to ? "anyone" : r.to === ctx.me ? "you" : cap(r.to)} {agoPhrase(r.created)}
          {r.channel ? (
            <>
              {" in "}
              <button type="button" onClick={() => ctx.onView({ kind: "room", name: r.channel })} className="hover:underline">{r.channel}</button>
            </>
          ) : null}
        </p>
        {r.details && (titleFrom(r.details) !== r.title || r.details.trim().includes("\n")) ? <div className="mt-5 text-body break-words"><Markdown text={r.details} /></div> : null}

        {r.result ? (
          <div className="mt-6 rounded-3xl bg-surface-inset px-5 py-4">
            <p className="text-label font-medium">What was done</p>
            <div className="mt-1 text-body break-words"><Markdown text={r.result} /></div>
            <SeeIt link={r.link} />
          </div>
        ) : null}

        {r.run ? (
          <button type="button" onClick={() => ctx.onView({ kind: "chat", id: r.run!.thread })} className="mt-6 flex w-full items-start gap-3 rounded-3xl border bg-surface-raised px-5 py-4 text-left hover:bg-affordance-subtle">
            <Avatar name={r.agent} size={28} presence={r.run.busy ? "running" : undefined} />
            <span className="min-w-0 flex-1">
              <span className="block text-label font-medium">{nameOf(r.agent, ctx.me)}</span>
              {r.run.busy ? <span className="shimmer block text-body">Working on it…</span> : <span className="line-clamp-4 text-body text-text-subtle">{r.run.said?.text || "Hasn't answered yet."}</span>}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-caption text-text-metadata"><MessageCircle className="size-3.5" /> Open chat</span>
          </button>
        ) : null}

        <Actions r={r} />

        <h2 className="mt-10 mb-3 font-sans text-label font-medium text-text-subtle">What happened</h2>
        <ol className="flex flex-col gap-3">
          {r.events.map((e, i) => (
            <li key={i} className="flex items-start gap-3">
              <Avatar name={e.by.endsWith("/board") ? person(e.by) : e.by} size={24} />
              <div className="min-w-0 flex-1">
                <p className="text-label">
                  <span className="font-medium">{nameOf(e.by, ctx.me)}</span> <span className="text-text-subtle">{e.agent ? `gave it to ${nameOf(e.agent, ctx.me)}` : (SAID[e.step] ?? e.step)}</span> <span className="text-caption text-text-metadata" title={new Date(e.ts).toLocaleString()}>{agoPhrase(e.ts)}</span>
                </p>
                {e.text ? <p className="mt-0.5 text-body break-words whitespace-pre-wrap text-text-subtle">{e.text}</p> : null}
              </div>
            </li>
          ))}
        </ol>
        <form onSubmit={say} className="mt-6 flex gap-2">
          <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment" aria-label="Add a comment" className="h-10 min-w-0 flex-1 rounded-full border bg-surface-raised px-4 text-body outline-none placeholder:text-text-metadata focus:border-border-strong" />
          <button type="submit" disabled={busy || !comment.trim()} className={`${primary} min-h-10`}>Comment</button>
        </form>
        {problem ? <p role="alert" className="mt-2 text-caption text-danger">{problem}</p> : null}
      </div>
    </div>
  );
}

/** Ask for something: say it, choose who it's for. */
export function AskDialog({ seed, onClose }: { seed: Seed | null; onClose: () => void }) {
  const ctx = useRequests()!;
  const [text, setText] = useState("");
  const [to, setTo] = useState(""); // "" anyone, "@nitin", or an agent of yours
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!seed) return;
    setText(seed.text ? titleFrom(seed.text) : "");
    setProblem("");
    const named = [...(seed.text ?? "").matchAll(/(?:^|\s)@([a-z0-9][\w-]*)(?=[\s,.:;!?]|$)/gi)].map((m) => m[1].toLowerCase()).find((n) => ctx.people.includes(n));
    setTo(named ? `@${named}` : ctx.people.length ? "" : (able[0]?.agent ?? `@${ctx.me}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);
  const able = useMemo(() => ctx.agents.filter((a) => !a.missing && (a.open || a.canRun)).sort((a, b) => b.lastActive - a.lastActive), [ctx.agents]);
  const original = (seed?.text ?? "").trim();
  const send = () => {
    setBusy(true);
    setProblem("");
    const agent = to.includes("/") ? to : "";
    api
      .askRequest({ title: text, details: original && (titleFrom(original) !== text.trim() || original.includes("\n")) ? original : "", to: agent ? "" : to, agent, channel: seed?.channel, source: seed?.source })
      .then(async ({ request }) => {
        await ctx.reload();
        onClose();
        if (!seed?.source) ctx.onView({ kind: "request", id: request.id });
      })
      .catch(async (e: Error) => {
        setProblem(e.message);
        await ctx.reload();
      })
      .finally(() => setBusy(false));
  };
  const choice = (value: string, children: React.ReactNode) => (
    <button key={value} type="button" role="radio" aria-checked={to === value} onClick={() => setTo(value)} className={cn("inline-flex h-9 max-w-full items-center gap-2 rounded-full border pr-3.5 pl-1.5 text-label hover:bg-affordance-hover", to === value && "border-[var(--accent-strong)] bg-affordance-selected font-medium")}>
      {children}
    </button>
  );
  return (
    <Dialog open={Boolean(seed)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg gap-0 rounded-[1.75rem] p-7">
        <DialogTitle className="font-serif text-title">New request</DialogTitle>
        <DialogDescription className="mt-1 text-body text-text-subtle">
          {ctx.people.length ? "They take it when they're ready. The result comes back to you to check. Everyone in the chamber can see it." : "Your agent starts on it now. The result comes back to you to check."}
        </DialogDescription>
        <textarea
          autoFocus
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim() && !busy && (e.preventDefault(), send())}
          placeholder="What do you need?"
          aria-label="What do you need?"
          className="mt-5 max-h-60 w-full resize-none rounded-2xl border bg-surface-raised px-4 py-3 text-message outline-none [field-sizing:content] placeholder:text-text-metadata focus:border-border-strong"
        />
        {original && (titleFrom(original) !== text.trim() || original.includes("\n")) ? <p className="mt-2 line-clamp-2 text-caption text-text-metadata">With the whole message: “{original}”</p> : null}
        <p id="request-for" className="mt-5 mb-2 text-label font-medium">Who is it for?</p>
        <div role="radiogroup" aria-labelledby="request-for" className="scroll-thin flex max-h-52 flex-wrap gap-1.5 overflow-y-auto">
          {ctx.people.length ? (
            choice("", <><span className="flex size-6 items-center justify-center rounded-full bg-surface-inset"><Inbox className="size-3.5" /></span> Anyone</>)
          ) : null}
          {ctx.people.map((p) => choice(`@${p}`, <><Avatar name={p} size={24} /> {cap(p)}</>))}
          {choice(`@${ctx.me}`, <><Avatar name={ctx.me} size={24} /> Me</>)}
          {able.map((a) => choice(a.agent, <><Avatar name={a.agent} size={24} /> <span className="truncate">{agentLabel(a.agent)}</span></>))}
        </div>
        {to.includes("/") ? <p className="mt-2 text-caption text-text-metadata">Your agent starts now, in {folder(able.find((a) => a.agent === to)?.project ?? null)}.</p> : null}
        {problem ? <p role="alert" className="mt-3 text-caption text-danger">{problem}</p> : null}
        <div className="mt-6 flex justify-end gap-1.5">
          <button type="button" onClick={onClose} className={quiet}>Cancel</button>
          <button type="button" onClick={send} disabled={busy || !text.trim()} className={primary}>{busy ? "Asking…" : "Ask"}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
