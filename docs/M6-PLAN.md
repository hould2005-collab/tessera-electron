# Tessera 1.0, M6: conversations, beside the agents' own apps

*Proposed and approved by the owner on 2026-12-03, as written. Built on `feat/m6`, from
`feat/m5`, in the order decided below.*

## Context

M5 draws Codex's and Antigravity's conversations itself ([M5-PLAN.md](M5-PLAN.md)), from its
own decisions, without looking at how the agents' own apps show them. This compares five such
apps as they are on 2026-12-03, from their own docs and release notes, and proposes what
Tessera takes from them. Tessera stays a plain client beside zellij sessions: no editor, no
git, no project view.

Looked at:
- **Codex**, now a mode of the ChatGPT desktop app (since 2026-07-09). It talks to the same
  app-server Tessera does.
- **Claude's desktop app**, its Code tab.
- **Google Antigravity 2.0's app**, and agy's ACP mode as other clients use it.
- **Zed's agent panel**, the main ACP client.
- **Cursor's Agents Window.**

## What Tessera already does as they do

- **Attention.** A tab that needs you, finished or failed is in Waiting on you, the badge, ⌘J
  and a notification, as a pane is, and is news only while it isn't on screen. The others have
  the same states: Codex's Activity list and its jump key, Claude's needs-input dot, Zed's and
  Cursor's status icons and Cursor's Needs Attention group.
- **Commands and file changes.** Each keeps its command line or file name in view, its output or
  diff folded below. Codex's app hides even the names until clicked, its most reported
  complaint; Zed and Cursor keep them in view.
- **The approval bar.** It sits outside the agent's text, above a composer that stays live, one
  question at a time with how many more wait. Antigravity, Zed and Cursor also put requests
  above the composer. Tessera's shows hidden characters (`⟨U+202E⟩`) and arms its buttons
  after 600 ms; none of the others was found to do either.
- **Coming back.** An agent program that exits or crashes is started again on its own (at
  once, then waiting up to 30 s), and its tabs reloaded; a cut-off turn offers Send Again.

## What they share that Tessera lacks

| | Codex | Claude | Antigravity | Zed | Cursor | Tessera now |
|---|---|---|---|---|---|---|
| A prompt sent while the agent works | queued or steers (a setting); the queue is shown and editable | queued, shown as rows; Send now interrupts | queued, with Send Now | queued, editable; Send Now | queued, reorderable; Send now steers | Codex steers; agy refuses it, and the composer keeps it |
| An agent stuck or gone | Resume or Keep paused after a crash | Try again | a retry card; Log back in | "Exited", its error output and Retry | Retry, or what to do next | started again on its own; nothing to press when agy holds a conversation or gave up loading one (BACKLOG) |
| The plan | in the chat's sidebar | a Plan pane | a plan document in the side panel | a pinned row: current step, how many left | a pinned card | an item in its turn, which scrolls away |
| What the last turn changed | a review of the last turn | a Changes card | "N files changed", reviewed by turn | an Edits bar with counts | a summary with Review | each change where it happened |
| Keys on an approval | Return, Esc | ⌘Return from an empty composer, Esc | not found | allow and reject keys | not found | buttons only |
| Grants wider than once | for the session, or a rule | for the session, always | for the conversation, always | always, for a tool or a pattern | always run | Approve Once only (decided in M5) |
| Reads and searches | folded into one row | runs of tool calls grouped | steps folded under "Worked for…" | each a card | "Explored N tools" | each its own row |
| The composer | images, @ files, /, model | the same | the same | the same | the same | text |

## Steps

Each is a commit with its docs and its CHANGELOG line, its decisions in `src/core` with Vitest
cases, reviewed before it lands.

### 1. One queue for prompts sent while the agent works (done)
- Return while a turn runs puts the prompt in the tab's queue, shown above the composer: each
  row its text, Edit (back into the composer) and Remove; Send Now on the first.
- The store keeps the queue per tab, so it goes when a turn ends on a tab that isn't shown; the
  page gets new asks for it besides its four. Not across restarts.
- When a turn ends done, the first queued prompt goes. A turn that fails, is stopped or is cut
  off keeps the queue, for the person to send or clear; so does a drop.
- A turn that ends with prompts still queued isn't finished news; the last one's end is.
  `tessera wait` waits for the queue too.
- Send Now, Codex: steers the running turn (`turn/steer`, what Return does now). A turn that
  can't be steered (a review, a compaction) keeps the prompt queued.
- Send Now, Antigravity: stops the turn, and sends once agy has answered the stop. If it hasn't
  within 30 s the conversation is held, as now, and the prompt stays first in the queue. If a
  real agy takes a prompt mid-turn (Google's ACP page says it steers), the client's one prompt
  a turn (`AcpSession`) changes first.
- This reverses M5's refusal for agy ("one queued would wait unseen, and be lost with a drop",
  ARCHITECTURE): the queue is shown, and kept through a drop. It replaces the composer's held
  line (`composerHeld`).

### 2. A way back when an agent is stuck (done)
- Where it isn't started again on its own, the tab's note offers Start Again: an agy that never
  answered a stop, a load that timed out, an agent installed since the host's last check.
  Start Again starts that host's program again and reloads its tabs.
- With other tabs on the host, it asks first: their running turns are cut off, and an agy that
  can't load a session ends every agy conversation there.
- The note shows the last lines the program wrote to stderr, as host text (`visibleControls`).
  Now one line is kept, and only if written in the 5 s before it exited.
- A failed turn offers Send Again, as a cut-off one does.
- Takes three BACKLOG items off: the agy that never answers a stopped prompt, the conversation
  agy was slow to open, and agy installed by hand showing only after the host connects again.
