# Tessera 1.0, M5: Codex and agy in tabs of their own

## Context
- **Done:** M4 on `feat/m4`: the standard profile, the build, install and rollback.
- **M5 adds GUI agent tabs:** a conversation with Codex or agy that the app draws itself, beside
  the zellij session it belongs to, instead of the agent's TUI in a pane.
  - **Codex** through `codex app-server`: JSON-RPC (one JSON object a line) over stdio.
  - **agy** through `agy acp` (the Agent Client Protocol: JSON-RPC over stdio).
  - **`tessera` verbs** for these tabs, so an agent can drive another as it drives panes.
- **What there is to work from:**
  - Codex 0.136.0-alpha.2 (in Codex.app on this Mac): `codex app-server` (stdio by default),
    `generate-ts` and `generate-json-schema`. Its protocol: `initialize`; `thread/start`,
    `thread/resume` (which returns the thread's turns), `thread/list`; `turn/start`,
    `turn/steer`, `turn/interrupt`; notifications `turn/started`, `turn/completed`,
    `item/started`, `item/completed`, `item/agentMessage/delta`, `thread/status/changed`,
    `serverRequest/resolved` and more; requests from the server for approvals and input.
  - ACP: `initialize`, `session/new`, `session/load` (when the agent says it can),
    `session/prompt`, `session/cancel`; notifications `session/update`; the request
    `session/request_permission`.
  - agy isn't installed on this Mac, and the "Iris adapters" the outline names aren't here
    either.

## Decided here
- **No real model, and no real agent in the app's tests.**
  - Step 0 runs the real `codex app-server` in a `CODEX_HOME` of its own, never `~/.codex`, with
    a stand-in model: a local Responses endpoint (`model_providers`, `base_url` on 127.0.0.1)
    that streams text and a shell call. Real turns, approvals and resumes, no model called.
    What it records becomes the fixtures and the fake app-server's script.
  - The app's tests use stand-ins on PATH: a fake app-server and a fake ACP agent (node scripts
    in `test/support`). The fake app-server's messages are checked against Codex's own JSON
    schema (`generate-json-schema`, committed beside the types).
- **No Codex daemon.** The app runs `codex app-server` over stdio, one process a host for all
  its Codex tabs: on This Mac a child, on a host through the ssh master (a new `SessionUse`,
  `agent`, one session for every tab). It never starts, stops or uses `codex app-server daemon`:
  it needs Codex's standalone install, updates itself, and would be left running on a host,
  which rule 5 doesn't allow. Codex keeps each thread on disk, so after a drop the app starts
  app-server again and `thread/resume`s: the history is back. A turn running at the drop, and
  an approval waiting in it, are lost: the turn shows as cut off, with its prompt offered again.
  Keeping a turn running through a drop (the daemon, or `bin/tessera` holding the agent) is a
  decision for the owner, in BACKLOG.md.
- **agy the same way:** one `agy acp` a host, many sessions. After a drop, `session/load` when
  the agent supports it (the model is cleared first: the agent replays the history as
  `session/update`s); a permission waiting at the drop is marked lost. Without `session/load`
  the tab says the conversation ended. agy is built against the protocol and a stand-in, after
  Codex is done, and a real agy is a check by hand.
- **Approvals:**
  - A new Codex thread starts with Codex's defaults for the folder (`approvalPolicy` and
    `sandbox` unset, so the user's `config.toml` decides), as `codex` in a pane would.
  - The app offers Approve once and Deny (Codex: `accept` and `decline`; ACP: the agent's
    `allow_once` and `reject_once` options). Never "for the session" or a policy change.
  - `tessera approve`/`deny`: This Mac's `tessera` may; a host's only with full access, as for
    reaching other hosts. Each decision is written to `commands.log`.
  - Every request the app doesn't handle (Codex's `item/tool/call`, MCP elicitations,
    `account/chatgptAuthTokens/refresh`, the legacy `applyPatchApproval` and
    `execCommandApproval`) gets an error answer, so no turn hangs on it.
    `initialize` says `requestAttestation: false`.
- **The conversation page is the app's own, with no privileges.** A view of its own
  (`conversation.html`) with a narrow preload (the tab's conversation in, the composer's
  intents out), not the window's page and its preload. The agent's Markdown is rendered with
  raw HTML escaped, no images, and a policy of `default-src 'none'` with only the page's own
  scripts and styles; links go to main's navigation rules (a file opens in the viewer on the
  tab's host, a web address in the browser). The approval buttons and the command they
  approve (its text in full, control and bidi characters shown escaped, its folder and host)
  are drawn outside the rendered Markdown.
