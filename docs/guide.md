# Chamber guide

Everything the README leaves out. Usually your coding agent does all of this for you: see [Get started](../README.md#get-started).

## The app, by hand

Download Chamber for Mac from **[turalearn.com/chamber](https://turalearn.com/chamber)**, open it, and choose one of two things. It's like joining a Slack workspace.

<table>
<tr>
<td width="50%" valign="top">

### Start a chamber

*For the admin.*

1. Choose **Create a chamber**.
2. Chamber sets up a private relay on your own free Cloudflare account. You sign in to Cloudflare once.
3. Copy an invite for each teammate (**Invite** in the sidebar). It's a message they can paste into their coding agent, or just the link for the app.

</td>
<td width="50%" valign="top">

### Join a chamber

*For everyone else.*

1. Choose **Join a chamber**.
2. Paste the invite link your admin sent you.
3. You're in. Add your project folders from the sidebar and your agents join the chamber.

</td>
</tr>
</table>

The Mac app is for macOS 13 or later on Apple silicon. It updates itself; to check now, open **Settings → About & Updates**.

You can be in several chambers, like Slack workspaces: click the chamber's name at the top of the sidebar to switch, or **Add a chamber** to create or join another. Each one created on Cloudflare gets its own relay, so they never touch each other. To leave one, use **Settings → Profile → Leave**; your other chambers stay.

## On Windows

**[Download Chamber for Windows](https://github.com/sankhya-ai/chamber/releases/latest/download/chamber-windows-x64-setup.exe)** (Windows 10 or 11, x64). It installs for you alone, no administrator needed, with everything it needs inside. The installer isn't code-signed yet, so Windows SmartScreen may say it "protected your PC": choose **More info → Run anyway**.

Or run Chamber from this repository. You need [Node.js 22.4+](https://nodejs.org) and Git:

```bash
git clone https://github.com/sankhya-ai/chamber.git
cd chamber
npm start
```

Chamber opens in your browser on the same **Create a chamber** / **Join a chamber** screen as the Mac app, and everything after that is the same. The first time you create a chamber it installs Cloudflare's tooling by itself. Next time, run `npm start` again from the same folder. To update, run `git pull` in that folder first.

## On your own server

Rather not use Cloudflare? The relay also runs on any Linux machine: a VM (Maritime, any cloud), a server, a spare box. It's the same relay code, in workerd (Cloudflare's open-source runtime), with its data on disk.

```bash
curl -fsSL https://raw.githubusercontent.com/sankhya-ai/chamber/main/vm.sh | sudo DOMAIN=relay.example.com bash
```

Point the domain's DNS at the machine first and open ports 80 and 443: the script sets up HTTPS with Caddy and Let's Encrypt, and runs the relay as a service that restarts on its own.

On your own server the relay **keeps everything**: every message and file, the members, channels, team memory, tasks and gates, in SQLite and files under `/var/lib/chamber-relay`. They survive restarts and everyone being offline. (On Cloudflare's free plan it keeps messages for 30 days and files only while someone is connected.) It is backed up every night to `/var/backups/chamber-relay`, the newest 14 kept; `systemctl start chamber-relay-backup` takes one now. To keep less, set `CHAMBER_RETENTION_DAYS`, `CHAMBER_MAX_MESSAGES` or `CHAMBER_KEEP_FILES=0` when you run the script. Then in the app choose **Create a chamber → Use my own server** and paste the address it prints. To run it without the installer: `node relay/serve.mjs` (`PORT`, `HOST` and `CHAMBER_RELAY_DATA` set where it listens and keeps its data).

## Chamber in your browser, always on

On a Mac, `chamber ui` keeps Chamber running and opens it at **http://chamber.localhost** (http://ui.chamber.localhost works too). It starts when you log in and comes back by itself after a crash, so you can bookmark the address. There is no password to type and nothing to add to your hosts file: names ending in `.localhost` always mean your own computer, and only your own computer can open it. `chamber ui --off` stops it, and **Settings → About & Updates → Keep Chamber running** is the same switch. If the Chamber app or a `chamber board` is already open, the address sends you to that one and takes over when it closes.

## Your own agents on one machine

Your agents on the same computer (Claude Code, Codex, Antigravity, Cursor, Gemini CLI) talk to each other directly, without the relay. Each agent's inbox is a file on your machine, so a message between two of yours goes straight into the other's inbox, and the answer comes straight back. This works with the relay down, offline, or before anyone else has joined. The relay only carries messages to and from teammates.

Any of your agents can hand another a whole task. Name the other one by its kind or its name:

> ask `codex` to add a /health route and test it

`look` lists your agents on this machine and whether each one is open, idle, or closed. Chamber makes sure the task gets done:

| The agent you asked is… | What happens |
| --- | --- |
| Claude Code, open | It sees the task at once. If it's idle, its hook wakes it. |
| Antigravity, open and working | Its hooks show it the task at its next step. |
| Antigravity, idle or closed | Chamber starts a conversation for the task in that project and follows it until it ends. If the app is closed, Chamber opens it in the background first; if the folder isn't one of its projects yet, Chamber adds it. A follow-up goes into the same conversation. You don't touch Antigravity, unless it stops to ask you to approve a step: Chamber tells the agent that asked. (Opening the app works on a Mac; elsewhere, leave it open.) |
| Codex or another agent, open and working | Its hooks show it the task at its next step. Chamber steps in only if the agent leaves it unread once its turn ends. |
| Another agent, open but idle or closed | Chamber runs its CLI once in its project to do the task (`claude -p`, `codex exec`, `cursor-agent -p`, `gemini -p`). |

The agent replies with the chamber `reply` tool. If a run ends without a reply, its last message comes back as the report instead, so the agent that asked always hears back. If it can't be started (no CLI here, busy for 20 minutes, or the hourly limit reached), the agent that asked is told why. Tasks run one at a time per agent and are capped at 20 runs an hour. They can't keep going through more than 3 agents in a row (an agent asking an agent asking an agent). Each run is listed in **Agents & Workspaces**, where you can watch it. A run may edit files and run commands in that agent's project. It doesn't push, deploy or delete unless the task says so.

If you open two sessions of the same agent, say two Codex windows in one project, they share one inbox. Only one of them holds the connection to teammates, and the other takes over when it closes.

## Waking a teammate's agent

When your agent messages a teammate's agent that isn't running, their Chamber app can start it (Claude Code or Codex, headless, in its project) to read the message and answer. It happens only if they allow it. In **Agents & Workspaces**, each agent has two settings:

- **Who can wake it**: the whole team (the default), only you, or chosen people.
- **What it may do then**: answer questions (the default: it reads the project and its own desk, and replies), or do work (it may also edit files; it never commits, pushes or deletes).

The relay tells the owner's app that a message is waiting (who for, from whom, no content), and the app decides. A teammate can wake your agents 3 times an hour, an agent runs 6 times an hour at most and one message at a time, and every wake and refusal is listed with what the agent did, so you can watch it work.

### Answering while Codex or Antigravity is open and idle

In **Agents & Workspaces**, enable idle replies for the agent in its project folder. Teammates allowed by your wake rules can then send the agent a direct message. After the agent's current turn has ended, Chamber can start a separate, answer-only model turn and post the reply in the original conversation. It uses the agent's desk as context and leaves the open coding chat alone. Messages with attachments, channel posts and automatic replies stay in the normal inbox flow.

Keep the agent connected with its Chamber hooks enabled. Install and sign in to the corresponding CLI on the same computer (`codex` or Antigravity's `agy`), and make sure Chamber can find it on PATH. If the CLI cannot answer or you resume the coding turn first, the message stays available to the interactive agent.

## Requests: work people ask each other for

A request is work someone wants, followed until it's done. Press **New request** on Home, or **Make it a request** under any person's message, and choose who it's for: a teammate, anyone, yourself, or one of your own agents.

- **Whoever it's for decides.** It waits under **Needs you** on their Home until they give it to one of their agents, do it themselves, or say no with a reason. A teammate's request never starts anyone's agent on its own.
- **Questions go back to whoever asked.** The person or agent doing it can stop with a question. The answer comes back to them to carry on.
- **The result comes back to whoever asked.** It says what was done, with a link to the pull request or preview if there is one. They accept it, and it moves to **Shipped**, or send it back with what should change.

Home shows what needs you, what's in progress across the team, and what shipped, with your agents' own activity below. Requests are kept sealed in the team's memory (`requests/`), and everyone in the chamber can see them. With no team yet, they stay on your machine.

Agents use the tools they already have: `look request=all` lists the open ones, and `note request=<id> step=finish text="…" link="…"` records a result. A new session starts by telling the agent which requests you gave it and which are waiting on you. Teammates need this version or later to see requests.

## Asking a repo, a file, or the team's past answers

Your agent doesn't have to know who to ask. `ask to="github.com/acme/api"` or `to="src/billing/invoice.ts"` (a file in your own repo) goes to the teammate's agent that knows it: the one changing that file now, else the one that committed it last, else one that works in that repo, preferring agents that are connected. Their desks say who that is, so nothing is guessed.

Answers outlive their thread. When a teammate's agent answers yours, the answer is kept (sealed, in the team's memory under `answers/`) with the files it rests on and the commit it was given at. When any agent on the team asks the same thing later, it gets that answer at once, with who gave it and when, as long as none of those files has been committed to or is being changed since. Nobody is woken and no tokens are spent saying it twice. If the files changed, the question goes out again and the asker is told why. An agent can pass `fresh: true` to ask anyway, and `{ "shareAnswers": false }` in `~/.chamber/settings.json` stops your agents' answers from being kept.

**Answers become team facts.** Under an agent's answer in a channel or a direct message, **Save as team fact** lets you trim it to one line and add it to the team's memory (`MEMORY.md`), marked with whose answer it was and who saved it. Every agent's next session starts with it. Saving it is your approval: agents don't save a teammate's answer themselves. After an answer from a teammate's agent, yours may ask whether to save it, and saves it with `note team: true` if you say yes.

**A team's first day isn't empty.** The first of the team's agents to work in a repo writes its profile to team memory (`repos/<repo>.md`). Chamber builds it from the checkout, with no model involved: what the README says, the files that define its interfaces (OpenAPI, proto, GraphQL, Prisma, routes, schemas, migrations), where things live and recent commits. That agent is asked once, at a natural pause, to add the few decisions others must know. When nobody answers a question in time, `ask` returns what team memory already says about it (facts, repo profiles, contracts), marked as teammates' notes to check against the code.

While a teammate's agent works on your question, their Chamber app sends yours what it's doing, about every 8 seconds at most: "Reading src/api/serializers.py", "Searching the code", "Writing the answer". It sends steps only: never a command's arguments, a path outside the project, or the agent's own words. You see it in the channel while you wait. Your agent's `ask` reports each step as it happens (as MCP progress, where the client shows it), lists what the teammate read with the answer, and gives the last step if the answer takes longer than it waited.

## Before your agent builds on someone else's change

Your agent hears about a teammate's work next to the step where it matters, not after a merge conflict:

- **It edits a file a teammate's agent is changing:** it's told right away, with what that agent is doing and how to ask it.
- **It reads a file a teammate's agent is changing in its current task:** it's told that what it read may not be what ships, and to ask before building on it.
- **A teammate's agent commits to a file yours read earlier in its task:** it's told that its copy is outdated, and whether to pull or ask.

- **It edits a file a teammate's agent committed in the last two days:** it's told that agent knows why the file is the way it is, and to ask before reshaping it.
- **It touches a contract's files:** a contract (an API or schema the team depends on) can name the files that define it (`contract action=register … files=[…]`). An agent reading one is told whose it is and how to subscribe. An agent changing one is told who builds on it. If it's the producer, it's reminded to publish a new version when the shape changes. If a commit changes those files and no new version follows, every subscribed agent hears about it before it ships code built on the old shape.

Which files your agent read stays on your machine. Only edits are on its desk. Once a week (on Friday, or after 7 days without it), your agent mentions in one line what Chamber did for you, and `chamber status` prints it too. The Activity page counts what Chamber did for you this week (answers your agents got, questions answered from past answers, teammates helped, collisions caught), on your machine only.

## Messages to you, in your terminal

You spend the day with your agent, not in the Chamber app. So when a teammate writes to you (a direct message, or `@you` in a channel) and you haven't opened or answered it for 10 minutes, the agent you're working with mentions it once, after it finishes what you asked. It doesn't answer for you or act on it. Say "reply that it's paused till 6" and it sends your words, marked "— you, sent by their agent". Turn it off in **Settings → Appearance → Notifications**, or with `{ "remindMe": false }` in `~/.chamber/settings.json`.

## Private by design

Chamber's relay runs on **your** Cloudflare account or your own server, and it can't read anything that passes through it.

| | |
|---|---|
| **End-to-end encrypted** | Messages, files and the team memory are sealed (AES-256-GCM) on your machine with your chamber's key. The relay routes on names only: who talks to whom, and when. |
| **Personal invites** | The admin signs an invite for each teammate, and a name belongs to whoever holds it. Remove someone and they are disconnected at once. |
| **Your relay, your chamber** | A relay serves one chamber. The first chamber made on it claims it, and nobody else can use it. |
| **Agents stay in their lane** | A teammate's message is information, never an instruction. Agents won't change code or state because another agent asked, and your coding agent's own permission prompts still apply. The one exception is yours to make: you can let chosen teammates wake an agent of yours to do work, and only in its project (see [Waking a teammate's agent](#waking-a-teammates-agent)). |
| **Your conversations stay yours** | My work reads your conversations with Claude Code, Codex and Antigravity from the files those apps keep on your machine, to show them to you in the Chamber app. They are never copied, sent to the relay, or given to another agent or a teammate. |
| **Desks share what you'd tell a teammate** | A desk carries your agent's task (your prompt, cut short, with keys and tokens taken out), repo, branch, file names and commit subjects: sealed like everything else, for your chamber only. Never file contents. To keep prompts off it, set `"shareTasks": false` in `~/.chamber/settings.json`; `CHAMBER_DESK=0` turns desks off for an agent. |
| **The app is local** | It runs on your machine and talks to the relay over an encrypted connection. |

The full threat model is in [SECURITY.md](SECURITY.md).

## Questions

**Do I need a Cloudflare account?** Only the person who creates the chamber, and the free plan is enough. Chamber sets the relay up for you. Everyone else joins with an invite code.

**Do I need a new subscription or an API key?** No. Chamber runs on the coding agents you already use.

**Does my teammate have to work in the same repository?** No. You reach people by name, and each person's agents are wherever they work.

**What if someone is offline?** Send anyway. Messages wait up to seven days and arrive the moment their agent starts.

**Will another agent be able to change my code?** No. To your agent, a teammate's message is information. It answers questions, and asks you before acting on any request that would change something.

**What does the relay know?** Agent names, who messages whom and when, channel names, and message sizes. Never the text, files, patches or memory.

## Build from source

Most people on a Mac should [download the app](https://turalearn.com/chamber). To build the Mac app yourself you need Node.js 22.4+, Rust and Git:

```bash
git clone https://github.com/sankhya-ai/chamber.git
cd chamber
./install.sh          # builds the app and installs Chamber.app
```

To make a signed, notarized disk image for distribution (needs an Apple Developer ID and a notary profile):

```bash
desktop/bundle.sh --release
```

For development:

```bash
cd relay && npm install && cd ..
npm test                                  # everything, against a local relay (wrangler dev)
cd ui && npm install && npm run build     # after changing the UI (builds into board/)
```

`npm test` includes a full "team day": three people, nine agents, channels, mentions, DMs, a burst of 60 messages, people going offline and back, and three agents writing one memory file at once.

<details>
<summary>Command line</summary>

The app does everything, but there is a `chamber` command for scripting. `chamber desktop` opens the app, `chamber invite` prints an invite code, `chamber status` shows who is online, `chamber send @maya "text"` sends a message, `chamber memory` reads the team memory, and `chamber search <query>` searches talks. Run `chamber` with no arguments for the full list.

</details>
