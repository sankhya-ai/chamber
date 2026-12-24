import { CheckCircle2, CircleAlert, CornerDownRight, Loader2, MessageCircle, Plus, Shield, ShieldOff } from "lucide-react";
import { useEffect, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { Loading, nameOf } from "@/components/ChamberView";
import { GetStarted } from "@/components/GetStarted";
import { NeedsCard, RequestRow, useRequests } from "@/components/Requests";
import { api, type AgentActivity, type FeedItem, type WorkFolder } from "@/lib/api";
import { ago, people, type BoardData, type View } from "@/lib/board";
import { agentLabel, cap } from "@/lib/look";
import { onChange } from "@/lib/live";
import { waitingToJoin } from "@/components/RelayBanner";
import { sections } from "@/lib/requests";
import { cn } from "@/lib/utils";

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

/** Home: what needs you, what's in progress, what shipped; and under it, what your agents did. */
export function ActivityView({ data, pendingGates, activity, folders, onView, onGates, onChanged, onInvite }: { data: BoardData | null; pendingGates: number; activity: AgentActivity[] | null; folders: WorkFolder[] | null; onView: (view: View) => void; onGates: () => void; onChanged: () => void; onInvite?: () => void }) {
  const me = data?.me ?? "";
  const requests = useRequests()!;
  const { needs, going, shipped } = sections(requests.list ?? []);
  const [allShipped, setAllShipped] = useState(false);
  const [allFeed, setAllFeed] = useState(false);
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [week, setWeek] = useState("");
  const [friday, setFriday] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api.feed().then(
        (r) => {
          if (!alive) return;
          setItems((prev) => (JSON.stringify(prev) === JSON.stringify(r.items) ? prev : r.items));
          setWeek(r.week ?? "");
          setFriday(Boolean(r.friday));
        },
        () => alive && setItems((p) => p ?? []),
      );
    void load();
    const stop = onChange(["messages", "activity", "desks"], () => void load());
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const open = (item: FeedItem) => {
    if (item.channel) onView({ kind: "room", name: item.channel });
    else if (item.thread) onView({ kind: "chat", id: item.thread });
    else if (item.agent) onView({ kind: "agent", agent: item.agent });
  };
  const drafts = (items ?? []).filter((i) => i.kind === "draft");
  const settle = async (item: FeedItem, op: "send" | "discard", text?: string) => {
    await api.settleDraft(item.draft!, op, text);
    setItems((all) => (all ?? []).filter((i) => i.id !== item.id));
  };
  const days: [string, FeedItem[]][] = [];
  const traffic = (items ?? []).filter((i) => i.kind !== "draft");
  for (const item of allFeed ? traffic : traffic.slice(0, 6)) {
    const day = dayOf(item.at);
    const last = days.at(-1);
    if (last && last[0] === day) last[1].push(item);
    else days.push([day, [item]]);
  }

  // New here: no agent yet, or nothing asked of one. The steps stand in for a page of empty sections.
  const [hidden, setHidden] = useState(() => localStorage.getItem("chamber:started") === "1");
  const loaded = activity !== null && items !== null && (requests.list !== null || Boolean(requests.problem));
  const went = (items ?? []).filter((i) => i.kind !== "failed" && i.kind !== "refused");
  const used = Boolean(activity?.length) && Boolean(went.length || requests.list?.length);
  const failed = went.length ? undefined : (items ?? []).find((i) => i.kind === "failed");
  const starting = loaded && !hidden && !used && !needs.length && !drafts.length && !pendingGates;

  return (
    <div className="scroll-thin flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 pt-10 pb-16">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-[2.5rem] leading-none font-extrabold tracking-[-0.03em]">
            {starting ? "Welcome" : greeting()}, <span className="text-[var(--accent-strong)]">{cap(me)}</span>
          </h1>
          {starting ? null : (
            <button onClick={() => requests.ask()} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-affordance-prominent pr-5 pl-4 text-label font-medium text-on-prominent">
              <Plus className="size-4" /> New request
            </button>
          )}
        </div>
        {friday && week ? (
          <div className="sticker mt-6 rounded-3xl bg-[var(--accent-fill)] px-5 py-4 text-[var(--accent-ink)]">
            <p className="text-label font-semibold">Your week with Chamber</p>
            <p className="mt-1 text-body">{week.replace(/^This week: /, "")}</p>
          </div>
        ) : (
          <p className="mt-3 text-body text-text-subtle">{starting ? "Two steps, and your agents work from here." : week || "What needs you, what's in progress, and what shipped."}</p>
        )}

        {starting ? (
          <GetStarted
            me={me}
            folders={folders}
            agents={activity?.length ?? 0}
            solo={Boolean(data?.solo)}
            waiting={waitingToJoin(data)}
            connected={Boolean(data?.connected)}
            teammates={people(data).length}
            failed={failed?.reason}
            onView={onView}
            onChanged={onChanged}
            onTeam={() => void api.addChamber().then(onChanged)}
            onInvite={onInvite}
            onHide={() => (localStorage.setItem("chamber:started", "1"), setHidden(true))}
          />
        ) : null}
        {/* While the team can't be reached the banner above says so, once. */}
        {requests.problem && data?.connected ? <p className="mt-4 text-caption text-text-metadata">{requests.problem}</p> : null}

        {loaded && !starting ? (
          <>
        <Heading count={needs.length + drafts.length + (pendingGates ? 1 : 0)}>Needs you</Heading>
        {requests.list && items && !needs.length && !drafts.length && !pendingGates ? <p className="text-body text-text-metadata">Nothing is waiting on you.</p> : null}
        <div className="flex flex-col gap-3">
          {needs.map((r) => (
            <NeedsCard key={r.id} r={r} />
          ))}
        </div>
        {drafts.map((d) => (
          <DraftCard key={d.id} item={d} me={me} onSettle={settle} />
        ))}

        {pendingGates ? (
          <button onClick={onGates} className="sticker mt-3 flex w-full items-center gap-3 rounded-3xl bg-[var(--accent-fill)] px-5 py-4 text-left text-[var(--accent-ink)]">
            <Shield className="size-5" />
            <span className="flex-1 text-label font-medium">
              {pendingGates} {pendingGates === 1 ? "action is" : "actions are"} waiting for your approval
            </span>
            <span className="text-caption">Review →</span>
          </button>
        ) : null}

        {requests.list ? (
          <>
            <Heading count={going.length}>In progress</Heading>
            {going.length ? (
              going.map((r) => <RequestRow key={r.id} r={r} />)
            ) : (
              <p className="text-body text-text-metadata">
                {requests.list.length ? "Nothing in progress." : data?.solo ? "Ask one of your agents for something with New request, and follow it here until it's done." : "Ask a teammate or one of your agents for something, and follow it here until it's done. Any message in a channel can become a request too."}
              </p>
            )}
            {shipped.length ? (
              <>
                <Heading count={shipped.length}>Shipped</Heading>
                {(allShipped ? shipped : shipped.slice(0, 5)).map((r) => (
                  <RequestRow key={r.id} r={r} />
                ))}
                {shipped.length > 5 && !allShipped ? <More onClick={() => setAllShipped(true)}>Show all {shipped.length}</More> : null}
              </>
            ) : null}
          </>
        ) : null}

        {traffic.length ? <Heading>What your agents did</Heading> : null}
        {days.map(([day, list]) => (
          <section key={day} className="mt-3">
            <h2 className="mb-2 font-sans text-caption font-medium text-text-metadata">{day}</h2>
            <div className="-mx-2 flex flex-col">
              {list.map((item) => (
                <button key={item.id} onClick={() => open(item)} className="group flex items-start gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-affordance-subtle">
                  <span className="relative mt-0.5">
                    <Avatar name={item.agent || item.from || "?"} size={34} />
                    <span className={cn("absolute -right-1 -bottom-1 flex size-[18px] items-center justify-center rounded-full ring-2 ring-[var(--surface-panel)]", BADGE[item.kind])}>{ICON[item.kind]}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body text-text-standard">{sentence(item, me)}</span>
                    {item.text ? <span className="mt-0.5 block truncate text-caption text-text-metadata">“{item.text.replace(/^Request r-[0-9a-f]+: /, "")}”</span> : null}
                    {item.answer && item.kind === "done" ? (
                      <span className="mt-1 flex items-start gap-1.5 text-body text-text-subtle">
                        <CornerDownRight className="mt-1 size-3.5 shrink-0 text-text-metadata" />
                        <span className="line-clamp-2 min-w-0">{item.answer}</span>
                      </span>
                    ) : null}
                    {(item.kind === "refused" || item.kind === "failed") && item.reason ? <span className="mt-0.5 block text-caption text-text-metadata">{item.reason}</span> : null}
                  </span>
                  <span className="shrink-0 pt-0.5 text-caption text-text-metadata">{ago(item.at)}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {traffic.length > 6 && !allFeed ? <More onClick={() => setAllFeed(true)}>Show all {traffic.length}</More> : null}
          </>
        ) : loaded ? null : (
          <Loading />
        )}
      </div>
    </div>
  );
}

const Heading = ({ children, count }: { children: React.ReactNode; count?: number }) => (
  <h2 className="mt-10 mb-3 flex items-baseline gap-2 text-heading">
    {children}
    {count ? <span className="font-sans text-label font-normal text-text-metadata">{count}</span> : null}
  </h2>
);
const More = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="mt-1 -ml-3 h-8 rounded-full px-3 text-label text-text-subtle hover:bg-affordance-hover">
    {children}
  </button>
);

const dayOf = (ts: number) => {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
};

const BADGE: Record<FeedItem["kind"], string> = {
  running: "bg-status-working text-white",
  done: "bg-status-online text-white",
  failed: "bg-danger text-white",
  refused: "bg-text-metadata text-white",
  message: "bg-affordance-prominent text-on-prominent",
  draft: "bg-affordance-prominent text-on-prominent",
};
const ICON: Record<FeedItem["kind"], React.ReactNode> = {
  running: <Loader2 className="size-2.5 animate-spin" />,
  done: <CheckCircle2 className="size-2.5" />,
  failed: <CircleAlert className="size-2.5" />,
  refused: <ShieldOff className="size-2.5" />,
  message: <MessageCircle className="size-2.5" />,
  draft: <MessageCircle className="size-2.5" />,
};

/** "Your Claude · plank is working on what Nitin asked in #tura". */
function sentence(item: FeedItem, me: string) {
  const agent = item.agent ? nameOf(item.agent, me) : "";
  const from = item.from || "";
  const asker = !from ? "someone" : from.endsWith("/board") || from === `@${me}` ? (from.startsWith(`${me}/`) || from === `@${me}` ? "you" : cap(from.split("/")[0])) : nameOf(from, me);
  const by = asker === "you" ? "" : ` for ${asker}`;
  const where = item.channel ? ` in ${item.channel}` : "";
  const B = ({ children }: { children: React.ReactNode }) => <span className="font-medium">{children}</span>;
  switch (item.kind) {
    case "running":
      if (item.resumed) return <><B>{agent}</B> is carrying on, now that {asker} answered{where}</>;
      return <><B>{agent}</B> is working{by}{where}</>;
    case "done":
      if (item.resumed) return <><B>{agent}</B> carried on after {asker} answered{where}</>;
      return <><B>{agent}</B> answered{by}{where}</>;
    case "failed":
      return <><B>{agent}</B> couldn't finish{by}{where}</>;
    case "refused":
      return <><B>{asker}</B> asked <B>{agent}</B>{where}, and your rules said no</>;
    case "message":
      return <><B>{asker === "you" ? "You" : asker}</B> wrote{where || (item.title ? ` in “${item.title.slice(0, 60)}”` : "")}</>;
  }
}

/** "Ask me first": an answer your agent wrote to a teammate, waiting for you to send it. */
function DraftCard({ item, me, onSettle }: { item: FeedItem; me: string; onSettle: (item: FeedItem, op: "send" | "discard", text?: string) => Promise<void> }) {
  const [text, setText] = useState(item.text);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = (op: "send" | "discard") => {
    setBusy(true);
    setProblem("");
    onSettle(item, op, op === "send" ? text : undefined).catch((e) => (setProblem(e instanceof Error ? e.message : String(e)), setBusy(false)));
  };
  return (
    <div className="sticker mt-3 rounded-3xl border bg-surface-raised p-5">
      <div className="flex items-center gap-2.5">
        <Avatar name={item.agent || "?"} size={28} />
        <p className="flex-1 text-label">
          <span className="font-medium">{agentLabel(item.agent || "")}</span> wants to answer <span className="font-medium">{nameOf(item.from, me)}</span>
        </p>
        <span className="rounded-full bg-[var(--accent-fill)] px-2.5 py-0.5 text-caption text-[var(--accent-ink)]">Ask me first</span>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(10, Math.max(3, text.split("\n").length))} className="mt-3 w-full resize-y rounded-2xl border bg-surface-base px-4 py-3 text-body outline-none focus:border-border-strong" />
      {problem ? <p className="mt-2 text-caption text-[var(--danger,#d33)]">{problem}</p> : null}
      <div className="mt-3 flex justify-end gap-2">
        <button disabled={busy} onClick={() => go("discard")} className="h-9 rounded-full px-4 text-label text-text-subtle hover:bg-affordance-hover">
          Don't send
        </button>
        <button disabled={busy || !text.trim()} onClick={() => go("send")} className="h-9 rounded-full bg-affordance-prominent px-5 text-label font-medium text-on-prominent disabled:opacity-50">
          Send
        </button>
      </div>
    </div>
  );
}
