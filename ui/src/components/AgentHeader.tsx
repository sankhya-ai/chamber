import { Check, ChevronDown, FolderGit2, FolderPlus } from "lucide-react";
import { useState } from "react";

import { Avatar } from "@/components/Avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, type AgentActivity } from "@/lib/api";
import { agoPhrase, type BoardData } from "@/lib/board";
import { agentLabel, cap, kindOf, repoOf, toolName } from "@/lib/look";

const short = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
import { cn } from "@/lib/utils";

/** An agent's profile above your talks with it: who it is, where it works, what it's doing. */
export function AgentHeader({ agent, data, activity, onNewChat, onAgent, fresh }: { agent: string; data: BoardData | null; activity: AgentActivity[]; onNewChat?: () => void; onAgent?: (agent: string) => void; fresh?: boolean }) {
  const me = data?.me ?? "";
  const owner = agent.split("/")[0];
  const live = activity.find((a) => a.agent === agent);
  const online = (data?.agents ?? []).some((a) => a.agent === agent);
  const state = live?.state ?? (online ? "online" : "offline");
  const status = live
    ? live.state === "running"
      ? live.run?.step || "Working…"
      : live.state === "closed"
        ? live.canRun
          ? "Closed. A message starts it in its project and it reports back."
          : "Closed."
        : `Open${live.state === "idle" ? " · idle" : ""}${live.lastActive ? ` · active ${agoPhrase(live.lastActive)}` : ""}`
    : online
      ? "Online"
      : "Not connected right now; it gets your message when it is.";
  const project = live?.project ?? data?.workspaces.find((w) => w.agent === agent)?.path ?? "";
  // The same tool in your other repos: one agent, working wherever you point it.
  const repos = owner === me ? activity.filter((a) => kindOf(a.agent) === kindOf(agent)) : [];
  return (
    <div className="flex items-center gap-4 border-b px-6 py-5">
      <Avatar name={agent} size={52} presence={state} />
      <div className="min-w-0">
        <h1 className="truncate text-title">{owner === me ? (live?.label || toolName(kindOf(agent))) : `${cap(owner)}'s ${agentLabel(agent)}`}</h1>
        <p className={cn("truncate text-body", live?.state === "running" ? "shimmer" : "text-text-subtle")}>{status}</p>
      </div>
      <span className="ml-auto" />
      {onNewChat && owner === me ? (
        <button onClick={onNewChat} disabled={fresh} title="Start a fresh session: it won't remember this chat" className="h-9 shrink-0 rounded-full border bg-surface-raised px-4 text-label font-medium hover:shadow-sm disabled:opacity-50">
          {fresh ? "Fresh session next" : "New chat"}
        </button>
      ) : null}
      {owner === me && onAgent ? (
        <FolderMenu agent={agent} project={project} repos={repos} onAgent={onAgent} />
      ) : project ? (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-inset px-3 py-1 text-caption text-text-subtle" title={project}>
          <FolderGit2 className="size-3.5" /> {short(project)}
        </span>
      ) : null}
    </div>
  );
}

/** Where your agent works: any folder it has worked in, or a new one. Same agent, other folder. */
function FolderMenu({ agent, project, repos, onAgent }: { agent: string; project: string; repos: AgentActivity[]; onAgent: (agent: string) => void }) {
  const [problem, setProblem] = useState("");
  const other = async () => {
    setProblem("");
    try {
      const picked = await api.pickFolder();
      if (!picked.path) return;
      const known = repos.find((r) => r.project === picked.path);
      onAgent(known ? known.agent : (await api.newAgent(kindOf(agent), picked.path)).agent);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="inline-flex max-w-[16rem] shrink-0 items-center gap-1.5 rounded-full bg-surface-inset px-3 py-1.5 text-caption text-text-subtle hover:text-text-standard" title={problem || project || "Pick a folder for it to work in"}>
          <FolderGit2 className="size-3.5 shrink-0" />
          <span className="truncate">{project ? short(project) : repoOf(agent)}</span>
          <ChevronDown className="size-3.5 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {repos.map((r) => (
          <DropdownMenuItem key={r.agent} onSelect={() => r.agent !== agent && onAgent(r.agent)}>
            <Check className={cn("size-3.5", r.agent === agent ? "opacity-100" : "opacity-0")} />
            <span className="truncate">{r.project ? short(r.project) : repoOf(r.agent)}</span>
          </DropdownMenuItem>
        ))}
        {repos.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => void other()}>
          <FolderPlus className="size-3.5" /> Choose another folder…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
