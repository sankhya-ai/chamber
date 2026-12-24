import assert from "node:assert/strict";
import { test } from "node:test";

import { actions, sections, standing, titleFrom, type TeamRequest } from "./requests.ts";

const r = (over: Partial<TeamRequest>): TeamRequest => ({ id: "r-aaaaaa", title: "t", details: "", by: "shreya/board", to: "nitin", agent: "", status: "new", channel: "", source: "", result: "", link: "", created: 1, updated: 1, events: [], group: "going", run: null, ...over });
const steps = (x: TeamRequest, me: string) => actions(x, me).map((a) => a.step);

test("each person is offered only the steps that are theirs", () => {
  assert.deepEqual(steps(r({}), "nitin"), ["take", "decline"]);
  assert.deepEqual(steps(r({}), "shreya"), ["drop"]);
  assert.deepEqual(steps(r({}), "ashish"), []);
  assert.deepEqual(steps(r({ status: "review" }), "shreya"), ["accept", "return"]);
  assert.deepEqual(steps(r({ status: "review" }), "nitin"), []);
  assert.deepEqual(steps(r({ status: "blocked" }), "shreya"), ["answer", "drop"]);
  assert.deepEqual(steps(r({ status: "done" }), "shreya"), []);
});

test("others' open requests are in progress; dropped ones are nowhere", () => {
  const s = sections([r({ id: "1", group: "other" }), r({ id: "2" }), r({ id: "3", group: "needs" }), r({ id: "4", group: "done" }), r({ id: "5", group: "gone" })]);
  assert.deepEqual([s.needs, s.going, s.shipped].map((l) => l.map((x) => x.id)), [["3"], ["2", "1"], ["4"]]);
});

test("where it stands, in words", () => {
  const name = () => "Your Claude";
  assert.equal(standing(r({}), "shreya", name), "Waiting for Nitin to take it");
  assert.equal(standing(r({}), "nitin", name), "Shreya asked you");
  assert.equal(standing(r({ status: "review" }), "shreya", name), "Nitin finished it: check it");
  assert.equal(standing(r({ status: "done" }), "nitin", name), "You finished it for Shreya");
});

test("a message becomes a title without its addresses", () => {
  assert.equal(titleFrom("@nitin/claude.api **Fix** the login page\nmore"), "Fix the login page");
});
