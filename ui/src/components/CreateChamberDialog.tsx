import { Check, ChevronDown, Github, Hash, Lock, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Avatar } from "@/components/Avatar";
import { nameOf } from "@/components/ChamberView";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api, type AgentActivity, type GithubRepo, type Room } from "@/lib/api";
import { type BoardData } from "@/lib/board";
import { githubRepo, shortRepo } from "@/lib/look";
import { cn } from "@/lib/utils";

/** Make a channel for a GitHub repo (your agents in your clone come along; teammates bring theirs), or join one a teammate made. */
export function CreateChamberDialog({
  open,
  onOpenChange,
  data,
  rooms,
  activity,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: BoardData | null;
  rooms: Room[];
  activity: AgentActivity[];
  onCreated: (name: string) => void;
}) {
  const me = data?.me ?? "";
  const projects = (data?.projects ?? []).filter((p) => p.path);
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [purpose, setPurpose] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  // Your agents: the ones on this machine, and any others of yours the chamber knows.
  const yours = useMemo(
    () => [...new Set([...activity.map((a) => a.agent), ...(data?.workspaces ?? []).map((w) => w.agent)])].filter((a) => a.startsWith(`${me}/`) && !activity.some((x) => x.agent === a && !x.team)), // solo agents aren't the team's
    [activity, data, me],
  );
  const projectOf = (agent: string) => activity.find((a) => a.agent === agent)?.project ?? data?.workspaces.find((w) => w.agent === agent)?.path ?? "";

  // Your clones of it (a folder whose origin is the repo).
  const clones = projects.filter((p) => repo && p.repo === repo).map((p) => p.path);
  // For a repo: your agents in your clones of it. Otherwise every agent you've added.
  useEffect(() => {
    const forRepo = repo ? yours.filter((a) => clones.includes(projectOf(a))) : [];
    setPicked(repo ? forRepo : yours);
    if (repo && !name) setName(repo.split("/").pop() ?? "");
  }, [repo, yours.join(",")]);

  useEffect(() => {
    if (!open) {
      setName("");
      setRepo("");
      setPurpose("");
      setProblem("");
    }
  }, [open]);

  const others = rooms.filter((r) => !r.joined);
  const slug = name.trim().toLowerCase().replace(/^#/, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");

  const create = async () => {
    if (!slug) return setProblem("Give it a name.");
    setBusy(true);
    setProblem("");
    try {
      const { room } = await api.createRoom({ name: slug, repo, agents: picked, purpose });
      onOpenChange(false);
      onCreated(room.name);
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
          <DialogTitle className="font-serif text-title font-normal">New channel</DialogTitle>
          <DialogDescription className="mt-1 text-body text-text-subtle">A room where you, your teammates and your agents talk. Pick the GitHub repo it's about: each teammate's agents work in their own clone.</DialogDescription>
        </div>

        <div className="flex flex-col gap-5 px-7 pb-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-label font-medium">Name</span>
            <span className="flex h-11 items-center gap-2 rounded-full border bg-surface-raised px-4 focus-within:border-border-strong">
              <Hash className="size-4 text-text-metadata" />
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void create()} placeholder="plank" className="flex-1 bg-transparent text-body outline-none" />
            </span>
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium">
              Repo <span className="font-normal text-text-metadata">(optional)</span>
            </span>
            <RepoPicker value={repo} onChange={setRepo} local={projects.filter((p) => p.repo && !p.repo.startsWith("git:")).map((p) => ({ repo: p.repo as string, path: p.path }))} />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium">Agents in it</span>
            <div className="scroll-thin flex max-h-48 flex-col gap-px overflow-y-auto rounded-2xl border bg-surface-raised p-1">
              {yours.map((a) => {
                const on = picked.includes(a);
                return (
                  <button key={a} type="button" onClick={() => setPicked((all) => (on ? all.filter((x) => x !== a) : [...all, a]))} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-affordance-hover">
                    <Avatar name={a} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-label">{nameOf(a, me)}</span>
                      <span className="block truncate text-caption text-text-metadata">{projectOf(a).replace(/^\/Users\/[^/]+/, "~") || "no folder"}</span>
                    </span>
                    <span className={cn("flex size-5 items-center justify-center rounded-full border", on && "border-transparent bg-affordance-prominent text-on-prominent")}>{on ? <Check className="size-3" /> : null}</span>
                  </button>
                );
              })}
              {!yours.length ? <p className="px-2 py-2 text-caption text-text-metadata">No agents yet: you can add them later.</p> : null}
              {repo && yours.length && !clones.length ? <p className="px-2 py-2 text-caption text-text-metadata">No clone of {shortRepo(repo)} on this Mac: pick agents to bring anyway, or none.</p> : null}
            </div>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-label font-medium">
              What it's for <span className="font-normal text-text-metadata">(optional)</span>
            </span>
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="The Tura dashboard: board, quizzes, deploys" className="h-11 rounded-full border bg-surface-raised px-4 text-body outline-none focus:border-border-strong" />
          </label>

          {others.length ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-label font-medium">Or join one</span>
              <div className="flex flex-wrap gap-1.5">
                {others.map((r) => (
                  <Chip
                    key={r.name}
                    on={false}
                    onClick={() =>
                      void api.channel("join", r.name).then(() => {
                        onOpenChange(false);
                        onCreated(r.name);
                      })
                    }
                  >
                    {r.name} · {r.agents.length} agents
                  </Chip>
                ))}
              </div>
            </div>
          ) : null}
          {problem ? <p className="text-caption text-danger">{problem}</p> : null}
        </div>

        <div className="mt-4 flex items-center justify-end gap-2 border-t bg-surface-inset px-7 py-4">
          <button onClick={() => onOpenChange(false)} className="h-10 rounded-full px-4 text-label font-medium text-text-subtle hover:bg-affordance-hover">
            Cancel
          </button>
          <button onClick={() => void create()} disabled={busy || !slug} className="h-10 sticker rounded-full bg-affordance-prominent px-5 text-label font-medium text-on-prominent disabled:opacity-40">
            {busy ? "Making it…" : `Create${slug ? ` #${slug}` : ""}`}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn("h-8 rounded-full border px-3.5 text-label transition-colors", on ? "border-transparent bg-affordance-prominent text-on-prominent" : "bg-surface-raised text-text-subtle hover:bg-affordance-hover")}>
      {children}
    </button>
  );
}

/** A GitHub repo: your clones on this Mac first, then your GitHub (through gh), or a pasted link. */
function RepoPicker({ value, onChange, local }: { value: string; onChange: (repo: string) => void; local: { repo: string; path: string }[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<{ repos: GithubRepo[]; problem: string } | null>(null);
  useEffect(() => {
    if (open && !remote) void api.githubRepos().then(setRemote, () => setRemote({ repos: [], problem: "Couldn't reach GitHub: paste a repo's link." }));
    if (!open) setQuery("");
  }, [open]);
  const q = query.trim().toLowerCase();
  const pasted = githubRepo(query);
  const mine = [...new Map(local.map((l) => [l.repo, l])).values()].filter((l) => !q || l.repo.includes(q));
  const theirs = (remote?.repos ?? []).filter((r) => !local.some((l) => l.repo === r.repo) && (!q || r.repo.includes(q) || r.description.toLowerCase().includes(q))).slice(0, 40);
  const pick = (repo: string) => {
    onChange(repo);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="flex h-11 items-center gap-2 rounded-full border bg-surface-raised px-4 text-left text-body hover:border-border-strong">
          <Github className="size-4 text-text-metadata" />
          <span className={cn("flex-1 truncate", !value && "text-text-metadata")}>{value ? shortRepo(value) : "Choose a GitHub repo"}</span>
          {value ? (
            <span role="button" aria-label="No repo" onClick={(e) => (e.stopPropagation(), onChange(""))} className="rounded-full p-0.5 text-text-metadata hover:bg-affordance-hover">
              <X className="size-3.5" />
            </span>
          ) : (
            <ChevronDown className="size-4 text-text-metadata" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-2xl p-0">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 text-text-metadata" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (pasted || mine[0]?.repo || theirs[0]?.repo) && pick((pasted || mine[0]?.repo || theirs[0]?.repo) as string)} placeholder="Search, or paste a GitHub link" className="h-10 flex-1 bg-transparent text-label outline-none" />
        </div>
        <div className="scroll-thin max-h-72 overflow-y-auto p-1">
          {pasted && !mine.some((l) => l.repo === pasted) && !theirs.some((r) => r.repo === pasted) ? <Row onClick={() => pick(pasted)} title={`Use ${shortRepo(pasted)}`} sub="From the link you pasted" /> : null}
          {mine.length ? <Head>On this Mac</Head> : null}
          {mine.map((l) => (
            <Row key={l.repo} on={value === l.repo} onClick={() => pick(l.repo)} title={shortRepo(l.repo)} sub={l.path.replace(/^\/Users\/[^/]+/, "~")} />
          ))}
          {theirs.length ? <Head>Your GitHub</Head> : null}
          {theirs.map((r) => (
            <Row key={r.repo} on={value === r.repo} onClick={() => pick(r.repo)} title={r.name} sub={r.description || "No clone on this Mac"} lock={r.private} />
          ))}
          {!remote ? <p className="px-3 py-2 text-caption text-text-metadata">Loading your GitHub repos…</p> : null}
          {remote?.problem ? <p className="px-3 py-2 text-caption text-text-metadata">{remote.problem}</p> : null}
          {remote && !mine.length && !theirs.length && !pasted && !remote.problem ? <p className="px-3 py-2 text-caption text-text-metadata">No repo matches: paste its GitHub link.</p> : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Head({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 pt-2 pb-1 text-caption font-medium uppercase tracking-wide text-text-metadata">{children}</p>;
}

function Row({ title, sub, on = false, lock = false, onClick }: { title: string; sub: string; on?: boolean; lock?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left hover:bg-affordance-hover">
      <Github className="size-4 shrink-0 text-text-metadata" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 truncate text-label">
          {title}
          {lock ? <Lock className="size-3 text-text-metadata" /> : null}
        </span>
        <span className="block truncate text-caption text-text-metadata">{sub}</span>
      </span>
      {on ? <Check className="size-4 text-affordance-prominent" /> : null}
    </button>
  );
}
