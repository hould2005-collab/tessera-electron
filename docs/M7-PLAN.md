# Tessera 1.0, M7: the terminal's tabs, panes and keys become Tessera's

*Asked for by the owner on 2026-12-03 ("start completing this long-term shape"), after the
discussion that set it out. Built on `feat/m7`, from `feat/m6`. Steps 5 on are drawn up again
from step 4's results before they start.*

## Context

zellij works in modes. Unlocked, it takes a dozen Ctrl and Alt chords (⌃P ⌃T ⌃N ⌃O ⌃S…) that
nvim and the agents also use, so Tessera starts every pane locked and only ⌃⇧G is zellij's.
Then each zellij move costs ⌃⇧G, the move's keys and ⌃⇧G again, and the owner uses the mouse
instead. tmux takes one chord (⌃B) and every action is two keys.

Under that are three things an adapter over the whole of zellij can't fix:
- Two sets of tabs in one window: Tessera's (sessions, conversations) and zellij's.
- Two key systems: Tessera's ⌘ keys, and zellij's modes.
- The screen is zellij's web client patched by `src/shims` (about 1,000 lines), pinned to
  zellij 0.46.1 because the web client isn't an interface zellij keeps (AGENTS.md rule 6).

64 of the 150 files in `src` name zellij today.

## The shape

The terminal, split into three layers:

1. **Drawing a terminal** (a program's output into characters on screen): xterm.js, which
   zellij's web client already uses. Never Tessera's own.
2. **Holding sessions on a host** (the programs kept running when the app quits, ssh drops or
   the Mac sleeps; their output kept for when the app comes back): behind one interface, so
   it can be swapped. zellij today; tmux's control mode, which exists for a native UI over
   tmux (iTerm2's tabs); or a small holder of Tessera's own.
3. **What the person sees and touches** (tabs, splits, focus, keys, selection, scrollback
   search, the tab bar): Tessera's, drawn by the app, every key on ⌘.

## Constraints

- 1.0 still has to replace 0.2 (M4's switch): zellij sessions keep working throughout. The new
  kind of session lives beside zellij's, chosen per session, until nothing needs zellij.
- A holder of Tessera's own is a program installed on each host. AGENTS.md rule 5 allows only
  `config.kdl`, `bin/tessera` and a socket (and zellij through the app's install): the rule
  changes with the owner's OK when that step lands, not before.
- Hosts may have no Node (the Docker hosts don't) and dash for `sh`.
- Development and tests in the dev and test profiles only.

## Steps

Each is a commit with its docs and, when someone using the app would notice it, its CHANGELOG
line; decisions in `src/core` with Vitest cases; reviewed before it lands.

### 1. ⌘ keys for zellij's tabs and panes
On today's sessions, so the daily problem goes now; the same keys carry over to step 6's tabs.
⌘ never reaches a program in a terminal, so zellij can stay locked.
- ⇧⌘] and ⇧⌘[: next and previous tab (Safari, Terminal, iTerm2).
- ⌥⌘1 … ⌥⌘9: a tab by its place (⌘1–9 stay the sidebar's, as in 0.2).
- ⌥⌘T: a new tab with a shell, in the session's folder (⌘T stays the agent's).
- ⌘D and ⇧⌘D: a new pane to the right and below (iTerm2's).
- ⌃⌘← → ↑ ↓: focus the pane that way (⌥⌘↑↓ stay the sidebar's, as in 0.2).
- In a Terminal menu and the shortcuts list. With a conversation in front, the terminal
  comes back first. The app runs `zellij action` on the session, as it does to show an agent.

### 2. A tmux-style prefix for the rest
⌘ covers the moves made many times an hour; the rest (resize, move or zoom a pane, rename a
tab, scroll) would each be another ⌘ chord, and ⌘ doesn't reach zellij from a plain
terminal over ssh. zellij 0.46.1 has a tmux mode: the prefix, then one key, and back to locked
by itself. The prefix is ⌃Space (the owner's choice; ⌃B is tmux's, but nvim's page-up), and
twice sends it on to the program (LazyVim grows its selection with it). macOS takes ⌃Space
for input sources unless that shortcut is off or moved. ⌃⇧G stays for zellij's full modes.
No key after the prefix closes anything, and every other key typed leaves it, so a stray
⌃Space costs one key (zellij's own tmux mode closes the pane on x, and waits on a key it
doesn't know). In step 6 the prefix moves into Tessera with the same keys.

### 3. The holder interface
What the app asks of a holder, read off what it asks of zellij today: list sessions with their
state; create one in a folder; tabs and panes, their names and focus; write to a pane; read its
screen and scrollback (previews, `tessera read`, attention); resize; new tab and pane; close;
end. zellij behind it, with no change in behaviour. Types and decisions in `src/core`, the
zellij side in `src/host`.

As built (the design read every call the app makes to zellij):
- `SessionHolder` in `src/core/holder.ts`, with `view(session)` as the one place main learns how
  a session's terminal is shown (`{ kind: 'page', port, url }` for zellij's web client; step 5
  adds the other kind). Sessions keep Tessera's names, panes and tabs the holder's numbers.
- Resize and close have no caller today (zellij's page resizes; no app code closes a pane), and
  the app reads three views of `list-panes` (agents, pane rectangles, the focused pane), not a
  tree: these wait for step 4's choice. So do holder-neutral notions of zellij's web client
  (tokens, refusals, sharing, themes), which stay zellij's.
- Built with no change in behaviour: the interface; its decisions out of `Host`
  (`sessionStatus`, `agentsAfterPoll`, `sameAgents`); the two places the store and main reached
  into zellij closed (the focused pane for a paste, the page's port), with a lint rule for
  `zellijPath`, `runZellij` and `localPort` in `src/app` and `src/main`; one argument order
  (session, then pane); and `Host implements SessionHolder`.
- Left for step 5: splitting `Host` into the connection and a `ZellijHolder`. zellij runs
  through the connect flow (the probe looks for it; the web server, the tunnel to its port and
  the sign-in are its), so the split means an interface for what a holder needs of the
  connection, which is better drawn from two holders than from one. The design for it: a
  `ZellijHolder` takes zellij's state (path, version, web server, token, pages, port, list,
  agents, shown tabs, the moves' and themes' chains, both polls) and its verbs; a `HolderHost`
  gives it `run` and `runDirect`, a stream for watches, a hidden client, the tunnel, the token's
  name, ready and reconnect, and the host's events; `Host` stays the facade the store calls, and
  routes by session.

### 4. A pane drawn by Tessera (prototype)
In `test/spikes`, not the app: xterm.js in a view of its own, fed by
- (a) tmux's control mode (`tmux -CC`), on This Mac and over ssh to a Docker host;
- (b) a small holder of Tessera's own: the last few MB of each pane's output and the few modes
  programs switch (alternate screen, mouse, bracketed paste), replayed into a fresh xterm.js
  on reconnecting.

Each tried with nvim, Codex's and Claude Code's screens, a long build log, wide characters, a
resize, an ssh drop and a reconnect, and the app quit and started again. Results in
TESTING.md; the holder chosen, with its reasons, here.

### 5. The chosen holder, built (drawn up after step 4)
### 6. Tessera's tabs and panes for the new kind of session (drawn up after step 4)
The same keys as step 1 and the prefix of step 2; selection, copy, search, links, file drops
and previews as the terminal page has them now.
### 7. `tessera` and the agents on the new kind (drawn up after step 4)
### 8. New sessions of either kind, side by side; e2e and Docker host checks (drawn up after step 4)
### 9. zellij goes when nothing needs it (after the switch from 0.2)
