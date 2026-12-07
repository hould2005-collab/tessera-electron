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

- 1.0 shares nothing with 0.2 ([ISOLATION.md](ISOLATION.md), 2026-12-07): its own bundle id,
  folders and host root, and no file of 0.2's read. The owner ends 0.2 and its zellij
  sessions by hand before the first 1.0 release, so no zellij session has to keep working
  through a switch, and the first release has only hold's sessions. Until step 9 lands, zellij
  stays in the code, and hold is still switched on by `TESSERA_HOLDER=hold` in the dev and test
  profiles only.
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
  - As built (step 5, commit 1): as designed, with the hidden client, the tunnel and the
    token's name in `ZellijHost`, a piece of the interface for zellij alone. zellij's part of
    the connect flow moved with it (`ZellijHolder.connect`); the probe and the moment the host
    is ready stayed `Host`'s.

### 4. A pane drawn by Tessera (prototype)
In `test/spikes`, not the app: xterm.js in a view of its own, fed by
- (a) tmux's control mode (`tmux -CC`), on This Mac and over ssh to a Docker host;
- (b) a small holder of Tessera's own: the last few MB of each pane's output and the few modes
  programs switch (alternate screen, mouse, bracketed paste), replayed into a fresh xterm.js
  on reconnecting.

Each tried with nvim, Codex's and Claude Code's screens, a long build log, wide characters, a
resize, an ssh drop and a reconnect, and the app quit and started again. Results in
TESTING.md; the holder chosen, with its reasons, here.

As tried (`test/spikes/m7`; TESTING.md, "The holder prototype"):
- What ran:
  - tmux's control mode, on This Mac;
  - `hold`, a holder of Tessera's own, on This Mac and over ssh to the Alpine host.
- With stand-ins for the agents, both brought back what a client attached all along had shown:
  after a quit, a dropped connection and a resize, for the agents' kinds of screen, a long log
  and nvim.
- Not tried: the real agents, and tmux over ssh (the test hosts have no tmux).

**The choice: `hold`.** Proposed with these results, and chosen by the owner on 2026-12-03
("hold"), with AGENTS.md rule 5 to change in step 5 so that the app may write its binary on
hosts.

Why:
- **One emulator.**
  - tmux keeps a screen of its own, and it and xterm.js disagree after resizes and on CSI 3 J.
    A reattach shows tmux's version, and it lost the background nvim paints.
  - tmux also answers the programs' queries itself, so the page must swallow its own answers
    and tell tmux the colours.
  - tmux reports neither bracketed paste nor focus reporting.
  - With `hold`, the page's xterm.js is the only terminal: what comes back is what was shown.
- **It goes where the app goes.**
  - The test hosts have no tmux; there is no official static tmux; installing one takes a
    package manager and root; and versions vary by host.
  - `hold` is one static binary per platform (about 4 MB, 3 MB stripped), built from the
    repository with Go's standard library and no downloads. It is pinned like zellij, and
    written by the app on connect like `bin/tessera`.
- **It is small enough to own:** about 1,070 lines, with the PTYs through `syscall` on macOS and
  Linux.

What it costs, and how step 5 meets it:
- **No screen on the host.** While the app is connected, it keeps a terminal for every pane:
  the page's, or a headless one for a pane not shown. That terminal answers the programs'
  queries and gives previews, `tessera read` and attention their screens. While no app is
  connected, `hold` answers DA1, DSR 5 and the colours the app last gave it. A program that
  asks where the cursor is then waits out its own timeout (2 s for the stand-in).
- **A budget, not a screen.** Past the budget, a full-screen program comes back through a forced
  redraw, and the main screen under it is lost. Start at 4 MB per pane (about 60,000 lines of a
  build log) and tune.
- **What the review left.** A program that exits while no app is attached takes its output and
  status with it; a connection that died without closing stops hold answering for itself; the
  forced redraw's 30 ms; input written from the connection's reader; and modes a cut replay
  doesn't put back (TESTING.md lists them). Step 5 keeps an exited pane until the app has seen
  it, and adds a keepalive.
- **Packages instead of zellij's copy:** `@xterm/xterm`, its fit, webgl and unicode11 addons,
  and `@xterm/headless`, from npm. They are downloads: step 5 names them, with their sizes,
  for the owner's OK before adding them. (Added: the 6.0 line, below.)

tmux could later sit behind the same interface as a second holder, for hosts where it is
wanted.

### 5. The chosen holder, built
Drawn up on 2026-12-03 from step 4. Nothing a user sees changes until the new kind is switched on:
`TESSERA_HOLDER=hold`, read only in the dev and test profiles, until step 8.

What the code sets:
- An ssh connection has 10 sessions, shared by channels, watches and agents (`sessionLimits`),
  so one `hold attach` per pane won't fit. Instead there is one relay per host, `hold link`, as
  a new use.
- The shell channel takes no input (`channel-loop.sh`), so the binary goes by `runDirect` with
  input, as `installZellij` sends zellij's archive.
- The probe is 0.2's byte for byte and already says `uname -sm`; hold's check is a script of
  its own.
- Socket paths have 104 bytes, so a server binds a short name in its folder.
- `state.json` is 0.2's: a new key is written only when set, as `fullAccess` is.

The session model: **one hold server per session, holding its panes.** It keeps the session's
name, folder and panes, and one opaque layout (at most 64 KB, with a revision) that the app
writes. Tabs and splits live there, so a quit, a reconnect or another Mac gets them back. An
ended session stays, with its panes' last output and status, until the app has seen it, and is
never resurrected.

Commits:
1. **`Host` split** into the connection and a `ZellijHolder`, with no change in behaviour.
   - `src/host/zellij-holder.ts` takes zellij's state and verbs, as step 3 listed them.
   - `HolderHost` gives a holder `run`, `runDirect`, a stream, the side, the state, reconnect,
     the log and the host's events (and to zellij alone, the tunnel, the token's name and the
     hidden client).
   - `Host` stays the facade and routes by session; `ListedSession` gains its holder.
   - As built: `src/host/holder-host.ts` and `zellij-holder.ts`, with `ZellijHost` for what is
     zellij's alone; the routing is `mergeLists`, `holderFor` and `mergeAgents` in
     `src/core/holder.ts`, and `HolderKind` names `hold` already so they could be written for
     two. Kept in `Host`: the probe (it also finds the home folder and the system), installing
     zellij, and an agent's and an editor's tab (its own verbs on `newTab`). The client count,
     sharing and Day and Night aren't routed: they go to zellij. `sessions` stays 0.2's parser
     (test/oracle), so the holder marks its list (`listedBy`). The same checks pass as before
     it, with ten more cases in test/core.
