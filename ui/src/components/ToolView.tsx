import { ArrowRight, FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Seg } from "@/components/AgentsView";
import { Avatar } from "@/components/Avatar";
import { nameOf } from "@/components/ChamberView";
import { api, type AgentActivity, type RoomMessage } from "@/lib/api";
import { ago, agoPhrase, type BoardData, type View } from "@/lib/board";
import { byTool, kindOf, toolName } from "@/lib/look";
import { cn } from "@/lib/utils";

const short = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
const repoName = (path: string) => (path.split("/").pop() || path).toLowerCase();

/**
 * One of your agents (a tool: Claude, Codex…): what it's doing now, the repos it works in, who can
 * ask it, and its recent work everywhere.
 */
export function ToolView({ tool, data, activity, onView, onChanged }: { tool: string; data: BoardData | null; activity: AgentActivity[]; onView: (view: View) => void; onChanged: () => void }) {
  const me = data?.me ?? "";
  const t = byTool(activity).find((x) => x.tool === tool);
  const [log, setLog] = useState<(RoomMessage & { repo: string | null })[] | null>(null);
  const [patch, setPatch] = useState<{ team?: boolean; ask?: boolean }>({});
  useEffect(() => setPatch({}), [tool]);
  useEffect(() => {
    let alive = true;
    setLog(null);
    const load = () => api.toolLog(tool).then((r) => alive && setLog(r.messages), () => alive && setLog((l) => l ?? []));
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [tool]);

  if (!t) return <div className="flex flex-1 items-center justify-center text-body text-text-metadata">{toolName(tool)} isn't one of your agents.</div>;
  const lead = { ...t.lead, ...patch };
  const busy = t.repos.find((r) => r.state === "running");
  const change = async (meta: { team?: boolean; ask?: boolean }) => {
    setPatch((p) => ({ ...p, ...meta }));
    await api.setTool(tool, meta).then(onChanged, () => setPatch({}));
  };
  const status = busy
    ? busy.run?.step || `Working in ${repoName(busy.project ?? "")}`
    : !lead.canRun && lead.state === "closed"
      ? "Not installed on this machine"
      : lead.state === "closed"
        ? "Closed. Starts when you ask it something."
        : `Open${lead.lastActive ? ` · active ${agoPhrase(lead.lastActive)}` : ""}`;

  return (
    <div className="scroll-thin flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-8 pt-10 pb-16">
        <div className="flex items-center gap-4">
          <Avatar name={lead.agent} size={60} presence={busy ? "running" : lead.state} />
          <div className="min-w-0">
            <h1 className="text-[2rem] leading-none font-extrabold tracking-[-0.02em]">{t.name}</h1>
            <p className={cn("mt-1.5 truncate text-body", busy ? "shimmer" : "text-text-subtle")}>{status}</p>
          </div>
        </div>

        {data?.solo ? null : (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <Seg value={lead.team ? "team" : "solo"} options={[["solo", "Solo"], ["team", "Team"]]} onChange={(v) => void change({ team: v === "team" })} />
            {lead.team ? (
              <Seg value={lead.ask ? "ask" : "full"} options={[["full", "Answers on its own"], ["ask", "Ask me first"]]} onChange={(v) => void change({ ask: v === "ask" })} />
            ) : null}
            <span className="text-caption text-text-metadata">
              {lead.team ? (lead.ask ? "Teammates' agents can ask it; you OK each answer." : "Teammates' agents can ask it and wake it.") : "Only you and your agents can reach it."}
            </span>
          </div>
        )}

        <h2 className="mt-10 mb-3 text-label font-medium text-text-subtle">Works in</h2>
        <div className="flex flex-wrap gap-2">
          {t.repos.map((r) =>
            r.project ? (
              <button key={r.agent} onClick={() => onView({ kind: "repo", path: r.project! })} title={short(r.project)} className="inline-flex items-center gap-2 rounded-full border bg-surface-raised py-1.5 pr-3 pl-2.5 text-label hover:shadow-sm">
                <span className={cn("size-2 rounded-full", r.state === "running" ? "bg-status-working" : r.state === "closed" ? "bg-border-strong" : "bg-status-online")} />{repoName(r.project)}
                <ArrowRight className="size-3.5 text-text-metadata" />
              </button>
            ) : null,
          )}
        </div>
        <p className="mt-2 text-caption text-text-metadata">
          Give it work in My work (pick the repo). In a channel, teammates and you can ask it with @{tool === "claude-code" ? "claude" : tool}, or @{tool === "claude-code" ? "claude" : tool}.{t.repos[0]?.project ? repoName(t.repos[0].project) : "repo"} for a repo.
        </p>

        <h2 className="mt-10 mb-3 text-label font-medium text-text-subtle">Recent work</h2>
        {log === null ? null : !log.length ? (
          <p className="text-body text-text-metadata">Nothing yet.</p>
        ) : (
          <div className="flex flex-col">
            {log.map((m) => {
              const out = kindOf(m.from) === tool && m.from.startsWith(`${me}/`);
              const other = out ? m.to : m.from;
              return (
                <button key={m.id} onClick={() => m.repo && onView({ kind: "repo", path: m.repo })} className="flex items-start gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-affordance-subtle">
                  <Avatar name={m.from} size={28} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-1.5 text-caption text-text-metadata">
                      <span className="font-medium text-text-standard">{nameOf(m.from, me)}</span> → {nameOf(other === m.from ? m.to : other, me)}
                      {m.repo ? (
                        <span className="inline-flex items-center gap-1">
                          · <FolderGit2 className="size-3" /> {repoName(m.repo)}
                        </span>
                      ) : null}
                      <span className="ml-auto shrink-0">{ago(m.ts)}</span>
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-body text-text-subtle">{String(m.text || "").replace(/\n+/g, " ").slice(0, 240)}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
