import { Check, FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { type BoardData } from "@/lib/board";
import { cn } from "@/lib/utils";

const ABOUT: Record<string, string> = {
  "claude-code": "Anthropic's coding agent",
  codex: "OpenAI's coding agent",
  antigravity: "Google's agent IDE",
  cursor: "Cursor's agent, from the terminal",
  gemini: "Google's Gemini, from the terminal",
};

/**
 * Add an agent to your team: a kind and the folder it works in. Nothing needs to be open:
 * your first message starts it there, and it answers in the app.
 */
export function NewAgentDialog({
  open,
  onOpenChange,
  data,
  room,
  prefill,
  onCreated,
}: {
  prefill?: { kind: string; path: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: BoardData | null;
  room?: string;
  onCreated: (agent: string) => void;
}) {
  const [kinds, setKinds] = useState<{ kind: string; label: string; installed: boolean }[]>([]);
  const [kind, setKind] = useState("claude-code");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const folders = [...new Set((data?.projects ?? []).map((p) => p.path).filter(Boolean))];

  useEffect(() => {
    if (!open) return;
    setProblem("");
    if (prefill) {
      setKind(prefill.kind);
      setPath(prefill.path);
    }
    api.agentKinds().then((r) => {
      setKinds(r.kinds);
      const first = r.kinds.find((k) => k.installed);
      if (first && !prefill) setKind((k) => (r.kinds.find((x) => x.kind === k)?.installed ? k : first.kind));
    }, () => undefined);
    if (!prefill && !path && folders[0]) setPath(folders[0]);
  }, [open]);

  const chosen = kinds.find((k) => k.kind === kind);
  const create = async () => {
    setBusy(true);
    setProblem("");
    try {
      const made = await api.newAgent(kind, path, { room });
      onOpenChange(false);
      onCreated(made.agent);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden rounded-[1.75rem] p-0">
        <div className="px-7 pt-7 pb-5">
          <DialogTitle className="font-serif text-title font-normal">Add an agent</DialogTitle>
          <DialogDescription className="mt-1 text-body text-text-subtle">
            Pick one and the folder it works in. Talk to it here: Chamber starts it when you write, and it answers back{room ? ` in ${room}` : ""}.
          </DialogDescription>
        </div>

        <div className="flex flex-col gap-5 px-7 pb-2">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {kinds.map((k) => (
              <button
                key={k.kind}
                type="button"
                onClick={() => setKind(k.kind)}
                className={cn("flex items-center gap-3 rounded-2xl border bg-surface-raised p-2.5 text-left transition-shadow hover:shadow-sm", kind === k.kind && "border-border-strong shadow-sm ring-1 ring-[var(--border-prominent)]")}
              >
                <Avatar name={`me/${k.kind}`} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-label font-medium">{k.label}</span>
                  <span className="block truncate text-caption text-text-metadata">{k.installed ? ABOUT[k.kind] ?? "" : "Not installed here"}</span>
                </span>
                {kind === k.kind ? <Check className="size-4" /> : null}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium">Works in</span>
            <div className="flex flex-wrap gap-1.5">
              {folders.map((f) => (
                <button key={f} type="button" onClick={() => setPath(f)} className={cn("h-8 rounded-full border px-3.5 text-label", path === f ? "border-transparent bg-affordance-prominent text-on-prominent" : "bg-surface-raised text-text-subtle hover:bg-affordance-hover")} title={f}>
                  {f.split("/").pop()}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void api.pickFolder().then((r) => r.path && setPath(r.path))}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-border-strong px-3.5 text-label text-text-subtle hover:bg-affordance-hover"
              >
                <FolderOpen className="size-3.5" /> {path && !folders.includes(path) ? path.split("/").pop() : "Choose a folder…"}
              </button>
            </div>
          </div>


          {chosen && !chosen.installed ? (
            <p className="rounded-2xl bg-pastel-butter px-4 py-3 text-body text-ink-butter">
              {chosen.label} isn't installed on this machine yet. You can still add it; install it and sign in, and it starts answering.
            </p>
          ) : null}
          {problem ? <p className="text-caption text-danger">{problem}</p> : null}
        </div>

        <div className="mt-4 flex items-center justify-end gap-2 border-t bg-surface-inset px-7 py-4">
          <button onClick={() => onOpenChange(false)} className="h-10 rounded-full px-4 text-label font-medium text-text-subtle hover:bg-affordance-hover">
            Cancel
          </button>
          <button onClick={() => void create()} disabled={busy || !path || !chosen} className="h-10 sticker rounded-full bg-affordance-prominent px-5 text-label font-medium text-on-prominent disabled:opacity-40">
            {busy ? "Adding…" : `Add ${chosen?.label ?? "agent"}`}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