- As built: Start Again isn't offered for an agy that can't load sessions (it would end them,
  not free them), so that agy's held conversation stays in BACKLOG; there is nothing to ask
  for an agent that wasn't found, as none runs; and agy installed by hand shows in the menus
  once a start finds it, while a host with no agy tab still waits for its next check.

### 3. The plan in view (done)
- The last turn's newest plan is a line above the composer, "Plan · 2 of 5 · Fix it", which
  opens to its steps; a plan with no steps (Codex's plan text) shows its first line. It stays
  in its turn too.

### 4. What a turn changed, at its end (done)
- A turn that changed files ends with a row, "3 files changed +12 −4", which opens to the
  files, each to its diff; a file's name opens it in the viewer, as a link in the text does.
- The counts are a line diff worked out in core: agy's diffs are one hunk from the first change
  to the last, and a file edited twice in a turn is counted once. For Codex, its whole diff of
  the turn (`turn/diff/updated`, not read now).
- No revert and no staging: git in the session's terminal does those.
- As built: a file changed twice is one row with both diffs, its counts summed (a line
  changed and changed back counts twice; Codex's turn diff, when it has one, doesn't). The
  row is for a turn that has ended, stopped and cut off ones too. `tessera read` says it.

### 5. The sidebar line keeps its title (done)
- The words "Codex conversation" are there so the line isn't read as the agent's own pane.
  A small chat mark (a new icon) before "Codex" says that instead, so the line reads
  "Codex · hello" after it, and the title has the room. The inbox and the tooltip keep the
  full words. Takes the BACKLOG item off.
- As built: the item is narrowed, not taken off: at 200 px a long Antigravity title with its
  state still has little room (BACKLOG).

### 6. A key on the approval bar (done)
- ⌘Return approves once, only from an empty composer and once the buttons are armed (the
  bar's armed state moves up to the page). Deny stays a click, and Esc stays Stop.
- As built: "empty" is nothing at all, a space included. A key held down doesn't approve,
  and the buttons and the key wait again when the page comes back into view or gets the keys.
  The conversation's keys (Return, Esc and ⌘., ⌘Return) are in the shortcuts list too.

### 7. Reads and searches together (done)
- A run of reads, listings and searches in a turn shows as one row, "Read 4 files, 2 searches",
  which opens to them. Codex: its items' `commandActions` (`read`, `listFiles`, `search`; in
  `test/fixtures/codex/schema`), not kept now. ACP: the `read`, `search` and `fetch` tool kinds.
  Other commands and file changes keep their own rows.
- As built: a single look is a row too ("Read parse.ts"), the thinking between looks goes in
  the run, a declined one stands alone and failed ones are counted ("1 failed": a search that
  finds nothing fails). `tessera read` lists them one by one.

Codex's record of a thread after a restart has its messages only, so steps 3, 4 and 7 show for
the turns the app saw live, as commands do now. agy's replay is as M5 found it.

## Not in M6

- Images and files in prompts, @-mentions, slash commands, model and effort pickers. All five
  have them; each is a plan of its own once the owner says which.
- Comments on a diff or a plan, sent with the next prompt (Antigravity, Claude, Codex, Cursor).
- Reverting changes, worktrees, forking, dictation, and a choice of how much of each turn to
  show (Claude's three views, Cursor's densities).
- Grants wider than once (decided below).

## Decided (the owner, 2026-12-03)

1. **Return while a turn runs** queues the prompt, for both agents; Send Now steers or stops.
2. **`tessera send` while a turn runs** queues it as the composer does; `--now` steers.
3. **Approvals stay Approve Once only:** an agent may run on any host, and the bar is the only
   gate the app gives.
4. **The order:** 1, 2, 3, 5, 4, 6, 7.

## Checks by hand this adds

- A real agy: whether a prompt sent mid-turn steers it, and what Stop does then (step 1);
  whether it has `loadSession` (step 2).
- agy's terms for a client like Tessera. The only answer found is a forum reply not marked as
  Google's (2026-11-09): the `agy acp` binary unmodified, one user, interactive, Gemini models.
  Tessera runs it that way. The owner should check.
- A real Codex's plan updates, its turn diffs and its `commandActions` (steps 3, 4, 7). The fake
  sends them as the schema has them (its "edit:" and "look" turns), not as Codex was seen to.

## Verification

- `npm run check`, `npm run e2e`, `npm run e2e:packaged` and `npm run test:host` pass here;
  `check:hosts` on CI.
- The fakes learn what the steps need (a queue's turns, plans, turn diffs, an exit with
  stderr, read and search actions); no real model is called.
- The e2e's pictures show each new piece, looked at before the step lands.
- ARCHITECTURE's Agent tabs section changes with each step (the page's asks, the composer).

## Sources

All read on 2026-12-03; most pages carry no date, and release notes are dated by entry.
- Codex: learn.chatgpt.com/docs/app, /docs/prompting, /docs/code-review.md,
  /docs/notifications.md, /docs/permission-modes, /docs/reference/commands.md,
  /docs/whats-new.md, /docs/app-server.
- Claude: code.claude.com/docs/en/desktop, claude.com/docs/cowork/changelog,
  claude.com/blog/claude-code-desktop-redesign (2026-04-14).
- Antigravity: antigravity.google/docs/changelog, /docs/permissions, /docs/review-changes,
  /docs/implementation-plan, /docs/side-panel, /docs/ide/extensions/acp.
- Zed: zed.dev/docs/ai/agent-panel, /docs/ai/external-agents, /docs/ai/parallel-agents, and
  `crates/agent_ui` in its repository.
- Cursor: cursor.com/docs/release-notes/agents-window, cursor.com/changelog/3-0.
- ACP: agentclientprotocol.com/protocol/tool-calls.
