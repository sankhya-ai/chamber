// The view and the open talk live in the URL (#/inbox, #/c/general, #/p/nitin, #/a/ashish/root, ?t=<id>),
// so links and the back button work.

import type { View } from "./board.ts";

export interface Route {
  view: View;
  talk: string | null; // a talk id, "new", or null
}

export function parse(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  const talk = new URLSearchParams(query).get("t");
  const [kind, ...rest] = path.split("/");
  const arg = decodeURIComponent(rest.join("/"));
  // work/<folder>, or work/<folder>/<tool>/<id> for one conversation there.
  const repo = (): View => {
    const [path = "", tool, id] = rest;
    return rest.length === 3 && path ? { kind: "repo", path: decodeURIComponent(path), only: `${tool}:${id}` } : { kind: "repo", path: arg };
  };
  const view: View =
    kind === "home" || kind === "activity" ? { kind: "activity" }
    : kind === "agents" ? { kind: "agents" }
    : kind === "request" && arg ? { kind: "request", id: arg }
    : kind === "chat" && arg ? { kind: "chat", id: arg }
    : (kind === "r" || kind === "c") && arg ? { kind: "room", name: `#${arg}` } // c: links from before channels were rooms
    : kind === "work" ? repo()
    : kind === "inbox" ? { kind: "inbox" }
    : kind === "all" ? { kind: "all" }
    : kind === "memory" ? { kind: "memory" }
    : kind === "repo" ? repo()
    : kind === "agent" && arg ? { kind: "tool", tool: arg }
    : kind === "project" && arg ? { kind: "project", path: arg }
    : kind === "p" && arg ? { kind: "person", owner: arg }
    : kind === "a" && arg ? { kind: "agent", agent: arg }
    : { kind: "activity" };
  return { view, talk };
}

export function format({ view, talk }: Route): string {
  const path =
    view.kind === "home" || view.kind === "activity" ? "activity"
    : view.kind === "agents" ? "agents"
    : view.kind === "request" ? `request/${encodeURIComponent(view.id)}`
    : view.kind === "chat" ? `chat/${encodeURIComponent(view.id)}`
    : view.kind === "room" ? `r/${encodeURIComponent(view.name.slice(1))}`
    : view.kind === "work" ? "work"
    : view.kind === "all" ? "all"
    : view.kind === "memory" ? "memory"
    : view.kind === "repo" ? (view.path ? `work/${encodeURIComponent(view.path)}${view.only ? `/${view.only.replace(":", "/")}` : ""}` : "work")
    : view.kind === "tool" ? `agent/${encodeURIComponent(view.tool)}`
    : view.kind === "project" ? `project/${encodeURIComponent(view.path)}`
    : view.kind === "channel" ? `c/${encodeURIComponent(view.name.slice(1))}`
    : view.kind === "person" ? `p/${encodeURIComponent(view.owner)}`
    : view.kind === "agent" ? `a/${view.agent.split("/").map(encodeURIComponent).join("/")}`
    : "inbox";
  return `#/${path}${talk ? `?t=${encodeURIComponent(talk)}` : ""}`;
}