2. **hold at `hold/`** (moved from the spike, its own Go module).
   - Sessions of several panes, with pane ids in the frames, opening and closing panes,
     `list`, the layout (`get`; `set` only at the revision read), `link`, and
     `TESSERA_SESSION` and `TESSERA_PANE` in each pane.
   - The review's fixes:
     - an ended pane kept until seen;
     - a keepalive, which main answers;
     - input through its own queue, never blocking the reader;
     - the forced redraw's size put back when the program draws, within 500 ms;
     - soft reset, insert mode, character sets and C1 among the modes a cut replay puts back;
     - the colours the app last gave, answered while it is away.
   - `scripts/hold.sh` builds darwin and linux, arm64 and amd64, with a build id from the
     sources, and a manifest. `npm run check` runs `go vet` and `go test`; CI gets Go.
   - The spike's hold half goes; its results stay in TESTING.md.
   - **As built:**
     - `hold new|list|link|kill|version`, about 1,920 lines without its tests (1,070 as the
       prototype), 3.1 to 3.2 MB a binary. ARCHITECTURE.md, "hold", has the model and the
       protocol (version 1).
     - Sockets are named by a hash of the session's name, so a name finds its socket without
       a list, and two servers can't take one name.
     - A client attaches pane by pane, each with its size, so a replay is sent only for a
       pane the client wants.
     - One driver per pane is the newest driver to attach; the one before is told and can
       take the pane back. Whether a second Mac takes a pane on a key or on focus is the
       app's to decide (commit 4).
     - Closing a pane (`c`) and having seen its end (`k`) are two frames: a closed pane goes
       without waiting to be seen.
     - The budget is now kept to the byte (the prototype dropped whole reads, so one read
       larger than the budget emptied the history).
     - `attach` and `info` went: `link` and `list` do their work.
     - After its review: the keepalive counts from when a ping is written, so a slow replay
       isn't dropped; `new` and `list` lock the sockets' folder; budgets (1 KB to 64 MB) and
       sizes are bounded; the budget counts each read's frame; an open's fork runs outside
       the lock, so a failed open uses an id; the forced redraw waits at least 50 ms; the
       build no longer stamps the checkout, and swaps `out/hold` in whole.
     - Checked by `hold`'s Go tests on This Mac and, as a Linux arm64 test binary, in the
       Alpine and Debian test images. Not run: Linux on amd64, and anything over ssh (the
       app's side comes in commits 3 and 4).
3. **Shipped and installed; sessions listed, started and ended.**
   - electron-builder puts the binaries in Resources (signed with the app).
   - On connect, with the switch on, the app checks `bin/hold`'s build id and, if it differs,
     writes the binary beside it and moves it into place, so running servers keep theirs. A
     failure never fails the connect.
   - `HoldHolder`: list, start, kill and delete.
   - A name is one session: starting one refuses a name any holder lists. A name two holders
     list anyway (0.2 opening the same folder) is the running one's today (`mergeLists`), which
     can change between lists; commit 3 settles it. `clientCount`, `shareSession` and
     `setTheme` go to the session's holder, not straight to zellij.
   - Checked: `test:host` (start, quit, list again, kill); `check:hosts` on both hosts (a
     session outliving its ssh, no rewrite on the same id); the packaged app's signature.
   - AGENTS.md rule 5 changes here.
   - **As built:**
     - **The switch.** `chooseProfile` reads `TESSERA_HOLDER` for dev and test only
       (`Launch.holder`; another value is refused at launch); main gives the store the
       binaries' folder (`process.resourcesPath/hold` packaged, `out/hold` otherwise), the
       store gives it to each `Host` (`HostDeps.hold`), and a `Host` with it makes a
       `HoldHolder`. Nothing below main reads the environment.
     - **Shipped.** `scripts/build.sh` runs `scripts/hold.sh` after `electron-vite build`,
       and `extraResources` carries `out/hold`. Signing signs the two macOS binaries again,
       so they no longer match the manifest's size and sha256; the app sends the file's own
       length, and the build id is what it checks.
     - **Installed** (`src/core/hold.ts`, `hold-scripts.ts`, `src/host/hold-install.ts`):
       `bin/hold version` over the channel, and on another build id the binary by
       `runDirect`, into `bin/hold.$$`, its size and its version line checked, then `mv -f`.
       When a write fails and the hold there speaks the app's protocol, that one stays in
       use; otherwise the host's new sessions are zellij's (`Host.fresh`), with the reason
       in web.log.
       - Not as planned, after the review: the check runs once the host is ready, not as a
         step of the connect, so a 3 MB write over a slow link holds nothing up; zellij's
         sessions show first and hold's when the check is done.
       - A host that wasn't reached (a refused session, a timeout, a lost connection) is
         not a host without hold: the state is unknown, the list and the poll stay, the
         check is made again at each poll, and a start refuses meanwhile rather than going
         to zellij.
       - A write the host turned down, or that timed out, is remembered by build id for
         this run of the app, so a `noexec` home or a slow link doesn't get the binary at
         every reconnect or poll.
       - Unknown has an end: three timeouts in a row of the check or the list make hold
         unusable until the next connect, with its last list kept and new sessions in
         zellij.
     - **`HoldHolder`** (`src/host/hold-holder.ts`): `hold list`, `new` and `kill`, with its
       own poll. `hold list` asks every server at once and names one that didn't answer
       (`answering: false`); such a server keeps the session it had. `hold new` ending with
       0 is a start, whatever the list after it says. A session's shell is the one zellij's sessions run (`preferredShell`: zsh
       where the host has it, else the login shell), not always the login shell, so the two
       kinds of session and the editor probe agree. Its first pane is 80×24 until a terminal
       attaches. A session whose panes have all ended lists as ended (`exited`), which the
       sidebar shows as it shows a zellij session kept to resume; what Resume does for it is
       commit 4's.
     - **One name, one session.** `Host.startSession` refuses a name any holder lists
       (`startProblem`), asking both holders again first when there are two. A name two
       holders list stays with the holder that had it while that holder lists it; one new
       to both is the running one's, else zellij's. Who had it is taken only from a list
       made when both holders had listed on the connection (`MergedSessions`): zellij lists
       first, and would otherwise keep an ended name from the session running in hold.
       Nothing of that is kept across a start of the app: there a name both run is hold's.
       The store acts on a host's list (the session shown again at launch, agent tabs of
       sessions gone) only once it is whole (`Host.listComplete`).
     - **`clientCount`, `shareSession` and `setTheme`** are in `SessionHolder` now and go to
       the session's holder. hold's answer the connections it lists, nothing to share, and
       nothing to switch.
     - **Checked:** `check`, `test:host`, `check:hosts`, `e2e` and `e2e:packaged`
       (TESTING.md, "hold"). Beyond the plan: the packaged build started with the switch on
       writes hold from its Resources on This Mac. Not run: the amd64 binaries, a real ssh
       host, and the dev app with the switch (TESTING.md, "Not yet checked by hand").