- **Limits:** a line from an agent is at most 16 MB; a conversation keeps its last 2,000 items
  and 16 MB of text, and 4 MB of text or output an item, with the cut marked. Deltas reach the page on their own
  channel, not in the store's snapshots.
- **Finding `codex` and `agy` on a host:** as `host-setup.ts` finds zellij (a login shell's
  PATH, then the usual folders), with the path kept per host. The command prints a marker line
  before `exec`, so a login shell's output never reaches the JSON stream.
- **Where tabs are kept:** `agent-tabs.json` in the support folder: host, session, kind, the
  thread or session id, title, order. Not `state.json`, so 0.2 reads that unchanged. A tab id
  is never written to `RecentSessions`, `SessionOrder` or `FavoriteSessions`, which 0.2 parses.
  A host removed, or a session deleted in the app, takes its tabs; a session that isn't running
  keeps them (a tab needs the host, not zellij). After a rollback to 0.2 and back, tabs of
  hosts that are gone are dropped at launch.
- **Ids:** `server:~/x@codex-2`, beside the panes' `server:~/x#3`. The number is the session's
  next and never reused, so `@codex-2` stays when `@codex-1` closes. Parsed from the last `@`
  followed by `codex-` or `agy-` and digits, so a folder with `@` in it still works.
- **The thread store is the user's:** threads the app makes are in Codex's history for the
  user's other Codex clients too. Closing a tab forgets it in the app and leaves the thread.
- **Versions:** the types are generated from one Codex version and committed (only the files
  the app uses). A host with another version still works; the tab notes the version when it
  differs, as for zellij.

## Steps
Each is a commit on `feat/m5` (from `feat/m4`), with its docs, reviewed before it is committed.

### 0. Checks M5 rests on *(done)*
- In a test's `CODEX_HOME` (with `cli_auth_credentials_store = "file"`, so the keychain isn't
  read) and the stand-in model: `initialize`; `thread/start`; a turn with streamed text; a turn
  with a shell call, its approval asked, answered both ways and `serverRequest/resolved`;
  `turn/interrupt`; the process killed mid-turn and started again, `thread/resume` and what it
  returns (the cut-off turn, the lost approval); `thread/list`. Results in TESTING.md ("Checks
  before M5"); the exchanges recorded under `test/fixtures/codex/`.
- What it changed here:
  - A cut-off turn comes back from `thread/resume` as `interrupted` with the user's message
    only, and a resumed thread is its messages, without commands. A tab keeps the commands it
    saw live while the app runs; after a restart it shows the messages.
  - `turn/start` while a turn runs joins that turn, so Send while a turn runs is `turn/steer`.
  - `thread/resume` doesn't keep `approvalPolicy`: the app gives the same settings each time
    (none: the config's own).
- `generate-ts` and `generate-json-schema` for that version go in with the steps that use them
  (`src/core/codex/` in step 1, the schema in step 2).

### 1. The conversation, in `src/core` *(done)*
- **`conversation.ts`:** one model for both agents: turns, each with items (the user's message,
  the agent's text as it streams, reasoning, a command and its output, a file change and its
  diff, a tool call, a plan, an error), the turn's state (running, done, interrupted, failed,
  cut off), and requests waiting on the user (approve a command or a change, answer a question),
  with the limits above.
- **`codex-events.ts`:** app-server notifications and server requests into it; a resumed
  thread's turns into it, merged with what is already there by turn id (item ids change
  between a live turn and Codex's record; a turn seen live keeps its items, so a reconnect
  keeps the commands), and a turn that was running marked cut off.
- **`conversation-text.ts`:** the conversation as Markdown (`tessera read`), and as JSON.
- **Vitest:** step 0's recordings through it; deltas joined; an item started then completed;
  approvals asked and resolved; a resume after a drop; the limits.

### 2. The Codex connection, in `src/host` *(done)*
- **`json-rpc.ts`:** requests with ids and their answers, notifications, and requests from the
  other side, over a child's stdio, one message a line, with the line limit; a request still
  waiting when the child exits fails; an unknown request from the other side gets an error.
