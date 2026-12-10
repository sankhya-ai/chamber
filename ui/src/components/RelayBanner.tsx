// When the team's relay can't be reached, say so where it's seen, and why: a dot's tooltip isn't
// enough when teammates' messages have stopped arriving. A blip (a reconnect) doesn't show.
import { CloudOff } from "lucide-react";
import { useEffect, useState } from "react";

import { type BoardData } from "@/lib/board";

const GRACE_MS = 20_000;

export function RelayBanner({ data }: { data: BoardData | null }) {
  const down = Boolean(data && !data.solo && !data.connected && data.problem && data.problem !== "Not in a chamber yet");
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!down) return setSince(null);
    setSince((s) => s ?? Date.now());
    const timer = setTimeout(() => tick((n) => n + 1), GRACE_MS);
    return () => clearTimeout(timer);
  }, [down]);
  if (!down || since === null || Date.now() - since < GRACE_MS) return null;
  const problem = data!.problem;
  // Not every disconnection is the relay's: joining waits on the admin, and a removed member is out.
  const waiting = /waiting for the chamber's admin|asked to join/i.test(problem);
  const out = /removed|declined|refused|needs a personal invite|belongs to someone else/i.test(problem);
  const head = waiting ? "Waiting to be let in." : out ? "You're not in this chamber." : "Teammates can't be reached.";
  const tail = waiting
    ? " Your own agents on this computer work meanwhile."
    : out
      ? ""
      : " Your own agents on this computer still work; what you send teammates goes out once it's back.";
  return (
    <div role="status" className="flex shrink-0 items-start gap-2.5 border-b bg-surface-inset px-6 py-2.5 text-label text-text-subtle">
      <CloudOff aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-text-metadata" />
      <span className="min-w-0">
        <span className="font-medium text-text-standard">{head}</span> {problem.charAt(0).toUpperCase() + problem.slice(1).replace(/\.$/, "")}.{tail}
      </span>
    </div>
  );
}