4. **The link and the view.** `@xterm/xterm` and its fit, webgl and unicode11 addons come in.
   - `TerminalView` gains `{ kind: 'panes' }`. The terminal pool loads the app's own page
     with its own preload, and keeps what isn't zellij's: views, bounds, file drops, looks,
     keys.
   - Bytes go from `hold link` (local or over ssh) through main to the page, and input and
     resizes back. The page acknowledges what it has drawn, so hold stops sending to a page too
     far behind.
   - One pane fills the view; step 6 adds tabs and splits.
   - Checked: frames across split reads, acknowledgements, paste brackets and key bytes in
     Vitest; a dropped link replayed in `test:host`; an e2e with the switch on.
   - Left by commit 3 for here: **an ended hold session has no way on.** It lists as ended,
     so the sidebar offers Resume as for a zellij session, but hold starts nothing again and
     there is no view yet, so Resume leads nowhere, and a new session of that name is
     refused while the ended one is listed. Decide with the view: show its last screen and
     then let it go (`hold kill`, as Delete does now), or start a new one in its place.
   - **As built, in two commits. 4a, the link and writing to a pane:**
     - `src/core/hold-frames.ts` (the frames, read across reads split anywhere, with a
       limit), `hold-link.ts` (`LinkMux`: channels, the hello, the pings answered),
       `pane-feed.ts` (`PaneFeed`: one terminal's pane, from the hello to its end) and
       `pane-bytes.ts` (keys and pastes as bytes); `src/host/hold-link.ts` runs the process
       through `HolderHost.duplex`, and `HoldHolder` starts it, starts it again, and has
       the verbs. ARCHITECTURE.md, "Hosts", has how each works.
     - **A channel per attached pane and per write, not per session.** hold makes a client
       its driver pane by pane and replays on attach, so a connection of its own is the
       only way to let one pane go and attach it again (4b's flow control) without
       disturbing the others. A session's server sees a few more clients.
     - **The budget:** `holder` is a use of its own, at most 1, and with the agents leaves
       one session free; a host whose link runs has room for one agent fewer when the
       channels and watches are all taken.
     - **A second Mac takes a pane on a key**, not on focus: the terminal that isn't the
       driver takes the pane with its next input.
     - **Key names become legacy bytes** (what xterm writes with no protocol asked for).
       zellij chose the form each program had asked for; the app's verbs don't know a
       pane's modes until commit 5's headless terminal, so Shift+Enter and the like go as
       the plain key.
     - Not in the plan: a write waits for hold to have read it, so `tessera send` to a pane
       that has gone, or a program that reads nothing, says so rather than ending well.
     - **After its review:** the mark is a frame only its sender is answered (`toHold.sync`),
       not a layout query, whose answer any client's change also brings; `send` writes its
       Return 0.2 s after the paste; a write that timed out after its input went says it
       may have been written; a new tab's pane that opens after its job gave up is closed,
       and its tag names the app's run; a link silent for 15 s is started again; the
       link's pipe has a queue on the app's side, pongs first (`LinkOut`); the link's ssh
       session is freed when the link is stopped; a verb's write goes through the pane's
       terminal also during its replay, so the pane is never taken from it; `keys` follows
       application cursor mode; one write is at most 768 KB.
     - Checked: Vitest (frames split inside the header and the length, over-long frames,
       the link's channels and pings, the feed, key names, pastes, the budget;
       `HoldHolder` against a link and sessions kept in memory, `test/support/sim-hold.ts`);
       `test:host` (`hold-link.test.ts`: the verbs with no terminal, a round trip, a resize,
       the link killed and the pane replayed, a server pinging every 300 ms kept for 2.5 s,
       an end seen); `check:hosts` (the link as one ssh session on Debian and Alpine, a
       write and a round trip through it, the link killed on the host and started again).
   - **4b, the view:**
     - `TerminalView` is `page` or `panes`; `HoldHolder.view()` is `panes`, never null. The
       pool makes the same view with `src/preload/panes.ts` and loads `panes.html`
       (`src/renderer/panes.ts`); the decisions are `src/core/pane-page.ts`.
       ARCHITECTURE.md, "The app's own terminal page".
     - **Flow control is the feed's** (`PaneFeed`, `behindLimit` 4 MB of live output not
       drawn): the channel is let go, a new one holds its place without attaching, keys
       typed meanwhile take the pane and go (since commit 5 the headless terminal drives
       until then), and the pane is attached and replayed when the page has drawn what it had.
     - **Keys are not as zellij's page had them.** That page sent kitty's form and zellij
       translated. Here the page writes legacy bytes, and kitty's first level for a program
       that asked, keeping the flags itself since xterm.js 6.0 has none. Not in the plan.
     - **The ended session's way on** (left by commit 3): its view shows the last output and
       the status; shown, it is seen (`k`) and hold lets it go; Return closes the view, and
       the row is a folder to start in again. Resume on one that ended while the app was
       away does the same. Nothing is started in its place.
     - **`redraw`** is passed to the page and noted only: hold's forced redraw is output.
     - **After its review:** hold's parser keeps kitty's keyboard flags and a cut replay
       puts them back; a pane that ends while its terminal is behind is attached first,
       and `k` waits until the page has drawn up to the end of the replay it names; a
       paste over 768 KB is refused whole with a note; the line that says why the pane
       waits lies over the terminal instead of taking a row; a view made for the wrong
       kind of page is made again once its session is listed; typed input past 256 KB
       during a replay goes whole from there on; the terminal's answers are dropped while
       it replays or is behind.
     - **After the review of those fixes:** a verb's write goes between two marks, so a
       refusal of what was typed in the terminal isn't taken for the verb's; hold refuses
       input to an ended pane (`e`, "ended") instead of dropping it, so a verb isn't told it
       went; a terminal isn't paused while a write waits for its marks; a write that times
       out while it waits for a replay is taken back; a new tab's pane is closed when hold
       doesn't say it has read the tab's line; a link whose start failed isn't ended again
       15 s later; a cut replay puts back the alternate screen's keyboard flags also when
       the program has left it; the link's ssh session goes back to the budget when its
       process closes, unless its connection has gone.
     - Found while building it: a page measured before it is laid out says 2×1, and a pane
       attached at that has its shell redraw for it, into the history (zellij's page had the
       same at zero size). The page now measures after `load` and says no size under 10×3.
     - Not carried over from zellij's page, for step 6 or later (BACKLOG.md): hover previews
       and clickable paths, Open File's list, plain URLs as links, and the folder a dropped file goes to (`focusedPane` is step 6's).
     - Checked: `check`, `test:host`, `check:hosts`, `e2e` and `e2e:packaged` (TESTING.md,
       "hold").