- **`codex-client.ts`:** `codex app-server` on This Mac, or through the host's master;
  `initialize`, `thread/start` or `thread/resume`, turns, interrupt, steer, answers to
  approvals. Finding `codex` on a host.
- **The fake app-server** (`test/support/fake-codex.mjs`), its messages checked against the
  schema in Vitest.
- **Tests (`test/host`):** the client against the fake on This Mac: a turn streamed and
  completed; an approval answered; an unknown request answered with an error.

### 3. Reconnecting *(done)*
- A drop (the process gone, the host disconnected) marks the running turn cut off and its
  waiting approval lost; when the host is back, app-server starts again and each open tab's
  thread is resumed.
- **Tests:** the fake killed mid-turn; the client reconnecting; the thread resumed and merged.

### 4. The store and the tabs *(done)*
- **`src/app`:** agent tabs per session, kept in `agent-tabs.json`; `newConversation` (zellij
  tabs already have `newAgentTab`), `showAgentTab`, `agentSend`, `agentInterrupt`,
  `agentAnswer`, `closeAgentTab` intents; each tab's summary in the snapshot
  (title, state, waiting on the user); the cleanup rules above.
- **Attention:** a tab waiting on an approval needs the user, as an agent pane does (the badge,
  ⌘J, a notification); a turn done counts as a pane's agent done.
- **Vitest:** the store with fake clients.

### 5. The conversation view *(done)*
- One view at the terminal's place (`layout.terminal`, without the terminal's smallest-size
  rule), showing the chosen tab: the turns, the agent's Markdown, commands and diffs folded, a
  composer (Return sends, ⇧Return a new line, input methods composing aren't sent, Esc or ⌘.
  interrupts unless an overlay is open), and the approval bar.
- **e2e:** the page alone with a demo conversation (the renderer project): Markdown with raw
  HTML and an image shown inert; the composer's keys; the approval bar.

### 6. The sidebar, menus and palette *(done)*
- A session's agent tabs under it, as its agent panes are, with their state; New Codex Tab in
  the session's menu and in ⌘K; Close Tab. (Built as New Codex Conversation and Close
  Conversation: "New Codex Tab" already names a zellij tab running Codex's TUI.)
- **e2e:** This Mac with the fake app-server on PATH: a tab made, a prompt sent and answered,
  an approval clicked, interrupt, the app quit and started again with the tab and its
  conversation back.

### 7. `tessera` verbs *(done)*
- `tessera new --agent codex FOLDER` makes a tab and prints its id.
- `tessera read ID` (Markdown; `--json`), `tessera send ID TEXT`, `tessera wait ID` (until the
  turn ends or the user is needed, as for panes), `tessera approve ID KEY` / `deny ID KEY`
  (the question's key, from `read`, so an answer never reaches a question asked since),
  `tessera interrupt ID`. `tessera agents` lists the tabs too.
- In `namedBy` and `resolveFor`, so scope holds as for panes. Vitest in `cli.test.ts` and the
  runner's tests; the script end to end against the store.

### 8. agy *(done)*
- **`acp-events.ts`** (`session/update`s and `session/request_permission` into the model),
  **`acp-client.ts`**, the fake ACP agent, reconnecting with `session/load`; New Antigravity Conversation,
  `:chat agy` and `--agent agy`. The same tests as for Codex, against the fake.

### 9. Docs and the checks by hand *(done; the checks by hand are in TESTING.md)*
- ARCHITECTURE (the agents' connections, the conversation model, the view), TESTING ("Not yet
  checked by hand": a real Codex turn with a model, a real Codex on a host, a real agy, an ssh
  drop mid-turn), BACKLOG (keeping a turn through a drop), CHANGELOG, HANDOFF.

## Not in M5
- Codex's other surfaces (skills, plugins, MCP, realtime audio, review mode), images in
  prompts, forking and rolling back threads.
- Answering Codex's `item/tool/requestUserInput` and MCP elicitations in the view: they get an
  error answer, and the tab says the agent asked for something the app can't show yet.
- A warning when a host's zellij is newer than 0.46.1 is its own change.

## Verification
- `npm run check`, `npm run e2e`, `npm run e2e:packaged`, `npm run test:host` pass here;
  `check:hosts` on CI.
- No real model is called, nothing is written to `~/.codex` or `~/.gemini`, and no Codex
  daemon is started or stopped.
