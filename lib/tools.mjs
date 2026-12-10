// Your agents, by tool. Chamber keeps one address per tool per project folder
// (ashish/claude-code.plank, ashish/claude-code.chamber…), but to you each tool is one agent:
// "my Claude Code", working in whichever repo the conversation is about. A repo is a channel.
//
// What you decide about an agent, you decide for the tool:
//   ~/.chamber/local/tools.json  { "claude-code": { "team": true, "ask": false }, "codex": { "team": false } }
// team: registered with your team (teammates and their agents can reach it, wake it, ask it for work).
// ask:  "Ask me first": its answers to teammates wait for your OK.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HOME } from "./inbox.mjs";

const PATH = () => join(HOME, "local", "tools.json");

/** The tool an agent address belongs to: "ashish/claude-code.plank" → "claude-code". */
export function toolOf(agent) {
  const name = String(agent || "").replace(/^@/, "").split("/")[1] || "";
  return name.split(".")[0];
}

/** Short names people type: @claude, @ashish/codex. */
export const TOOL_ALIASES = { claude: "claude-code", "claude-code": "claude-code", codex: "codex", antigravity: "antigravity", agy: "antigravity", cursor: "cursor", gemini: "gemini", vscode: "vscode", windsurf: "windsurf" };

export function toolSettings() {
  try {
    const all = JSON.parse(readFileSync(PATH(), "utf8"));
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

/** One tool's settings; a field it has never had is undefined (its agents' own settings apply). */
export function toolSetting(tool) {
  return toolSettings()[tool] || {};
}

export function setTool(tool, patch) {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(String(tool))) throw new Error(`not a tool: ${tool}`);
  const all = toolSettings();
  const next = { ...(all[tool] || {}) };
  if (patch.team !== undefined) next.team = Boolean(patch.team);
  if (patch.ask !== undefined) next.ask = Boolean(patch.ask);
  all[tool] = next;
  mkdirSync(dirname(PATH()), { recursive: true });
  writeFileSync(PATH(), JSON.stringify(all, null, 2));
  return next;
}