5. **Headless terminals.** `@xterm/headless` and the serialize addon come in.
   - A pane not shown keeps a headless terminal, for `screen`, `watch` and answering queries.
   - Exactly one terminal answers for a pane: the page's while it shows it.
   - **As built:**
     - Every pane listed has a headless terminal in main (`PaneMirror`,
       `src/host/pane-mirror.ts`; decisions in `src/core/pane-mirror.ts`), shown or not,
       10,000 lines of scrollback. ARCHITECTURE.md, "The app's headless terminals".
     - **hold gained a standby attach** (`a` with `standby`): a client that drives a pane
       only while nothing else does, never sets its size, and gets the pane back, oldest
       first, whenever its driver goes. The headless terminal attaches so. hold, not the
       app, decides which terminal answers.
     - **hold's protocol is 2:** a server of 1 would take the standby attach for a driver's.
       A session an older hold started is listed with its protocol; the app keeps no
       terminal for it and says so when it is read or written to (BACKLOG.md).
     - **Not as planned:** the headless terminal stays attached under a page instead of being
       switched for it, so a shown pane's output comes over the link twice (BACKLOG.md). The
       switch would have to hand the pane between two of the app's terminals at the right
       byte; this has nothing to switch.
     - `screen` and `watch` read it, as `dump-screen` gave them; `keys` and `send` follow
       the modes it has read, kitty's first level included, which commit 4a left for here.
       A verb with no page on the pane, or whose page is behind, writes through it, so the
       pane keeps a driver. A page that falls behind no longer takes the pane until a key is
       typed: the headless terminal answers meanwhile.
     - After the review: a watch ends `lost` when the link goes down (`wait --quiet` would
       have taken the silence for quiet) and isn't begun while it is down; a headless
       terminal that gave up with its pane still listed isn't made again until the next
       connect; none is made by a list that ends after the connection went; OSC 10 with
       `?;?` is answered for each colour asked.
     - The serialize addon came in with the other packages and isn't used yet: its output is
       a stream to replay, not lines.
     - Checked: Vitest (`MirrorView`, dumps from a real `@xterm/headless`, the standby feed,
       kitty named keys; `HoldHolder` with sessions in memory: read, watch and its ends,
       answers only while no page drives, a page's going handing the pane back); Go
       (`TestStandby`); `test:host` (a real pane's screen read and watched, DSR 6 answered,
       and answered again once a page has gone, which fails without the hand-over).

Mapping `SessionHolder` for hold:
- In step 5: sessions, writing to a pane, reading it, the view, and `newTab`'s verb.
- In step 6, from the app's layout: shown tabs, focus, pane spots, the focused pane and the
  moves.
- In step 7: agents. Per pane, hold reports the command, its foreground process, its title and
  its exit status.

Asked of the owner:
- Before commit 3, rule 5's words, which add `bin/hold` and its sockets in `hold/`. Those
  sockets stay while sessions run, not only while connected. The owner agreed on 2026-12-03
  ("Yes, change rule 5").
- Before commit 4, the npm packages, with their versions and sizes. The owner chose the 6.0
  line on 2026-12-04 ("Yes, add 6.0"), once it was clear 6.0 is the stable release (npm's
  `latest`; 6.1 is in beta): `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0,
  `@xterm/addon-webgl` 0.19.0, `@xterm/addon-unicode11` 0.9.0, `@xterm/headless` 6.0.0 and
  `@xterm/addon-serialize` 0.14.0, pinned exactly. Over 5.5, which the spike tried and
  zellij's page has: synchronized output (mode 2026, which Claude Code draws with) and
  OSC 52. Against it: the viewport and scroll bar were rewritten, Alt no longer stands for
  Ctrl, and the spike's replays were checked on 5.5, so commit 4's tests check them on 6.0.
  zellij's page keeps its own 5.5 until step 9.

### 6. Tessera's tabs and panes for the new kind of session
The same keys as step 1 and the prefix of step 2; selection, copy, search, links, file drops
and previews as the terminal page has them now.

Drawn up on 2026-12-04 from step 5, and changed after its review the same day. As in step 5,
nothing a user sees changes until step 8: hold is still only in the dev and test profiles.

What the code sets:
- hold keeps one layout per session: an opaque blob of at most 64 KB with a revision. A
  driver sets it by naming the revision it read (`L`); a stale one is refused and sent the
  new one, and every client of the session hears each change.
- hold's panes are a flat list with ids. A pane opens with `N`, ends with `x`, and goes with
  `g` once seen (`k`). The tag of the `N` that opened it is said once, in the `n` every
  client hears, and not kept. hold knows each pane's command, start folder, pid and size, not
  its current folder or what runs in it now. A frame it doesn't know is dropped unanswered.
- An attach as a driver takes the pane and sets its size; a pane goes back to a page only on
  a key typed into it (`PaneFeed.type`). A page that isn't the driver draws at hold's size.
- The page holds one xterm.js for one pane, which fills it (`PaneView` in the page, one
  `PaneHandle` from `Host.panes` in main, for the session's first running pane). Main's
  calls into the page assume that one terminal: the paste, the cursor's place for an input
  method, the resize hold, and focus on its textarea. It refuses a size under 10×3
  (`usablePane`). WebGL contexts are limited to about 16 a page.
- What the app asks of a holder for tabs and panes is `shownTabs`, `willShow`, `paneSpots`,
  `focusedPane`, `focus`, `focusPane`, `terminalMove` and `moveBusy` (step 3). `markSeen`
  and the agents are step 7's. zellij's `paneSpots` are in its one page's cells, which paths
  on screen test a word's row and column against; it caches them 3 s.
- Keys reach the page in two ways (`src/preload/key-input.ts`): a key press for what
  `keyBytes` writes (Enter, the arrows, Ctrl and the like), and text from the EditContext,
  after any input method, for what is typed (letters, digits, punctuation). The element
  sits on the cursor, for the input method's candidates.
- zellij's page had, beside the terminal: ⌘C and Copy as Plain Text, links (OSC 8 and plain
  URLs), paths on screen (underline, click, right-click menu, hover previews, Open File's
  list, each from one list of targets a row), files dropped or pasted into the focused pane,
  and zellij's scroll mode behind the prefix, with its search, `e` (the scrollback in an
  editor) and `c` (the last command's output copied). Which words of a row are targets is
  decided in the shim (`src/shims/terminal-extras.ts`), which can import nothing: shims are
  sent to zellij's page as their own source. Which of them are files on the host, tried in
  the panes' folders, is `src/core/paths-on-screen.ts`.

The model:
- **The layout is the session's; focus is each app's.** The layout has a version, and lists
  tabs (an id, a name, a tree of splits whose leaves are hold's pane ids, each split's
  shares, a zoomed pane) and the last focus as a hint. Which tab and pane a window shows is
  the app's own, as zellij kept a focus per client: two Macs can be on different tabs. The
  hint is written with a change to the layout, and read when a page first opens a session.
  A layout of a version the app doesn't know is shown flat, a tab a pane, and never written.
- **Main owns it.** One channel a session in main (a driver hello, never attached to a pane)
  reads the layout and hears panes open, end and go; it makes a pane's headless terminal on
  its `n`, so a new pane is answered at once. The page shows what main sends and sends
  intents back. Each intent is a pure function on the layout in `src/core`
  (`pane-layout.ts`). A write refused as stale is made again on the new layout from the same
  intent. Opening a pane (`N`) is not part of what is retried: it is sent once, and the
  intent that places it is the one retried.
- **Where a new pane goes is kept by hold.** `N` carries its tag and its place (a tab of its
  own, or a split of a named pane, right or down), and hold keeps both in the pane's info.
  `reconcile` takes the layout and hold's panes: a pane the layout names and hold doesn't
  have goes from the tree (a split left with one part collapses, a tab left with none
  goes); a pane hold has and the layout doesn't is placed where its info says, else in a tab
  of its own. Every Mac places it the same way, so one that hears `n` before the layout that
  places it shows what the other will write. Reconciling is local; its result is written
  only with an intent's write. A session with no layout yet is a tab a pane.
- **Who sizes a pane.** The window that last had a key, a click or a paste in a session
  drives every pane of the tab it shows, and takes them together, sized to its rects. Hidden
  tabs' panes keep their size until shown. A window that doesn't drive a pane draws it at
  hold's size from its top left, clipped to its rect, as the page does now.
- **The page keeps every pane of the session attached,** shown tab or not, so a tab switch is
  instant and the panes' questions are answered while it is open. It attaches the shown
  tab's panes first and the rest once those are live, since each attach replays up to the
  pane's 4 MB. Only the shown tab's panes have WebGL.
- **New panes** run the session's first pane's command (its shell) in the session's folder,
  as step 1's moves start them in zellij. A split or a resize that would leave a pane under
  10×3 is refused.
- **An ended pane.** One whose program ended with 0 is seen (`k`) at once, and its pane
  closes, as a shell's `exit` does (the owner's choice, below). One that ended otherwise
  stays in its place with its status, and is seen when Return is pressed in it, not when it
  is shown, so it doesn't go from under someone reading it.
- **Geometry.** Focus by direction and the neighbour a resize moves come from the tree and its
  shares, decided in `src/core` with no DOM. Paths on screen go by pane: the page's request
  for a row's paths names its pane, and they are tried in that pane's folder first. For hold,
  `paneSpots` is each pane's folder with the pane's own rect from its origin, and the pane
  folders are asked of hold at most every 3 s, as zellij's are.
- **Drags and resizes write once.** A line dragged between two panes, or `r` and the arrows,
  resize locally until release or Esc, then write the layout once and resize the programs
  once: every `L` goes to every client of the session on every Mac.

Commits:
1. **The layout, in `src/core`.** Types with a version, parse and write (at most 64 KB,
   checked, since another Mac's may be anything), the intents (new tab, split right or down,
   close, focus by direction, next pane, move a pane back or on, break a pane into its own
   tab, zoom, resize by a cell, rename, a tab by its place, next and previous tab, each with
   the smallest pane), `reconcile` with pane places, and the geometry. Vitest only; nothing
   calls it yet.
   - **As built:** `src/core/pane-layout.ts`, `test/core/pane-layout.test.ts`.
     ARCHITECTURE.md, "A hold session's tabs and panes". A closed pane's space goes to the
     part before it; the focus to the pane nearest it there, or to the tab before. A tab's
     name is cut by characters as the eye counts them (graphemes).
     - After the review: what an intent writes is always read back (shares at a mean of 1,
       nesting at most 32, tab ids in range, no zoom on a tab of one pane; a Vitest case runs
       600 intents); `reconcile` with no layout places panes as their maker does; a small
       pane may grow on a smaller page; the neighbour is never the pane itself.
2. **hold: protocol 3.** `N`'s place, kept with its tag in the pane's info; `F`, answered
   with each pane's foreground process group (`TIOCGPGRP` on the PTY), its command and its
   current folder (Linux from `/proc`; macOS from `proc_pidinfo` through `syscall`, as hold
   makes its ioctls now, or `lsof` if that proves not to work), asked when wanted and not
   kept; and an unknown frame refused with `E` rather than dropped. A session that an older
   hold started is one the app keeps no terminal for (`holdSpeaks`). Go tests on This Mac
   and the Docker hosts. Step 7's agents use the command too.
   - **As built:** `hold/main.go` (protocol 3 and its text), `hold/pane.go` (the tag, at most
     256 bytes, and the place, any JSON of at most 512, kept in the pane's JSON; hold reads
     neither), `hold/server.go` (`F` from any client; a frame not known refused "unknown",
     a lowercase one with no pane id "no pane id", a short resize "not a size"),
     `hold/foreground.go` with `foreground_linux.go` (`/proc/<pgid>/comm` and `cwd`; a
     deleted folder is none) and `foreground_darwin.go` (`proc_pidinfo` through
     `syscall.Syscall6`: `PROC_PIDTBSDINFO`'s name, `PROC_PIDVNODEPATHINFO`'s folder).
     `TIOCGPGRP` on the master works on both; a failed one falls back on the pane's own
     program. `F` gives the group leader's name, not its whole command line: enough for a
     tab's name, and both systems give it without parsing argument blocks.
     `src/core/hold-frames.ts`: `holdProtocol` 3, `PaneSpec.place`, `HoldPane.place`
     (`readPlace`), `toHold.foreground`, `foregrounds`. Go: `TestForeground` (the shell,
     then `sleep` in a folder with a space under `set -m`, then the shell again; none for an
     ended pane), `TestUnknownFrames`, `TestPanes` (the place kept, long tags and places
     refused). `test/hosts/hold-go.test.ts` runs hold's Go tests as a Linux binary in the
     Alpine and Debian images in `check:hosts`, so CI's Linux job runs them too. The
     stand-in hold gains `F` and places in commit 3, which first sends them.
     - After the review: `F`'s names and folders are read off the session's lock by one
       goroutine, in the order asked (macOS may ask a hung file system for a path); a pane
       whose program has exited is left out (its pid may be another's by then); the Docker
       test removes its container whatever happens, and runs with `--init`.
3. **The holder keeps the layout.** The session channel; the layout read, reconciled and
   written with its revision, a stale write remade; new panes through `N` with their place;
   `newTab` (the agents' and `tessera`'s) placing its pane as a tab; a pane's headless
   terminal made on `n`. Main's side of a session becomes a session handle in place of one
   `PaneHandle`: the layout and the app's focus, each pane's events by id, the page's
   intents and its size in cells, tested against the stand-in hold, which gains `G`, `L`,
   the revision, places and `F`. `shownTabs`, `willShow`, `focus`, `focusPane`, `paneSpots`
   and `focusedPane` from the layout, the focus and `F`. `terminalMove` stays `notYet` for
   hold until commit 4 shows what it makes. `test:host` on a real hold.
   - **As built:** `src/core/session-layout.ts`: `SessionLayout` (the session's panes and
     layout as hold says them, reconciled, the app's focus, intents written with their
     revision and made again when stale; reconciling writes nothing), `intentDo` (the page's
     intents on the layout it shows), `placed`, `paneSize`, `pageSpots` (the focused pane
     alone until commit 4), `focusedFromForeground`. `src/core/hold-frames.ts`:
     `toHold.setLayout`, `layoutOf`. `src/host/hold-sessions.ts`: `SessionChannel` (a
     driver that attaches no pane, one a session, its `F` answers kept 3 s) and
     `PageSession` (the page's `SessionHandle`: the focused pane fed on a `PaneFeed` of its
     own, another fed from its replay when the focus moves). `src/host/hold-holder.ts`: the
     channels made from the list and opened with each link; `newTab` placed as a tab and
     written; a split from the page through `N` with its place, in the folder `F` gives;
     the session verbs from the focus and `F`. A pane that ended with 0 is closed by the
     session's channel. `Host.panes` became `Host.holdSession`; `src/main/terminals.ts`
     sends the page the shown pane's events, and Return closes the view only after the
     session's last pane. The stand-in hold (`test/support/sim-hold.ts`) gains `G`, `L`
     with its revision, places, `F` and unknown frames refused; `test/support/page-session.ts`
     keeps the tests' one-pane terminal on the new handle. Tests: `test/core/session-layout.test.ts`,
     `test/host/hold-panes.test.ts` ("a session's tabs and panes"),
     `test/thismac/hold-link.test.ts` (a real hold: a tab, a split, `F` from macOS).
     - After the review: nothing is fed until the session's channel has said the layout
       (`pageStep`; the page is told why it waits), so the first pane is never taken at the
       page's size; a pane gone while the link was down hands on to another rather than end
       the page (`paneGoneStep`; `gone` says `gaveUp`); the app's focus outlives the channel
       (`KeptFocus`); a pane opened on a newer app's layout is focused, unwritten; `F`'s asks
       moved to `src/core/foreground-asks.ts`, with hold's "busy" refusal taken as an answer
       and a split's and a drop's folder asked fresh; `newTab` makes the session's channel
       for a session just started, and a pane listed in `S` with its tag is one opened;
       `opens` let go after a minute; the stand-in's `c` says `x`, then `g`, as hold does.
       The check of those fixes found, and these fixed: the one-pane fallback resized; an
       ended pane's channel dropped before its end was seen tried again, not taken for the
       pane gone; the pages looked at after each list and when the link comes up, and a
       second after a session's channel ends; `F` asked for the focused pane only while it
       runs.
     - Left for commit 4: what the page shows of a refused intent (logged now), and a
       pane that ended otherwise than with 0 in a session of several (its end is seen with
       Return, then the next pane is fed).
4. **The page shows tabs and splits.** A tab bar of one line at the top (the tabs' names, the
   shown one marked, the prefix's state while it waits), the shown tab's panes in their
   rects with a one-pixel line between them and the focused pane's marked, each terminal
   sized to its rect. The page's calls become the focused pane's: the paste, the cursor for
   the input method, the resize hold, focus. A click focuses a pane; dragging a line
   resizes. `terminalMove` for hold. e2e: splits, tabs, sizes, focus, a pane ending, two
   windows' sizes (as the e2e can make them), the app quit and started again with the same
   tabs.
   - **As built:** `src/core/page-panes.ts` (`pageView`: the bar's tabs, the shown tab's
     panes in their cells, the lines where two meet; `lineDrag`, `lineRange`, `dragCells`,
     `termSize`).
     `src/core/session-layout.ts`: `focusPane` and `resize` of a named pane (focus left as it
     was) in `PageIntent`; `moveIntent`; `pageStep` feeds every pane of the shown tab at its
     rect; `pageSpots` gives them all; `placed` names a tab of its own after its pane;
     `layoutTold` (no layout of no pane is told the page). `src/core/pane-page.ts`: the
     page's messages name their pane, `intent` (`pageIntent`), and `PageEnds` (main's
     bookkeeping of ended panes and Return). `src/core/pane-feed.ts`: `take`.
     `src/host/hold-sessions.ts`: `PageSession` feeds by pane, and the page typed in takes
     every pane it shows. `src/host/hold-holder.ts`: `terminalMove` is the page's intent.
     `src/main/terminals.ts` sends the page `SessionEvent`s and routes what it says by pane.
     `src/renderer/panes.ts`, `panes.html`, `panes.css`: the bar, a box and an xterm.js for
     each pane, the lines, the drag, the focus; the fit addon is no longer used (the area is
     measured as it measured). Tests: `test/core/page-panes.test.ts`, the page's session and
     `PageEnds` in `test/core`, `test/host/hold-panes.test.ts` (a page of the whole tab, two
     pages at different sizes), `test/e2e/hold-view.spec.ts` (a split, a click, a dragged
     line, a new tab and back, the app quit and started again with the same tabs and cells,
     a pane that ends with 4 waiting for Return, one with 0 closing its tab, the last one).
     - Not as drawn at first: the page fed only the shown tab's panes, not every pane of the
       session, and a tab shown again replayed its panes; done as drawn after commit 6a
       (below). Two windows are two Macs, since the app has one window:
       `test/host` has two pages at different sizes; the e2e has one app.
     - After the review: the bar's line is kept before the layout comes, so a page says one
       size as it opens; an ended only pane is one among others once another pane comes
       (`PageEnds.over` follows the layout); a drag is held to 10×3 for the panes beside it,
       Esc or a cancelled pointer lets it go, and the lines are drawn again after every
       drag; the page's one pane keeps its pane once fed; no pane is given less than 10×3
       (`termSize`); a pane's WebGL context goes with its terminal; a split's program starts
       at its rect's size; a click, a drag and a ⌘ move take the page's panes as a key does;
       `terminalMove` says a refusal; the page's line is `pageLine`; `place` no longer
       re-enters itself; a dropped pane's timers and frames say nothing.
     - Left for commit 5: the prefix's state in the bar, and what the page shows of a refused
       intent from a click or a drag (logged now). Tab names from what runs in front (`F`)
       are left for later (BACKLOG).
5. **The keys.** Step 1's ⌘ moves through `terminalMove`, as for zellij. The prefix moves
   into the page with step 2's keys and rules, in a state machine in `src/core` that takes
   key presses, text and pastes, since most of its keys come as text: ⌃Space, then one key
   (c, n, p, 1–9, %, ", the arrows and hjkl, o, z, {, }, !, ",", [ and r), back by itself;
   ⌃Space twice writes NUL to the program; anything else, an input method's text included,
   leaves and is not written; no key closes anything. "," renames the tab in the bar, the
   key element moving there while it does. "[" is scroll mode: the arrows, the page keys, g
   and G move the focused pane's view, Esc, q or Enter leave; `e` opens the scrollback in
   an editor in a new pane, and `c` copies the last command's output where the shell marks
   its prompts (OSC 133). "r" resizes the focused pane with the arrows until Esc or Enter. e2e for each.
   - **As built** (`e` and `c` are the next commit): `src/core/page-keys.ts` (`PageKeys`: the
     modes typing, prefix, rename, scroll and resize, each input a key press, text or a
     paste; `modeLabel` for the bar; `previewResize` and `mergedSteps`).
     `src/core/session-layout.ts`: `resizes` in `PageIntent` (the steps as one layout, the
     focus left as it is); `refusedIntent`, a refusal's reason for the ⌘ moves' alert and a
     note for the page; the `note` event. `src/core/pane-page.ts`: `pageIntent` checks
     `resizes`. `src/main/terminals.ts` sends the page the note of a refused intent.
     `src/renderer/panes.ts`: the keys through `PageKeys`; the mode at the bar's right; the
     tab being renamed shows its draft, with the key element at its end; resize mode's steps
     drawn on the page and written once on Esc or Return; the note over the focused pane.
     Tests: `test/core/page-keys.test.ts`; `test/e2e/hold-view.spec.ts` (⌃Space % and ", each
     move and ⇧⌘], NUL and a key that leaves, rename, scroll, resize, a refused move's note).
     - Not as drawn: Esc in resize mode writes the steps, as Return does: zellij's resize
       mode made each step as it went, with nothing to undo. A Ctrl or Alt chord the prefix
       doesn't know leaves it, where zellij's waited for Esc. zellij's scroll mode's other
       keys (⌃F, ⌃B, d, u) and its resize mode's H J K L, + and - are not kept.
     - **As built, the second half** (`e` and `c`): `src/core/scrollback.ts` (`markKind`,
       `lastOutput`, `rangeText`; `scrollbackFileScript`, `scrollbackPath`, `editorCommand`;
       the notes). `src/core/page-keys.ts`: `e` and `c` in scroll mode. `src/core/pane-page.ts`:
       the page's `scrollback`. `src/core/pane-layout.ts`: `zoomOn`; `src/core/session-layout.ts`:
       `placedOver` and `SessionHandle.scrollback`. `src/host/pane-mirror.ts` keeps the marks;
       `src/host/hold-holder.ts` (`pageScrollback`; `openPane` takes a command and what to
       write when it opens). `src/main/terminals.ts` copies and says the note. Tests:
       `test/core/scrollback.test.ts` (the scripts run in sh, and `sh -n`, `dash -n`),
       `test/host/pane-mirror-marks.test.ts` (a real headless terminal), and two e2e cases (a
       command's marked output copied; the editor from `.zshrc`, over the tab, then gone with
       its file).
       - Not as drawn: the editor's pane is split from the pane and zoomed, not put in its
         place as zellij's was; when it goes, the focus is back on that pane, but a tab that
         was zoomed comes back unzoomed, and where the tab has no room for another split the
         editor gets a tab of its own, after which the focus goes to the tab on its left.
       - After the review: an sh around the editor's shell removes the file past an aliased
         `rm` and an rc file's `exec`; the shell runs as a login shell too, for a profile's
         `$EDITOR`; the page is answered once hold opens the pane or refuses it, and a refusal
         (or no pane in a minute) removes the file and says so; a write cut off removes what
         it wrote; the editor takes the focus only if the person is still on the pane; `e`
         reads the main screen, its long lines whole; the marks keep their place through a
         resize; a wide character's empty cell isn't copied; a note tells marks gone from a
         shell that marks nothing; a failure in main is said; a new pane never takes an
         editor's pane's command for the session's shell. Left: the file stays when the
         session's channel closes before hold answers (BACKLOG).
       - After the check of those fixes: the pane closed while the editor runs removed nothing
         (the sh waited on a shell in a group of its own, and hold's SIGKILL came first), so
         the sh now waits on it in the background; an open is let go by a timer of its own, and
         when hold stops answering, so the page is always answered; a session whose only panes
         are editors' still opens panes, with the shell one names; an open refused before it
         was asked says why; a session that has gone removes the file.
     - After the review: a mode starts only with the layout known, and the mode is said
       before the bar shows; rename and resize keep the tab and pane they began on, end when
       the focus leaves it, and name it in the intent, which main finds in the layout it
       writes; during resize mode the terminals keep their programs' size, and the layout
       written is drawn until it comes back; the prefix ends when the key input loses
       focus; a held ⌃Space is one; resize mode makes no step past 256; main's paste goes
       through the modes; a draft is cut at a whole character; once the session has gone,
       keys go past the modes, so Return closes the view. Left: a ⌘ key doesn't end the
       prefix, and a key held after it types its repeats (BACKLOG).
6. **Beside the terminal.** Plain URLs and paths on screen with xterm.js's link provider
   (underline, click, right-click menu, hover previews, Open File's list). The rules for a
   row's targets are written again in `src/core` for the page, and a Vitest case in
   `test/shims` runs the shim's and these on the same rows, until step 9 takes the shim. The
   path request names its pane. Files dropped or pasted go to the focused pane, as
   `focusedPane` says. Search in scroll mode ("/", then n and N), with
   `@xterm/addon-search` 0.16.0, added here. Copy as Plain Text reads the selection. e2e.
   - Built in three parts: 6a links and paths, 6b hover previews, 6c search.
   - **As built, 6a:** `src/core/screen-targets.ts` (`readRow`, `candidates`,
     `fileTargets`, `webLinks`, `clickTarget`, `clickOpens`, `claimed`: the shim's rules,
     with the cells read through a function, so no xterm.js) and `src/renderer/pane-links.ts`
     (`PageLinks`: a link provider per pane for files and plain addresses, the clicks, the
     right-click menu, `__zmScreenPaths`). A row's request names its pane (`pane`, taken by
     main only from the app's own page); `PaneSpot.pane`, set by `pageSpots`, puts that
     pane's folder first, and `F` answers for every running pane, so it is the folder the
     pane is in now. Drops needed nothing more: hold's `focusedPane` was there from commit 3.
     The panes' `linkHandler` no longer opens OSC 8 links itself: the click handler does, as
     for paths. Copy as Plain Text is the path menu's, which comes with the menu; ⌘C already
     copies the selection as text. Tests: `test/core/screen-targets.test.ts`, the shim and
     core on the same rows in `test/shims/file-links.test.ts`, three cases in
     `test/e2e/hold-view.spec.ts`.
     - After the review: a press let go outside its pane (or a right-click whose release
       the menu took) no longer leaves a later release to be swallowed; Open File lists the
       focused pane's rows first, since main keeps the first 200 rows and 600 tries.
     - Found while checking it: the renderer tests' window took this Mac's pointer for the
       mouse, so a pointer resting where Open File's list is drawn chose its second row
       (`test/renderer/demo.ts` now puts Playwright's mouse off the page).
   - **As built, 6b:** `src/core/hover-rest.ts` (`HoverRest`: when a preview comes up and
     goes, from the pointer's moves, the wait's end, ⌥, keys, clicks and scrolls, as the
     shim's; `cardPlace`; `linkHint`), `previewCardOf` in `src/core/hover-preview.ts`, and
     `src/renderer/pane-preview.ts` (`PagePreviews`: the card, drawn as the shim draws it;
     `LinkTip`: the hint by a web address, from its link, and by an OSC 8 link, from the
     panes' `linkHandler`). The bridge has the mode as the page loaded and `preview`; main's
     preview handler and its mode script served the page already. `PageLinks.fileAt` gives
     the file under a cell and its column to both. Tests: `test/core/hover-rest.test.ts`,
     one case in `test/e2e/hold-view.spec.ts` (a path's lines in its pane's folder, a key,
     ⌥, off the word, option mode, a web address's hint).
     - After the review: a pane hidden or let go takes the card and the hint with it, and
       ⌥ no longer draws a hidden tab's card over the tab shown (the shim has one terminal,
       which zellij draws again, so it never needed this). The e2e shows a tab by keys under
       a hint and under a card.
   - **Then, for speed** (asked by the owner: no lag at a font step, a resize or a switch):
     measured on This Mac with a throwaway Playwright probe, a tab switch took 250 ms (two
     panes) and 130 ms (one) from the click to the screens drawn, since the page replayed
     the tab's panes; a session shown again took 50 ms, a font step 23 to 42 ms, a resize
     about 10 ms after its last step, with no long tasks. The page now keeps every pane
     attached, as the plan had: `pageStep` feeds the hidden tabs' panes as standbys once the
     shown tab's are live; `PaneFeed.show` takes a pane at its size and `hide` makes it a
     standby again; `PaneView.setHidden`; the page keeps hidden boxes with `display: none`
     and no WebGL. A tab switch now takes 27 to 47 ms; the rest is unchanged. Tests: the
     feed shown and hidden, the view hidden, `pageStep`'s hidden panes, the host's tab cases,
     and the e2e's new tab (the first tab's screens kept while hidden, with no WebGL).
     - After the review: when the link comes back, the feeds that aren't standbys attach
       first; with no session's channel, the page keeps the pane it shows, not the session's
       first; `show` sends a take before its resize, in case another's take is on its way;
       e2e, a tab made hidden as the page opened is measured and drawn when shown. Left: a
       take sent at a show still lands after a quick switch back, as an attach did before.
   - **As built, 6c:** `@xterm/addon-search` 0.16.0 in `package.json` (checked against
     npm's integrity; no scripts, no dependencies). `src/core/page-keys.ts`: the search mode
     (`/` in scroll mode, its draft, Esc, Return, ⌃C), `n` and `N`, the `find` and `unfind`
     it asks for, `findOptions` (the case counts with a capital), and `modeLabel` with where
     the search is. `src/renderer/panes.ts`: an addon per box, loaded at its first search,
     whose results the bar shows for the focused pane; the marks go when scroll mode ends.
     It searches the page's terminal, not main's headless one, so it finds what the pane has
     drawn since it was attached. Tests: five cases in `test/core/page-keys.test.ts`, one in
     `test/e2e/hold-view.spec.ts` (no match with a capital, the newest of three, n and N,
     Esc keeping it, q taking the marks).
     - After the review: a search typed starts from the bottom, not from a selection; the
       bar's "+" only at the marks' limit, and only how many when the match shown isn't
       among those counted (output having moved the scrollback); the addon is let go when
       the search ends, so its search after output can't come back; the session going
       takes the marks too; Day or Night makes the search again, in its colours, on the
       same match; Backspace with nothing typed goes back, as vim's does. The e2e checks a
       search typed after `n`, and Day or Night.

Each commit has one adversarial review of its diff before it lands, as in step 5.

Asked of the owner on 2026-12-04, and chosen:
- **Where the tabs are:** a bar of one line at the top of the page ("Bar at top of page"),
  as zellij's bar was; the sidebar keeps sessions only.
- **Search:** `@xterm/addon-search` 0.16.0 (npm's `latest`, 839 KB unpacked, made for
  xterm.js 6.0), added in commit 6 ("Add addon-search"). Plain URLs need no package:
  xterm.js's link provider takes them.
- **A program that ended with 0** closes its pane by itself, as a shell's `exit` does in
  zellij and tmux ("Close if it ended with 0"); one that ended otherwise stays with its
  status until Return.
- **Scroll mode keeps both `e` and `c`** ("Keep both"): `e` opens the scrollback in an
  editor in a new pane, from the headless terminal's buffer; `c` copies the last command's
  output, for shells that mark their prompts (OSC 133).

### 7. `tessera` and the agents on the new kind
The agents' part drawn up on 2026-12-05, first, because the owner found a Codex in a hold
session with no row in the sidebar and no notices; built the same day on
`feat/m7-hold-agents` (ARCHITECTURE.md, "A hold session's agents"). `tessera`'s part (its verbs from a hold
pane, which has `TESSERA_SESSION` and `TESSERA_PANE`) is drawn up after it, below ("`tessera`
from a hold pane"). As in steps 5 and 6, nothing a user sees changes until hold is the holder
releases use (ISOLATION.md, part C).

What the code sets:
- The app's agents are `AgentPane`s by session (`SessionHolder.agents`), one map for a host's
  holders (`mergeAgents`). `Attention` (`src/core/attention.ts`) turns their changes into
  notices, the badge and Waiting on you, and asks the holder to mark seen a finish or a failure
  the person has looked at. zellij's come from `list-panes --json --all` every 2 s, with zellij
  0.46's attention. `HoldHolder.agents` is empty, and its `markSeen` does nothing.
- How agents say what they do, read on 2026-12-05 in zellij 0.46.1's source and in the
  agents' own builds:
  - **OSC 7501**: pairs `key=value` joined by `:` (`state=blocked:app=codex:kind=permission`),
    `msg` and `title` in base64. The states are idle, working, done, blocked and error;
    `clear` takes the report back. `id` names a part of the work (`build/test`), whose blocked
    or error raises the whole. TESTING.md's note from M2 step 4 tried `;` between the pairs,
    which is why nothing changed then.
  - **Codex** sends it whenever its output is a terminal: working, blocked with its kind, idle,
    and `clear` as it exits.
  - **Claude Code** (2.1.335) first asks `OSC 7501 ; ?` before a DA1, and reports only if the
    terminal answers before the DA1's answer comes. zellij answers it; xterm.js and hold
    don't, so in a hold pane Claude Code says nothing, and only its title ("✳ …") names it.
  - **Notifications**: OSC 9, OSC 777 `notify`, OSC 99, and the bell. zellij takes each for
    "needs you" until the pane is looked at.
- hold's parser (`hold/vt.go`) reads all the output, and keeps an OSC's first 32 bytes, for the
  colour queries.
- Protocol 3 refuses a frame hold doesn't know (`e`, "unknown"), and the app passes over a
  frame it doesn't know. A frame added each way changes no frame's meaning.

The model: **hold keeps what each pane's program said; the app decides what it means**
(AGENTS.md rule 4).
- hold keeps for each pane, each with when it came (ms since 1970, the host's clock, as
  zellij's are):
  - `title`: the last OSC 0 or 2, at most 256 bytes.
  - `reports`: the OSC 7501 reports, by id ("" for none), parsed and checked as zellij does
    (a report zellij would refuse is passed over). A `clear` takes its id and those under it.
    At most 8 ids, the oldest going first. A report the same as the last of its id keeps that
    one's time, so a repeat isn't news.
  - `notice`: the last OSC 9, 777 `notify` or 99, with its title and body; `bell`: when the
    bell last rang (a BEL outside a string).
  - `front`: the name of the program in front, read when the terminal's foreground group
    (`TIOCGPGRP`, one ioctl at each read of output) differs from the last; its name only then.
    The app names an agent by it when nothing else does.
  - `seen`: when a driver last said the pane was seen (`m`).
  - `ended`: when its program ended (its status is in the pane's JSON already).
- A working or blocked report goes when the group that sent it is no longer in front, or the
  program ends: an agent killed before its `clear` leaves no "working" behind (zellij drops
  them when the shell takes the terminal back).
- hold reads at most 4,096 bytes of an OSC (zellij's limit); a longer one is passed over.
- hold answers `OSC 7501 ; ?` while no terminal drives the pane, as it answers DA1, with
  zellij's answer (the states and kinds it knows). The app's terminals, the page's and the
  headless one, answer it while they drive.

Frames (the protocol stays 3):
- The pane's JSON (`S`, `n`, `hold list`) gains `attention`, those facts.
- `s`, to every client of the session: a pane's facts changed, as JSON. At most one each
  200 ms a pane, the latest: Claude Code turns its title's glyph about ten times a second.
- `m`, from a driver: the pane has been seen. hold notes when, and says `s`.
- An app of this step with a server started before it: the server refuses `m` ("unknown",
  logged) and says no facts, so that session's panes have no agents, as now, until it is
  started again. An app from before with a server of this step passes `s` over. An older
  build's servers can still be used, but they give no agents, so `devDataVersion` went to 2
  after this step (AGENTS.md rule 11).

In the app:
- `src/core/hold-frames.ts`: `HoldPane.attention` (`PaneFacts`), `factsOf` for `s`,
  `toHold.looked` (`toHold.seen` is already `k`, an end seen).
- `src/core/hold-agents.ts`, pure:
  - `paneAttention(facts, pane)`: the state as zellij's attention picks it, from the reports
    (the root's, raised by a blocked or error under it), the notice, the bell, and an exit
    other than 0. The most urgent wins (needs you, failed, done, working, as zellij orders
    them). A notice, the bell, done, error and an exit drop out once seen after they came.
    It gives `state`, `message`, `kind`, `seen`, `changedAt` and `attentionNews` as
    `parsePanes` does for zellij.
  - `holdAgents(session, layout, panes, focus)`: an `AgentPane` for each pane whose program is
    an agent: by its reports' `app`, else its command, else its title (`agentInTitle`), else
    `front`. Its tab is the layout's (id, place, name); `focused` is the app's focus;
    `topic` comes from the title; then `labeled`.
- `SessionLayout` keeps a pane's facts from `S`, `n` and `s`; `SessionChannel` tells the
  holder.
- `HoldHolder.agents`: made again from every session whose channel has said its session and
  layout, when one changes. A session whose channel hasn't (the link down) keeps what it had
  while it is listed running; one no longer listed running goes. `agentsChanged` when they
  differ (`sameAgents`), else `agentsPolled`, so a tab shown on the page clears what is now on
  screen, as zellij's poll does. `markSeen` and `focus` send `m` (zellij's `focus` marks seen
  too).
- `AgentPane.seenAnswers`: a needs-you that being looked at answers (a notice or the bell).
  `Attention` asks the holder to mark it seen when it is on screen or clicked, as it does a
  finish. zellij's have none: its own terminal's view clears them, and its `mark-pane-seen`
  would also hide a blocked agent's needs-you (TESTING.md). Found while building it: such a
  needs-you dismissed uncovers the finish under it, seen with it, which `Attention` would have
  posted again; it passes over a change from one to a state that isn't news.
- The query `OSC 7501 ; ?` answered by the page (`src/renderer/panes.ts`) and the headless
  terminal (`src/host/pane-mirror.ts`) with `src/core`'s answer, only while they answer the
  program.

Tests:
- Go, `hold/attention_test.go` (`TestStatusReports`, `TestAttention`, `TestAttentionFront`,
  `TestStatusQuery`): a stand-in in a pane prints each form of report,
  a title, OSC 9, 777 and 99, and a BEL. The facts in `S`, `n` and `s`; `m`; the 200 ms;
  `OSC 7501 ; ?` answered with no driver and not with one; a working report gone when the
  shell takes the terminal back (`set -m`) and when the program ends; an OSC over 4 KB passed
  over; a ninth id. `check:hosts` runs them in the Docker images, as now.
- Vitest, `test/core`: the facts read from the JSON; `paneAttention` for each source and
  their order, seen, an id raising the root, an exit; `holdAgents` (how an agent is named,
  tabs, labels); `Attention` with `seenAnswers`; the query's answer.
- Vitest, `test/host`, against the stand-in hold (`test/support/sim-hold.ts` gains `s` and
  `m`): agents from a session's frames, `agentsChanged`, `markSeen` and `focus` sending `m`.
- `test:host`, `test/thismac/hold-link.test.ts`: a real hold, and a stand-in agent in `sh`
  that asks `OSC 7501 ; ?`, reads the answer, reports working and then done. The agent is
  listed working, then done; `markSeen` makes it seen; a bell is needs you until seen.
- e2e, with the switch on: the stand-in agent in a hold session no window shows. Its row in
  the sidebar, "finished" posted, and a bell's "needs you" posted, badged and waiting.
- Not checked by a test: the real Codex and Claude Code in a hold pane (TESTING.md, "Not yet
  checked by hand").

Left for later (BACKLOG.md): zellij's other sources of attention (output not yet seen, a pane
gone quiet, a command's end from OSC 133), a report's `progress`, and OSC 7's folder.
No CHANGELOG line: hold is in the dev and test profiles only, and nothing changes in a release.

#### `tessera` from a hold pane
Drawn up on 2026-12-08 (ISOLATION.md's part B), after the agents' part, and built the same day
on `feat/hold-b`.

What the code sets:
- The script (`assets/host/tessera.sh`) posts its arguments with where it ran: `via` (the
  socket it used), `session` and `pane` from `$ZELLIJ_SESSION_NAME` and `$ZELLIJ_PANE_ID`, and
  `cwd`. A hold pane has neither of zellij's; hold gives its program `TESSERA_SESSION` (the
  session's name, Tessera's own) and `TESSERA_PANE` (its id, from 1).
- `CLIRunner` asks everything of `Host`, which asks the session's holder (`Host.of`), and
  `HoldHolder` has had every verb of `SessionHolder` since steps 5 to 7. So each verb below
  already does its work on a hold session named by its id; what was missing is knowing which
  session and pane `tessera` itself ran in.

Each verb, from a zellij pane today, and what it needs from a hold pane:

| Verb | From a zellij pane | From a hold pane |
|---|---|---|
| `context` | host by the socket; session and pane from zellij's two names | the same from hold's two names |
| `sessions`, `agents`, `seen` with no target | lists by what the caller may see | nothing: hold's sessions and agents are in the host's lists |
| a target `""`, `.` or `#N` (`send`, `read`, `wait`, `keys`, `type`, `write`, `watch`, `go`, `seen`, `quit`, `delete`) | the session it ran in, and pane N of it | the session from `TESSERA_SESSION`; N is hold's pane id |
| `send`, `keys`, `type`, `write` | zellij's actions on the pane's id | `HoldHolder`'s writes, through the page or the headless terminal (step 5) |
| `read`, `watch`, `wait --quiet/--match` | `dump-screen`, in a loop on the host | the headless terminal's screen (step 5, commit 5) |
| `wait` on an agent, `seen` | the agents' poll; `mark-pane-seen` | hold's facts; `m` (step 7) |
| `tab` (no `--in`) | a tab in the session it ran in, the agent typed into its shell | the same session, `HoldHolder.newTab` (a pane with a tab of its own) |
| `go` | the session shown, the pane focused | the same, on the app's page (`focusPane`) |
| `open` | the viewer, with the session for its Edit | the same |
| `new`, `quit`, `delete` | `Host.startSession`, `killSession`, `deleteSession` | the same; a new session is hold's where the switch is on |
| conversations (`@codex-N`) | need the host, not a pane | nothing |

The model: **the script says both pairs of names, and the app decides** (AGENTS.md rule 4).
- The script posts `hold_session` and `hold_pane` beside `session` and `pane`.
- `ranIn` (`src/core/cli.ts`) picks. A pair counts when its session runs now in its own
  holder on the caller's host, since a program keeps the names it started with. hold's when
  it counts, else zellij's when it counts, else hold's when posted. hold's names are Tessera's
  own; zellij's may be those of a zellij the person started inside a hold pane, which isn't
  Tessera's session. `CLIRunner`
  uses the pair for the place and for `context`.
- "…has no agent: name a pane, as in ~/x#1" names the holder's first pane (`firstPane`: 0 in
  zellij, 1 in hold).
