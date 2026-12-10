// What Chamber did for you this week, counted on this machine only (the relay learns nothing new):
// answers your agents got from teammates' agents, questions answered from a past answer with nobody
// woken, teammates your agents helped, and collisions caught before they became merge conflicts.
// A tool whose payoff nobody notices gets dropped; this line is how the payoff gets noticed.

import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HOME } from "./inbox.mjs";

const DAY = 86400_000;
const KINDS = new Set(["answered", "reused", "helped", "caught"]);
const path = () => join(HOME, "stats.jsonl");

/** Count one thing Chamber did. Never throws: counting must not break what it counts. */
export function count(kind, n = 1, now = Date.now()) {
  if (!KINDS.has(kind) || !(n > 0)) return;
  try {
    appendFileSync(path(), `${JSON.stringify({ k: kind, n, ts: now })}\n`, { mode: 0o600 });
    if (statSync(path()).size > 200_000) {
      // Keep a month: older counts are never shown.
      const kept = readFileSync(path(), "utf8").split("\n").filter((l) => {
        try {
          return now - JSON.parse(l).ts < 30 * DAY;
        } catch {
          return false;
        }
      });
      writeFileSync(path(), kept.length ? `${kept.join("\n")}\n` : "", { mode: 0o600 });
    }
  } catch {}
}

/** Totals over the last `days`: { answered, reused, helped, caught }. */
export function totals({ days = 7, now = Date.now() } = {}) {
  const out = { answered: 0, reused: 0, helped: 0, caught: 0 };
  let text = "";
  try {
    text = readFileSync(path(), "utf8");
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    try {
      const e = JSON.parse(line);
      if (KINDS.has(e.k) && now - e.ts < days * DAY) out[e.k] += Number(e.n) || 0;
    } catch {}
  }
  return out;
}

/** The week in one line, or "" when there's nothing to say yet. */
export function weekLine(t = totals()) {
  const bits = [];
  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  if (t.answered) bits.push(`${n(t.answered, "answer", "answers")} from teammates' agents`);
  if (t.reused) bits.push(`${n(t.reused, "question", "questions")} answered from past answers, nobody woken`);
  if (t.helped) bits.push(t.helped === 1 ? "1 teammate's question answered by your agents" : `${t.helped} teammates' questions answered by your agents`);
  if (t.caught) bits.push(`${n(t.caught, "collision", "collisions")} caught before a merge conflict`);
  return bits.length ? `This week: ${bits.join(" · ")}.` : "";
}

const shownPath = () => join(HOME, "stats-shown.json");

/** Friday (in local time), when the week's line is worth more than a subtitle. */
export const isFriday = (now = Date.now()) => new Date(now).getDay() === 5;

/**
 * The week's line for an agent to pass on, once a week for this machine: on a Friday, or after 7 days
 * without it. "" otherwise, or when there's nothing to say. Marks it said.
 */
export function weekDue(now = Date.now()) {
  let last = 0;
  try {
    last = Number(JSON.parse(readFileSync(shownPath(), "utf8")).at) || 0;
  } catch {}
  const due = (isFriday(now) && now - last > 3 * DAY) || now - last > 7 * DAY;
  if (!due) return "";
  const line = weekLine(totals({ now }));
  if (!line) return "";
  try {
    writeFileSync(shownPath(), JSON.stringify({ at: now }), { mode: 0o600 });
  } catch {}
  return line;
}
