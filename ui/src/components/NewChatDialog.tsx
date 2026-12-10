import { ArrowUp, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api, type AgentActivity } from "@/lib/api";
import { agentLabel } from "@/lib/look";
import { cn } from "@/lib/utils";

const STATE: Record<AgentActivity["state"], string> = { running: "working", working: "open", idle: "open · idle", closed: "starts when you write" };

/** A new solo chat: pick one of your agents and say what you want; it starts in its folder. */
export function NewChatDialog({
  open,
  onOpenChange,
  activity,
  onNewAgent,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activity: AgentActivity[];
  onNewAgent: () => void;
  onStarted: (thread: string) => void;
}) {
  const agents = [...activity].sort((a, b) => Number(b.open || b.canRun) - Number(a.open || a.canRun) || Number(b.open) - Number(a.open) || b.lastActive - a.lastActive);
  const [agent, setAgent] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!open) return;
    setText("");
    setProblem("");
    setAgent((a) => a || agents[0]?.agent || "");
  }, [open]);

  const start = async () => {
    if (!agent || !text.trim()) return;
    setBusy(true);
    setProblem("");
    try {
      const sent = await api.sayDirect(agent, text.trim(), [], true);
      onOpenChange(false);
      onStarted(sent.thread);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden rounded-[1.75rem] p-0">
        <div className="px-7 pt-7 pb-4">
          <DialogTitle className="font-serif text-title">New chat</DialogTitle>
          <DialogDescription className="mt-1 text-body text-text-subtle">Pick one of your agents. It works in its own folder on this machine, and answers here.</DialogDescription>
        </div>
        <div className="scroll-thin mx-7 flex max-h-64 flex-col gap-px overflow-y-auto rounded-2xl border bg-surface-raised p-1">
          {agents.map((a) => (
            <button key={a.agent} type="button" onClick={() => setAgent(a.agent)} className={cn("flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-affordance-hover", agent === a.agent && "bg-affordance-selected")}>
              <Avatar name={a.agent} size={28} presence={a.state} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-label font-medium">{agentLabel(a.agent)}</span>
                <span className="block truncate text-caption text-text-metadata">
                  {(a.project ?? "").replace(/^\/Users\/[^/]+/, "~") || "no folder"} · {a.state === "closed" && !a.canRun ? "can't start here" : STATE[a.state]}
                </span>
              </span>
            </button>
          ))}
          <button type="button" onClick={() => (onOpenChange(false), onNewAgent())} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-label font-medium hover:bg-affordance-hover">
            <span className="squircle flex size-7 items-center justify-center bg-surface-inset">
              <Plus className="size-4" />
            </span>
            Add an agent…
          </button>
        </div>
        <div className="mx-7 mt-4 mb-6 flex items-end gap-2 rounded-[1.5rem] border bg-surface-raised px-4 py-2.5 shadow-sm focus-within:border-border-strong">
          <textarea
            autoFocus
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), void start())}
            placeholder={agent ? `What should ${agentLabel(agent)} do?` : "Add an agent first"}
            className="max-h-40 min-h-12 flex-1 resize-none bg-transparent text-message outline-none [field-sizing:content] placeholder:text-text-metadata"
          />
          <button onClick={() => void start()} disabled={busy || !agent || !text.trim()} aria-label="Start" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-affordance-prominent text-on-prominent disabled:opacity-30">
            <ArrowUp className="size-4" />
          </button>
        </div>
        {problem ? <p className="mx-7 -mt-3 mb-5 text-caption text-danger">{problem}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