- No frame is added, and hold doesn't change: the protocol stays 3 and `devDataVersion` 2. The
  script is written at every connect, so no build reads an older one's.

Tests:
- Vitest, `test/core/cli.test.ts`: the form's two new fields; `ranIn` for a zellij pane, a hold
  pane, neither, a zellij inside a hold pane, and names the host doesn't list; the real script
  run with `TESSERA_SESSION` and `TESSERA_PANE`, for a verb and for `watch`.
  `test/core/holder.test.ts`: `firstPane`.
- Vitest, `test/host/hold-tessera.test.ts`, the store with a host on the stand-in hold
  (`test/support/sim-hold.ts`) and the real script: `context`, a target of `.` and `#N`, and
  the pane verbs, from a request that carries hold's names.
- `test:host`, `test/thismac/hold-tessera.test.ts`: the store with hold on, the real binary,
  and the script run by the pane's own shell: `new`, `context`, `read`, `type`, `keys`,
  `write`, `wait --match`, `watch`, `tab` with a stand-in agent that asks `OSC 7501 ; ?`,
  `agents`, `wait`, `seen`, `go`, `open`, `quit` and `delete`.
- e2e, `test/e2e/hold-tessera.spec.ts`, with `TESSERA_HOLDER=hold`: the verbs typed into the
  app's own page.
- `check:hosts`, `test/hosts/hold-tessera.test.ts`: the script in a hold pane under dash and
  busybox, through the forward (built with part B's host checks; step 8 is dropped).

### 8. Dropped
It was new sessions of either kind, side by side, for a switch from 0.2 that kept its zellij
sessions. No session crosses now (Constraints), so there is nothing to run side by side.
Steps 5 to 7's "until step 8" now reads "until step 9".

### 9. zellij goes, before the first 1.0 release
Part C of the isolation work (ISOLATION.md, "What it changes"; HANDOFF.md says where it
stands). hold is every profile's holder; zellij, its web client, the shims, the pin to 0.46.1,
the standard profile's port 8082 and its refusal to start beside 0.2 go; the e2e and Docker
host checks run on hold alone. Drawn up before it starts.
