import { Plus, SlidersHorizontal } from "lucide-react";

import { Avatar } from "@/components/Avatar";
import { useState } from "react";
import { api, type AgentActivity } from "@/lib/api";
import { agoPhrase, type BoardData } from "@/lib/board";
import { agentLabel, byTool, cap, isAgent, kindOf, repoOf } from "@/lib/look";
import { cn } from "@/lib/utils";

const STATE: Record<AgentActivity["state"], string> = { running: "Working", working: "Open", idle: "Open · idle", closed: "Closed" };

/** Your team of agents: who they are, where they work, what they're doing; and your teammates'. */
export function AgentsView({ data, activity, onAgent, onNewAgent, onRules }: { data: BoardData | null; activity: AgentActivity[]; onAgent: (agent: string) => void; onNewAgent: () => void; onRules: () => void }) {
  const me = data?.me ?? "";
  // Changes show at once; the next activity poll confirms them.
  // Solo/Team and "Ask me first" are set per tool, for every repo it works in.
  const [patch, setPatch] = useState<Record<string, Partial<AgentActivity>>>({});
  const change = async (tool: string, meta: { team?: boolean; ask?: boolean }) => {
    setPatch((p) => ({ ...p, [tool]: { ...p[tool], ...meta } }));
    await api.setTool(tool, meta).catch(() => setPatch((p) => ({ ...p, [tool]: {} })));
  };
  const [removing, setRemoving] = useState<string | null>(null);
  const [gone, setGone] = useState<string[]>([]);
  const [problem, setProblem] = useState<Record<string, string>>({});
  // One agent per tool: removing it removes it from every folder it worked in.
  const removeTool = async (tool: string, agents: string[]) => {
    setRemoving(null);
    for (const agent of agents) {
      try {
        await api.removeAgent(agent);
        setGone((g) => [...g, agent]);
      } catch (e) {
        setProblem((p) => ({ ...p, [tool]: e instanceof Error ? e.message : String(e) }));
      }
    }
  };
  const tools = byTool(activity.filter((a) => !gone.includes(a.agent)).map((a) => ({ ...a, ...patch[kindOf(a.agent)] })));
  const theirs = (data?.agents ?? []).filter((a) => isAgent(a.agent) && !a.agent.startsWith(`${me}/`));
  const byOwner = Object.entries(theirs.reduce<Record<string, string[]>>((all, a) => ((all[a.agent.split("/")[0]] ||= []).push(a.agent), all), {}));

  return (
    <div className="scroll-thin flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 pt-10 pb-16">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-[2.5rem] leading-none font-extrabold tracking-[-0.03em]">Agents</h1>
            <p className="mt-3 text-body text-text-subtle">One per tool, working in whichever folder you point it at. Put a tool on your team and teammates' agents can reach it in every repo.</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button onClick={onRules} className="inline-flex h-10 items-center gap-1.5 rounded-full border bg-surface-raised px-4 text-label font-medium hover:shadow-sm">
              <SlidersHorizontal className="size-4" /> Who can ask them
            </button>
            <button onClick={onNewAgent} className="sticker inline-flex h-10 items-center gap-1.5 rounded-full bg-affordance-prominent px-5 text-label font-medium text-on-prominent">
              <Plus className="size-4" /> Add agent
            </button>
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {tools.map((t) => {
            const lead = t.lead;
            const busy = t.repos.find((r) => r.state === "running");
            return (
              <div key={t.tool} className="panel flex flex-col gap-3 rounded-3xl p-4">
                <button onClick={() => onAgent((busy ?? lead).agent)} className="flex items-center gap-3 text-left">
                  <Avatar name={lead.agent} size={44} presence={busy ? "running" : lead.state} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-title">{t.name}</p>
                    <p className={cn("truncate text-caption", busy ? "shimmer" : "text-text-metadata")}>
                      {busy ? busy.run?.step || `Working in ${repoOf(busy.agent)}` : !lead.canRun && lead.state === "closed" ? "Not installed on this machine" : `${STATE[lead.state]}${lead.lastActive ? ` · active ${agoPhrase(lead.lastActive)}` : ""}`}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-2 text-caption text-text-metadata">
                  <span className="min-w-0 flex-1 truncate" title={(busy ?? lead).project ?? ""}>
                    {(busy ?? lead).project ? `In ${(busy ?? lead).project!.replace(/^\/Users\/[^/]+/, "~")}. Switch folders from its chat.` : "Pick a folder from its chat."}
                  </span>
                  {removing === t.tool ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <button onClick={() => void removeTool(t.tool, t.repos.map((r) => r.agent))} className="h-6 rounded-full bg-danger px-2.5 font-medium text-white">Remove</button>
                      <button onClick={() => setRemoving(null)} className="h-6 rounded-full px-2 text-text-subtle">Keep</button>
                    </span>
                  ) : (
                    <button onClick={() => setRemoving(t.tool)} disabled={Boolean(busy)} className="shrink-0 rounded-full px-2 py-0.5 hover:bg-affordance-hover hover:text-text-standard disabled:opacity-40" title={busy ? "It's working: remove it when it's done" : `Remove ${t.name} from Chamber. Your files stay as they are.`}>
                      Remove
                    </button>
                  )}
                </div>
                {problem[t.tool] ? <p className="text-caption text-danger">{problem[t.tool]}</p> : null}

                {data?.solo ? null : (
                  <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3">
                    <Seg value={lead.team ? "team" : "solo"} options={[["solo", "Solo"], ["team", "Team"]]} onChange={(v) => void change(t.tool, { team: v === "team" })} />
                    {lead.team ? (
                      <Seg value={lead.ask ? "ask" : "full"} options={[["full", "Answers on its own"], ["ask", "Ask me first"]]} onChange={(v) => void change(t.tool, { ask: v === "ask" })} />
                    ) : (
                      <span className="text-caption text-text-metadata">Only you and your agents can reach it</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <button onClick={onNewAgent} className="flex min-h-[8.5rem] flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-border-strong text-label text-text-subtle hover:bg-affordance-subtle">
            <Plus className="size-5" /> Add an agent
          </button>
        </div>

        {byOwner.length ? (
          <>
            <h2 className="mt-12 mb-1 text-title">Your teammates' agents</h2>
            <p className="mb-4 text-body text-text-subtle">Ask them in a channel with @, or message one directly. They answer as their owners allow.</p>
            <div className="flex flex-col gap-4">
              {byOwner.map(([owner, list]) => (
                <div key={owner} className="flex flex-wrap items-center gap-2">
                  <span className="flex w-36 items-center gap-2 text-label text-text-subtle">
                    <Avatar name={owner} size={22} /> {cap(owner)}
                  </span>
                  {list.map((a) => (
                    <button key={a} onClick={() => onAgent(a)} className="inline-flex items-center gap-2 rounded-full border bg-surface-raised py-1 pr-3.5 pl-1 text-label hover:shadow-sm">
                      <Avatar name={a} size={24} presence="online" /> {agentLabel(a)}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function Seg({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-full bg-affordance-subtle p-0.5">
      {options.map(([v, label]) => (
        <button key={v} onClick={() => v !== value && onChange(v)} className={cn("h-7 rounded-full px-2.5 text-caption", v === value ? "bg-surface-raised font-medium text-text-standard shadow-xs" : "text-text-subtle hover:text-text-standard")}>
          {label}
        </button>
      ))}
    </div>
  );
}
