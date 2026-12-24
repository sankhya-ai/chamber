// The first minutes: one thing to do at a time, on Home, until there's something of your own to show.
import { ArrowRight, Check, FolderOpen, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Avatar } from "@/components/Avatar";
import { api, type WorkFolder } from "@/lib/api";
import { type View } from "@/lib/board";
import { toolName } from "@/lib/look";
import { cn } from "@/lib/utils";

const short = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+/, "~");
const GET: [string, string][] = [
  ["Claude Code", "https://claude.com/claude-code"],
  ["Codex", "https://developers.openai.com/codex"],
  ["Antigravity", "https://antigravity.google"],
];

type Kind = { kind: string; label: string; installed: boolean };

export function GetStarted({ me, folders, agents, solo, waiting, connected, teammates, failed, onView, onChanged, onTeam, onInvite, onHide }: { me: string; folders: WorkFolder[] | null; agents: number; solo: boolean; waiting: boolean; connected: boolean; teammates: number; failed?: string; onView: (view: View) => void; onChanged: () => void; onTeam: () => void; onInvite?: () => void; onHide: () => void }) {
  const [kinds, setKinds] = useState<Kind[] | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const look = () => api.agentKinds().then((r) => setKinds(r.kinds), () => setKinds((k) => k ?? []));
  useEffect(() => void look(), []);
  const installed = (kinds ?? []).filter((k) => k.installed);
  const ready = agents > 0;
  const mine = (folders ?? []).filter((f) => f.agents.length);

  // One choice sets up everything: the repo, and in it the agent you last used there (else one you have).
  const open = async (path: string, used: string[] = []) => {
    const kind = used.find((t) => installed.some((k) => k.kind === t)) ?? installed[0]?.kind;
    if (!kind) return;
    setBusy(path);
    setProblem("");
    try {
      await api.newAgent(kind, path);
      onChanged();
      onView({ kind: "repo", path });
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const choose = async () => {
    setProblem("");
    const picked = await api.pickFolder().catch((e: Error) => (setProblem(e.message), null));
    if (picked?.path) await open(picked.path);
  };

  return (
    <section className="mt-8 flex flex-col gap-3" aria-label="Get started">
      <Step n={1} done={ready} current={!ready} title={ready ? `Your agents are ready` : "Pick a repo to work in"}>
        {ready ? null : kinds === null ? (
          <Loader2 className="size-4 animate-spin text-text-metadata" />
        ) : !installed.length ? (
          <>
            <p className="text-body text-text-subtle">Chamber works with a coding agent you have on this computer, and didn't find one. Install one, sign in to it, then check again.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {GET.map(([label, url]) => (
                <button key={label} type="button" onClick={() => void api.openExternal(url)} className="h-9 rounded-full border px-4 text-label hover:bg-affordance-hover">
                  Get {label}
                </button>
              ))}
              <button type="button" onClick={() => void look()} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-label text-text-subtle hover:bg-affordance-hover">
                <RefreshCw className="size-3.5" /> Check again
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-body text-text-subtle">
              {folders?.length ? "These are the ones you've used your agents in lately." : `${installed.map((k) => k.label).join(" and ")} ${installed.length === 1 ? "is" : "are"} on this computer. Choose the project folder to use ${installed.length === 1 ? "it" : "them"} in.`}
            </p>
            <div className="mt-3 flex flex-col gap-2">
              {(folders ?? []).slice(0, 4).map((f) => {
                const used = [...new Set(f.conversations.map((c) => c.tool))];
                return (
                  <button key={f.path} type="button" disabled={Boolean(busy)} onClick={() => void open(f.path, used)} className="flex items-center gap-3 rounded-2xl border bg-surface-raised px-4 py-2.5 text-left hover:shadow-sm disabled:opacity-60">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-label font-medium">{f.name}</span>
                      <span className="block truncate text-caption text-text-metadata">{short(f.path)}</span>
                    </span>
                    {used.map((t) => (
                      <span key={t} title={toolName(t)}>
                        <Avatar name={`${me}/${t}`} size={22} />
                      </span>
                    ))}
                    {busy === f.path ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4 text-text-metadata" />}
                  </button>
                );
              })}
              <button type="button" disabled={Boolean(busy)} onClick={() => void choose()} className={cn("inline-flex h-10 items-center gap-2 self-start rounded-full px-5 text-label font-medium", folders?.length ? "border hover:bg-affordance-hover" : "bg-affordance-prominent text-on-prominent")}>
                <FolderOpen className="size-4" /> {folders?.length ? "Another folder…" : "Choose a folder…"}
              </button>
            </div>
          </>
        )}
        {problem ? <p role="alert" className="mt-2 text-caption text-danger">{problem}</p> : null}
      </Step>

      <Step n={2} current={ready} title="Ask your agent for something">
        <p className="text-body text-text-subtle">Write to it like a teammate, for example “What does this project do?” It answers in the repo's chat.</p>
        {failed ? <p role="alert" className="mt-2 text-body text-danger">Last time {failed}</p> : null}
        {ready ? (
          <button type="button" onClick={() => onView({ kind: "repo", path: mine[0]?.path ?? "" })} className="mt-3 inline-flex h-10 items-center gap-2 rounded-full bg-affordance-prominent px-5 text-label font-medium text-on-prominent">
            {mine[0] ? `Open ${mine[0].name}` : "Open My work"} <ArrowRight className="size-4" />
          </button>
        ) : null}
      </Step>

      <Step n={3} done={!solo && connected && teammates > 0} title={solo ? "Bring in your team, when you want to" : waiting ? "Waiting to be let in to your team" : teammates ? "Your team is here" : !connected ? "Connecting to your team…" : onInvite ? "Invite a teammate" : "Your teammates show up here"}>
        {solo ? (
          <>
            <p className="text-body text-text-subtle">Your agents and theirs can then ask each other things directly.</p>
            <button type="button" onClick={onTeam} className="mt-3 h-9 rounded-full border px-4 text-label hover:bg-affordance-hover">
              Create or join a team
            </button>
          </>
        ) : waiting ? (
          <p className="text-body text-text-subtle">Your team's admin lets you in from their Chamber app, which does it on its own while it's open. You don't need to do anything, and your own agents work meanwhile.</p>
        ) : teammates || !connected ? null : onInvite ? (
          <button type="button" onClick={onInvite} className="mt-1 h-9 rounded-full border px-4 text-label hover:bg-affordance-hover">
            Invite someone
          </button>
        ) : null}
      </Step>
      <button type="button" onClick={onHide} className="self-start px-2 text-caption text-text-metadata hover:text-text-standard">
        Hide these steps
      </button>
    </section>
  );
}

function Step({ n, title, done = false, current = false, children }: { n: number; title: string; done?: boolean; current?: boolean; children?: ReactNode }) {
  return (
    <div className={cn("flex gap-4 rounded-3xl border p-5", current && "border-border-strong bg-surface-raised")}>
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-label font-medium", done ? "bg-[var(--accent-fill)] text-[var(--accent-ink)]" : current ? "bg-affordance-prominent text-on-prominent" : "border text-text-metadata")}>
        {done ? <Check className="size-4" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className={cn("pt-0.5 font-sans", current ? "text-heading" : "text-label font-medium")}>{title}</h2>
        {children ? <div className="mt-1.5">{children}</div> : null}
      </div>
    </div>
  );
}
