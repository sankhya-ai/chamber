import { useEffect, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { nameOf } from "@/components/ChamberView";
import { type Pending, type RoomMessage } from "@/lib/api";
import { cap } from "@/lib/look";

/** Where a message stands, in words: "Connecting to Claude…", "Thinking…", "Reading src/app.ts". */
export function pendingText(p: Pending, me: string) {
  const name = nameOf(p.agent, me);
  switch (p.phase) {
    case "connecting":
      return `${p.step || `Connecting to ${name}`}…`;
    case "sent":
      return p.agent.startsWith("@") ? "Sending…" : `Sent. Waiting for ${cap(p.agent.split("/")[0])}'s ${name.split(" ").pop()} to start…`;
    case "waiting":
      return `${name} is in the middle of something. It sees this at its next step.`;
    case "late":
      return `${name} is open but hasn't picked this up yet. It will the next time you use it.`;
    case "thinking":
      return p.step || "Thinking…";
  }
}

const took = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** A row for each message still waiting for its answer, from the moment it's sent until the reply. */
export function PendingRows({ rows, me }: { rows: Pending[]; me: string }) {
  const [now, setNow] = useState(Date.now());
  const any = rows.length > 0;
  useEffect(() => {
    if (!any) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [any]);
  return (
    <div role="status" aria-live="polite">
      {rows.map((p) => {
        const quiet = p.phase === "waiting" || p.phase === "late";
        return (
          <div key={p.agent + p.thread} className="mt-4 flex items-center gap-3 px-2">
            <Avatar name={p.agent.replace(/^@/, "")} size={32} presence={quiet ? undefined : "running"} />
            <div className="min-w-0">
              <p className="text-label font-medium">
                {nameOf(p.agent, me)}
                {now - p.since >= 3000 ? <span aria-hidden className="ml-2 text-caption font-normal text-text-metadata tabular-nums">{took(now - p.since)}</span> : null}
              </p>
              <p className={quiet ? "text-body text-text-subtle" : "shimmer truncate text-body"}>{pendingText(p, me)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * What you just sent, on screen at once: your message, and "Connecting to…" for who it's for, until
 * the board has both. `begin` returns the function to call when sending is over.
 */
export function useSending(rows: Pending[]) {
  const [sending, setSending] = useState<Pending[]>([]);
  const begin = (agents: string[]) => {
    const mine = agents.map((agent) => ({ id: `sending:${agent}`, thread: "sending", agent, from: "", channel: null, project: null, since: Date.now(), phase: "connecting" as const, step: "" }));
    setSending(mine);
    // The board's own row takes over on the next refresh: keep this one until then, so nothing blinks.
    return (failed = false) => (failed ? setSending([]) : void setTimeout(() => setSending((now) => (now === mine ? [] : now)), 1200));
  };
  return { begin, rows: [...rows, ...sending.filter((s) => !rows.some((r) => r.agent === s.agent))] };
}

/** Your message as it looks before the board has stored it. */
export const draftMessage = (text: string, from: string, to: string, files: { name: string; size?: number }[] = []): RoomMessage => ({
  id: `sending:${Date.now()}`,
  from,
  by: from,
  to,
  text,
  ts: Date.now(),
  dir: "out",
  files: files.map(({ name, size }) => ({ name, size })),
});
