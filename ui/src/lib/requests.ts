// Requests on screen: how the board's list (lib/requests.mjs) splits into Needs you / In progress / Shipped,
// and the words each one shows.

export type RequestStatus = "new" | "working" | "blocked" | "review" | "done" | "declined" | "dropped";
export type RequestStep = "take" | "finish" | "block" | "answer" | "accept" | "return" | "decline" | "release" | "assign" | "drop" | "comment";

export interface TeamRequest {
  id: string;
  title: string;
  details: string;
  by: string; // who asked: a person's seat or an agent
  to: string; // the person it's for, "" for anyone
  agent: string; // the agent that has it
  status: RequestStatus;
  channel: string;
  source: string; // the message it was made from
  result: string;
  link: string;
  created: number;
  updated: number;
  events: { ts: number; by: string; step: string; text: string; agent?: string }[];
  group: "needs" | "going" | "done" | "gone" | "other"; // for you
  run: { thread: string; busy: boolean; said: { text: string; ts: number } | null } | null; // your own agent's, on this machine
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const person = (who: string) => who.replace(/^@/, "").split("/")[0];

/** The three lists of the home page. Others' open requests are in progress too, after yours. */
export function sections(all: TeamRequest[]) {
  const by = (g: TeamRequest["group"]) => all.filter((r) => r.group === g);
  return { needs: by("needs"), going: [...by("going"), ...by("other")], shipped: by("done") };
}

/** Where it stands, from your side: "Waiting for Nitin", "Your Claude is working on it". */
export function standing(r: TeamRequest, me: string, agentName: (agent: string) => string): string {
  const asker = person(r.by) === me ? "you" : cap(person(r.by));
  const doer = !r.to ? "anyone" : r.to === me ? "you" : cap(r.to);
  switch (r.status) {
    case "new":
      return r.to === me ? (asker === "you" ? "Waiting for you to start it" : `${asker} asked you`) : r.to ? `Waiting for ${doer} to take it` : asker === "you" ? "Waiting for someone to take it" : `${asker} asked anyone`;
    case "working":
      if (r.agent && r.run && !r.run.busy && r.run.said) return `${agentName(r.agent)} answered: check it${asker === "you" ? "" : `, then send it to ${asker}`}`;
      return r.agent ? `${agentName(r.agent)} has it` : doer === "you" ? "You have it" : `${doer} has it`;
    case "blocked":
      return asker === "you" ? `${cap(doer)} ${doer === "you" ? "have" : "has"} a question for you` : `Waiting for ${asker}'s answer`;
    case "review":
      return asker === "you" ? `${doer === "you" ? "Your agent" : cap(doer)} finished it: check it` : `Finished. Waiting for ${asker} to check it`;
    case "declined":
      return `${cap(doer)} said no`;
    case "done":
      return `${cap(doer === "anyone" ? asker : doer)} finished it${asker !== doer ? ` for ${asker}` : ""}`;
    case "dropped":
      return "Dropped";
  }
}

export const PILL: Record<RequestStatus, string> = { new: "Waiting", working: "In progress", blocked: "Question", review: "Ready to check", done: "Shipped", declined: "Declined", dropped: "Dropped" };
export const SAID: Record<string, string> = { ask: "asked for it", take: "took it", block: "asked", answer: "answered", finish: "finished it", accept: "accepted it", return: "sent it back", decline: "said no", release: "gave it back", assign: "passed it on", drop: "dropped it", comment: "commented" };

/** What you can do with it now, the likeliest first. `text`: what the step needs said, if anything. */
export interface Action {
  step: RequestStep;
  label: string;
  ask?: string; // the step needs words: what the box asks for
  optional?: boolean;
}
export function actions(r: TeamRequest, me: string): Action[] {
  const asker = person(r.by) === me;
  const doer = r.to === me;
  const out: Action[] = [];
  if (r.status === "review" && asker) out.push({ step: "accept", label: "Accept" }, { step: "return", label: "Send back", ask: "What should change?" });
  if (r.status === "blocked" && asker) out.push({ step: "answer", label: "Answer", ask: "Your answer" });
  if ((r.status === "new" && (doer || !r.to)) || (r.status === "blocked" && doer && !asker)) out.push({ step: "take", label: r.status === "blocked" ? "Carry on" : "I'll do it" });
  if (r.status === "working" && doer) out.push({ step: "finish", label: !r.run?.said || r.run.busy ? "Finished" : asker ? "Accept" : `Send to ${cap(person(r.by))}`, ask: "What was done? A line or two, for someone who doesn't read code." });
  if (r.status === "working" && doer && !asker) out.push({ step: "block", label: "Ask a question", ask: `What do you need from ${cap(person(r.by))}?` });
  if (r.status === "new" && doer && !asker) out.push({ step: "decline", label: "Say no", ask: "Why? They'll see it." });
  if (r.status === "working" && doer) out.push({ step: "release", label: "Give it back" });
  if (asker && !["done", "dropped", "review"].includes(r.status)) out.push({ step: "drop", label: "Drop it" });
  return out;
}

/** The first line of a message as a request's title: no @-addresses, no markdown. */
export function titleFrom(text: string): string {
  const line = text.split("\n").map((l) => l.replace(/(^|\s)@[\w./-]+/g, "$1").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}
