// When the team's relay can't be reached, say so where it's seen, and why: a dot's tooltip isn't
// enough when teammates' messages have stopped arriving. A blip (a reconnect) doesn't show.
import { CloudOff } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { type BoardData } from "@/lib/board";

const GRACE_MS = 20_000;
const STOPPED_MS = 10_000;

/** Joined with an invite, and the admin's app hasn't let this computer in yet. */
export const waitingToJoin = (data: BoardData | null) => Boolean(data && !data.connected && /waiting for the chamber's admin|asked to join/i.test(data.problem));

export function RelayBanner({ data, stopped = null }: { data: BoardData | null; stopped?: number | null }) {
  const [, again] = useState(0);
  useEffect(() => {
    if (!stopped) return;
    const timer = setTimeout(() => again((n) => n + 1), Math.max(0, stopped + STOPPED_MS - Date.now()) + 50); // an update restarts it: wait that out
    return () => clearTimeout(timer);
  }, [stopped]);
  const down = Boolean(data && !data.solo && !data.connected && data.problem && data.problem !== "Not in a chamber yet");
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!down) return setSince(null);
    setSince((s) => s ?? Date.now());
    const timer = setTimeout(() => tick((n) => n + 1), GRACE_MS);
    return () => clearTimeout(timer);
  }, [down]);
  if (stopped && Date.now() - stopped >= STOPPED_MS)
    return <Bar head="Chamber isn't running on this computer.">Open the Chamber app again, or run chamber start in a terminal.</Bar>;
  const problem = data?.problem ?? "";
  const known = waitingToJoin(data) || OUT.test(problem); // not a blip: say it at once
  if (!down || (!known && (since === null || Date.now() - since < GRACE_MS))) return null;
  // Not every disconnection is the relay's: joining waits on the admin, and a removed member is out.
  const waiting = waitingToJoin(data);
  const out = OUT.test(problem);
  const head = waiting ? "Waiting to be let in." : out ? "You're not in this chamber." : "Teammates can't be reached.";
  const tail = waiting
    ? " Your own agents on this computer work meanwhile."
    : out
      ? ""
      : " Your own agents on this computer still work; what you send teammates goes out once it's back.";
  return (
    <Bar head={head}>
      {problem.charAt(0).toUpperCase() + problem.slice(1).replace(/\.$/, "")}.{tail}
    </Bar>
  );
}

const OUT = /removed|declined|refused|needs a personal invite|belongs to someone else/i;

function Bar({ head, children }: { head: string; children: ReactNode }) {
  return (
    <div role="status" className="flex shrink-0 items-start gap-2.5 border-b bg-surface-inset px-6 py-2.5 text-label text-text-subtle">
      <CloudOff aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-text-metadata" />
      <span className="min-w-0">
        <span className="font-medium text-text-standard">{head}</span> {children}
      </span>
    </div>
  );
}
