# Backlog

Known problems and work not started, most useful first. Take an item off when its change lands
(and note it in CHANGELOG.md). What hasn't been checked by hand is in
[docs/TESTING.md](docs/TESTING.md). The port itself is planned in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Found in 1.0

- **Until zellij goes, a standard build acts on 0.2's zellij** (isolation, part A's review).
  The standard profile still runs zellij in zellij's own socket folder with its web server on
  port 8082. On its first connect it finds a web server it didn't start with its own config,
  stops it and starts its own, on This Mac and on each host, and 0.2's and the owner's own
  zellij sessions are listed and can be ended from it. Only the check that 0.2 isn't running
  guards it. Don't install a standard build before the owner's clean-up of 0.2
  (ISOLATION.md) and M7 step 9; `scripts/build.sh --install` doesn't refuse yet.
- **The second 1.0 install deletes the kept 0.2 app** (part A's review). The first
  `build.sh --install` keeps the app it replaces for `--rollback`; the next one replaces that
  one. Copy 0.2's app first (ISOLATION.md, the clean-up's step 1).
- **What was saved under a folder owed an import loses to it** (part A's review). After an
  import failed, the app starts with no data and saves in the build's folder; a later run that
  makes the import keeps that aside as "replaced", unread, and a build of a higher data version
  imports from the version the import was owed from and removes the owed folder a version
  later. Whether the import or what was used since should win is open; nothing merges them.
- **A Markdown image's `stat` follows a symlink** (the previews' review). The read is kept to the
  tab's folder (`readFileWithin`), but the `fileInfo` before it, for the cache, stats the link's
  target, so a link to a dead network path can wait out its 10 s.
- **A source file that can't be read is imported as absent** (part A's review). An import
  reads each file of the older folder as text; one that can't be read (EACCES, EIO) is taken
  for one that isn't there, and the import goes on without it.
- **hold's guard reads the frame table in the Go comments, not the frames** (part A's review).
  `test/core/versions.test.ts` hashes the comment tables in `hold/main.go` and `hold/link.go`:
  a frame or a JSON payload (`S`, `n`, `l`, the attention facts) changed in code alone passes
  `npm run check`; only `test/thismac/hold-sample.test.ts` (in `test:host`) runs a built server.
  The hold-p3 sample covers about half of protocol 3 (not `G`, `C`, `P`'s answer, `r`, `m`,
  `e`, `s`'s body, `I`, `K`, OSC 52). The data digest covers state.json's schema, not
  agent-tabs' or usage's.
- **Electron's own default folder is the standard profile's** (part A's review). With
  `productName` Tessera, `userData` is `~/Library/Application Support/Tessera` until main sets
  the profile's, and `crashDumps` is never set. Nothing was seen written there; not checked.
- **A dev app of a later version exits silently while an older one (3 on) runs** (part A).
  From version 3 dev versions share `Tessera-dev` and its instance lock.
- **A preview can say a name to DNS** (conversation previews' review). WebRTC resolves a TURN
  server's name before it turns to the proxy that goes nowhere, and a `<link
  rel="dns-prefetch">` may be looked up too, in the frame and in the viewer: a preview an
  attacker wrote could spell a secret into a name its resolver sees. Taking `RTCPeerConnection`
  away from the frame (a script served before the block) and `x-dns-prefetch-control: off` would
  close it; a test needs a resolver of its own to hear a lookup.
- **Previews and pictures, smaller** (the same review): each `zmimage:` and `zmpreview:` request
  parses the whole message again in main, and a streaming message's picture is asked for again at
  each word (`no-store`); a data picture is decoded at each request. A preview whose script never
  stops is untested (the frame is cross-site, so it should have a process of its own). The 404s
  carry no policy (empty, and the frame's sandbox holds). A failed `setProxy` is only logged.
  Preview files stay in the caches until the next Open in Viewer; opened on the Mac, one would
  run in a browser with no policy.

- **A branch Codex copied but the app didn't keep stays in Codex**. A branch copies the
  thread, then drops the turns after the one chosen; when the copy's turns don't match what
  was counted (a turn came meanwhile), or the drop fails, the app makes no tab, but the copy
  is left on disk (`codex resume` lists it) and loaded on the app-server until it ends, its
  events dropped as a thread no tab has. `thread/archive` (or unloading it) could put it
  away.

- **What is written in a conversation's edit box is lost when another tab is shown.** The
  composer keeps each tab's draft, but the box editing the last prompt closes as the page
  draws the other tab's turns, and its text goes. It could be kept by tab, as the composer's
  is.

- **Branch and Edit are refused past a turn with a prompt added as it ran** (`evenCut`), until
  it is known whether Codex's rollback counts turns or prompts (docs/TESTING.md). Once tried,
  the refusal can go, or the count be made in prompts.

- **Branch and Edit are Codex's only, and only in the app** (copy, branch, edit). agy has no
  way in ACP to copy a session or drop its last turns, so its tabs offer neither. `tessera`
  has no verbs for them: an agent using Tessera can't branch a conversation or edit its last
  prompt.

- **No preview for Mermaid or Vega blocks** (Code and Preview). A conversation previews HTML
  and SVG only: drawing a diagram or a chart needs Mermaid's or Vega's library in the app, which
  isn't approved. With one, a block of `mermaid` or `vega-lite` could be drawn in the same
  sandboxed frame, the library served by main with the block.

- **A preview opened in the viewer can still reach a TURN server over TCP** (Code and Preview).
  In the conversation nothing of a preview's leaves: its policy refuses every load, and its
  WebRTC has no UDP and a proxy that goes nowhere. In the viewer it has the same policy and no
  UDP, but the viewer's partition keeps its network, since an HTML file there may load from the
  web; so a page made to could tell a server it was opened there. The viewer could show the
  app's own files in a partition of their own.

- **An HTML page that sets no background is drawn on Night's in the viewer** (the viewer; Code
  and Preview). The viewer's view is painted the app's background (`Window.paint`), and a page
  draws on it, so one that sets no colours shows black text on dark grey: a preview opened
  there reads poorly, where its frame in the conversation is white, as a browser's page would
  be. The view could be painted white while it shows an HTML file, and `paint` leave it so.

- **agy's images aren't shown** (pictures in a conversation). Codex's prompt images, the images
  it looks at or makes and a tool's image content are thumbnails; agy's (ACP's `image` content
  in a prompt, a message or a tool's result) are still `[image]` in the text (`blockText`).

- **A picture that came as data is kept only up to 4 MB of base64 (about 3 MB of image)**
  (pictures in a conversation), as an item's text is kept to 4 MB: past it the thumbnail is its
  name and size. A larger one (a screenshot of a big display) could be written to the caches
  when it comes and named by that file, so the 20 MB the files' pictures may have applies.

- **Copying a formula copies its MathML's text, not its TeX** (formulas). `$x^2$` selected
  and copied gives "x2", and ⌘F finds it as "x2" too. (A message's Copy and a block's Copy in
  a conversation give its Markdown, the TeX as written.) Temml can put the TeX beside the
  MathML (`annotate`); a copy handler on both pages could then use it. Also left to Temml's
  CSS, and not drawn: `\cancelto`'s arrow (a `data:` mask, which the conversation's policy
  refuses), `align`'s equation numbers, and `\rule` in a conversation (its colour is dropped
  with the rest). Dropped with the styles in a conversation too: negative spaces (`a\!b`,
  `\kern-1em`) draw as none, and `\mathllap`, `\mathrlap` and `\mathclap` take their width.

- **A conversation's formulas have a budget for each message, not for the conversation**
  (formulas). Twenty finished messages of 13 kB, each with five formulas at what one may cost,
  take some seconds on first draw (5.1 s before tokens were counted, 0.8 s since). The page is a
  renderer process of its own, so the window and the terminals stay as they are; only the
  conversation's page waits. A budget for the page (the messages drawn whole spending one, in
  order) would bound it.

- **A conversation's `$$` with no closer takes the rest of the message as code** (formulas).
  While a message arrives, a `$$` line must run to the end (`settledParts`), and nothing marks a
  message as finished, so `$$ is the pid` at a line's start shows the rest as code even once it
  has. So does a `$$` block in a list item whose lines aren't indented (`- $$`, `x`, `$$`):
  the item ends at `x`, and lines after it can't change it. The viewer reads both as text and
  as a formula.

- **An agent CLI on this Mac can still be found by a test's login shell.** The tests' PATH has
  no `codex`, `claude` or `agy` (`test/support/agent-free.ts`): a folder holding one is
  replaced by links to the rest of it, as on CI, since Codex 0.173 started an app-server
  daemon that outlived the test. The app's lookups (`-ic`) and the panes' shells aren't login
  shells; a login zsh runs `path_helper`, which puts `/etc/paths` and `/etc/paths.d` back
  first (`/usr/local/bin`, Homebrew's `/opt/homebrew/bin`), so an agent installed there would
  be found by one (only `editorCommand` starts one, for `$EDITOR`). The app's own lookups
  after the shell keep to the test's HOME (`HostSide.homeAgentsOnly`).

- **A path or an address that wraps onto the next row is cut at the row's end** (M7 step 6,
  commit 6a). The rules read one row at a time, as the shim's do on zellij's page: a long
  path or URL printed across two rows is two targets, and only the first row's part may be
  found or opened. xterm.js's wrapped rows (`isWrapped`) could join them.

- **Only the first level of kitty's keyboard protocol is kept** (M7 step 5, commit 4). A
  program that asks for more is told it has one. hold's replay puts the flags back as the
  program set them; the page takes the first level of each.

- **A paste over 768 KB is refused** (M7 step 5, commit 4). hold takes 1 MB of input waiting
  for a program and drops what comes past it, so one write is capped under that and refused
  whole ("Too long to paste at once."). Longer ones need hold to acknowledge input: the app
  would then send the next piece when the last was taken, and a paste of any length would
  arrive whole or stop at a known place.

- **A program's questions go unanswered after a key is typed into a terminal that is
  behind** (M7 step 5, commits 4 and 5). A page more than 4 MB behind lets the pane go, and
  the app's headless terminal answers meanwhile (a verb's write goes through that one, so it
  doesn't take the pane back); but a key typed there takes the pane back for the page, which
  isn't drawing what is live, so its answers (the cursor's place, the colours) are dropped as
  stale until it has caught up. The program waits out its own timeout.

- **A question asked as the pane changes hands can go unanswered** (M7 step 5, commit 5;
  reasoned, not seen). Each terminal answers by whether it drove the pane when it parsed the
  question, but its answer goes only if it drives when the answer is sent. A page that
  attaches just after the headless terminal parsed a DSR 6 takes the pane before its answer
  goes, and the page sees the question inside its replay, which it doesn't answer; the other
  way round, a page closed before it answered leaves a question the headless terminal parsed
  as not its own. Never two answers. hold could track a question across a change of driver.

- **A session an older hold started can't be used** (M7 step 5, commit 5). Its server speaks
  protocol 1, which refuses the app's hello: its page says "hold refused hello" and gives up,
  and reading or writing to it says it was started by another version of hold. Only dev and
  test profiles run hold, so only sessions started before this commit are hit. Ending it from
  the app still works (`hold kill` asks with no hello), as does its programs ending.
- **A hold session started before M7 step 7 has no agents.** Its server keeps nothing of what
  its programs say of themselves, so a Codex in it has no row and no notices until the session
  is started again; the app sends it no `m`. Only dev and test profiles run hold.
- **hold's agents have only some of zellij's attention** (M7 step 7): the reports, notices,
  the bell and a failed exit. Not output not yet seen, a pane gone quiet, nor a command's end
  from OSC 133; nor a report's `progress` ("working 40%" in zellij), nor OSC 7's folder (an
  agent's `cwd` is the folder its pane started in).

- **What a hold session still lacks against a zellij one, for daily use** (part B's list,
  against docs/0.2). Fixed there: `tessera` typed in a pane, a program's copy (OSC 52), the
  status answer's ending, the packaged app's page. Left, each with its own entry here: no
  answer to "where is the cursor" while no app is connected; agents' attention from output
  not yet seen, a quiet pane and a command's end, a report's `progress`, and OSC 7's folder;
  a paste over 768 KB; scrollback past hold's last 4 MB after a replay; a copy from a pane
  no page holds; `tessera keys` with a key that has no bytes. Nothing resumes a session that
  ended: by decision, hold has no resurrect. A session zellij holds isn't moved to hold; the
  two run side by side (M7 step 8).

- **`tessera keys` refuses a key a terminal has no bytes for, on a hold session** (part B):
  `tessera keys . "Super a"` answers "“Super a” can't be written to a program in this kind
  of session.", where zellij's `send-keys` takes it. hold writes bytes to the pane's
  terminal, and ⌘ has none outside kitty's keyboard protocol; with that asked for by the
  program (`KittyKeys`), the key could be written in its form.

- **A program's copy from a hold pane no page holds is lost** (part B). OSC 52 is carried
  out by the session's page, so a program in a session not yet opened in this run of the app
  (an agent that copies while its session was never shown) copies nothing; zellij's page has
  the same limit. A copy over 1 MB is dropped whole, and nothing says so. The headless
  terminal could carry it out when no page holds the pane.

- **A pane shown in a page comes twice over the link** (M7 step 5, commit 5). The app's
  headless terminal for the pane stays attached under the page, so hold sends the page's
  channel and the headless terminal's channel the same output, and at each connect every
  pane's history (up to 4 MB) is replayed to its headless terminal. Over ssh that is twice
  the bandwidth for what is shown. The headless terminal could be fed from the page's feed
  while a page shows the pane.

- **Every hold pane has a headless terminal with 10,000 lines in main** (M7 step 5, commit
  5). xterm.js keeps about 12 bytes a cell, so a full scrollback at 80 columns is about 10 MB
  a pane, for every pane of every connected host, shown or not. zellij kept that on the
  host. A smaller scrollback for panes no page shows, or one only while something reads
  them, would bound it.

- **A headless terminal of a full-screen program can be partial after a connect** (M7 step
  5, commit 5). It attaches as a standby, and a standby never asks hold for a redraw. When
  hold's history was cut, the screen it rebuilds lacks what was drawn before the cut, so
  `tessera read` and `watch` show part of the screen until the program draws it again.
  Showing the pane in a page asks for the redraw.

- **An ended pane is seen when its view is shown, whether or not anyone is looking** (M7
  step 5, commit 4). The app tells hold as soon as the end is on screen in the session being
  shown, even with the window behind others; the output then lives only in that page, and is
  gone if the app quits before it is read. It could wait for the window to be in front.

- **A terminal that falls behind is replayed, and loses what scrolled past** (M7 step 5,
  commit 4). More than 4 MB of output not yet drawn lets the page's channel go, and it comes
  back with hold's history, which is the last 4 MB: lines printed before that and not yet
  drawn are never shown. That is the price of ^C working at once; nothing says it happened.

- **A program that asks where the cursor is while no app is connected gets no answer** (M7
  step 5). While an app is connected its headless terminal for the pane answers (commit 5).
  With none, hold keeps no screen, so it answers DA1, DSR 5 and the colours the app last
  gave, but not DSR 6. The program waits out its own timeout (2 s for the Codex-style
  stand-in) and places itself blind. Answering would take a headless terminal on the host, or
  a count of rows and columns kept by hold's parser.

- **A shell can undo a pane's new size** (M7 step 5; seen as `TestResize` failing about one
  run in ten, before the test waited for the prompt). bash 3.2, which is macOS's `/bin/sh`,
  reads the terminal's size and sets it again each time it gets ready to read a line
  (readline's `set_winsize`). A size hold sets between the two is written over, so the
  programs see the old size while hold and the app have the new one, until the next resize.
  hold could read the size back a moment after setting it, and set it again.

- **A hold page keeps a terminal for every pane of its session** (M7 step 6, after commit
  6a), so a tab is shown at once: each holds up to 50,000 lines of scrollback, and each is
  replayed when the page opens (the shown tab's first, the others once those are live) and
  when the link comes back (all at once, the shown tab's attached first). A session of many
  tabs costs the page their memory, and the link their replays. Not measured past a few
  panes.

- **Each shown pane has a WebGL context of its own** (M7 step 6, commit 4). Chromium keeps
  16 a page; a tab of more than 16 panes drops the oldest, whose pane then draws with the
  DOM (the addon is let go when its context is lost) until its tab is shown again. A pane's
  context goes when its tab is hidden or the pane goes, through the addon's private
  renderer: an addon that keeps it elsewhere leaves it to the collector again.

- **A tab with no name shows its place** (M7 step 6, commit 4). Naming a tab after what runs
  in front in it (`F`'s name), as the plan had, isn't done; tabs from `newTab` (an agent's,
  an editor's) are named.

- **`@xterm/addon-fit` is still a dependency** (M7 step 6, commit 4), though the page no
  longer uses it: it goes from `package.json` and the lock file with the next change to the
  dependencies.

- **A ⌘ key doesn't end the prefix** (M7 step 6, commit 5). The ⌘ keys never reach the
  page's keys (main takes the moves, and the key input sends no ⌘ chord), so ⌃Space and then
  ⇧⌘] shows the next tab with the prefix still waiting there for one key. Leaving the window
  ends it. Main could tell the page a move it took.

- **A scrollback's file can stay in the host's temporary folder** (M7 step 6, commit 5). When
  the session's channel or the connection closes between asking hold for the editor's pane
  and hold's answer, the app can't tell whether the pane runs: it leaves the file for the
  pane's own trap, and if the pane never ran, the file stays (readable by the person only)
  until the system clears its temporary folder. The same when hold stops answering then. A
  sweep of old `tessera-scrollback.*` files on connect would end it.

- **Scroll mode's editor unzooms a zoomed tab** (M7 step 6, commit 5). Placing its pane
  ends the tab's zoom, and closing it doesn't bring it back.

- **A key held after the prefix is typed by its repeats** (M7 step 6, commit 5), as in tmux
  and zellij: ⌃Space and a held `n` shows the next tab, then types `nnn` into it. The text
  from the key input says nothing of a repeat; a held ⌃Space is told apart, by its key press.

- **Two machines of different systems that share a home folder write `bin/hold` over each
  other** (M7 step 5, commit 3; reasoned, not seen). The binary has one name whatever the
  system, so on an NFS home a Linux arm64 host and a Linux x86_64 one each find the other's,
  which doesn't run there, and write their own on every connect. Servers already running keep
  theirs, so nothing breaks but the write each time. A name with the target in it
  (`bin/hold-linux-arm64`) would end it; rule 5's words would follow.

- **A hold the host turned down is tried again only when the app starts again** (M7 step 5,
  commit 3). The build that failed is remembered per host for the run of the app, so a home
  that runs nothing doesn't get 3 MB at every reconnect. The host's new sessions are zellij's
  until then, and only web.log says why. Once hold is the holder people use (step 8), the
  host's panel should say it, with a way to try again.

- **Two Macs with different builds of the app write `bin/hold` on a shared host at each
  connect, and the older one puts the older hold back** (M7 step 5, commit 3; reasoned, not
  seen). The app writes whenever the build id there differs from its own, and has no way to
  tell older from newer. Servers already running keep the binary they started from, so
  sessions don't break: new ones start with whichever build connected last, and a host can
  have servers of both. It costs a write per connect while the two differ. A build number
  in `hold version` that only goes up, and never writing a lower one over a higher that
  speaks the same protocol, would end it.

- **A hold server that takes connections and never answers keeps its row, with no way out**
  (M7 step 5, commit 3). `hold list` names it as not answering, so the app keeps the session
  it had: right for a server slow for a poll, wrong for one stuck for good. `hold kill`
  asks the same server, so Kill and Delete fail too, and the name can't be started again.
  Only ending the server's process on the host frees it. `hold kill` could signal the pid
  it reads from the socket's peer when the server doesn't answer, and the row could say that
  the session isn't answering.

- **While hold is unknown or set aside on a host, its kept rows can't be cleared** (M7 step
  5, commit 3). The app keeps hold's last list so its names stay taken. A session in it that
  has ended since can't be started (the name is taken) nor deleted (`hold kill` finds no
  server, and "already closed" is believed only once hold answers), until the next connect.
  A kill that finds no server could drop the row whatever hold's state.

- **A `bin/hold` that hangs is never replaced** (M7 step 5, commit 3). The app asks its
  version before it writes, and gives hold up on that host after three timeouts, at every
  connect. Writing over a binary whose `version` timed out would mend it.

- **A host that keeps refusing ssh sessions leaves hold unknown for as long as it does** (M7
  step 5, commit 3). Only timeouts count toward giving up, since a refused or lost session
  says nothing about hold. Until it answers, a start there is refused, and at launch the
  session last looked at isn't shown again and agent tabs wait, because the list isn't whole.

- **`test/host/acp-client.test.ts`, "a change asked about shows its diff; an agent that
  offers no “once” is denied at once, with a note", timed out once in six runs of the whole
  Vitest suite** (5 s; it takes 0.6 s alone, and starts two agents, each a shell and node).
  The file's cases now have 20 s. If it fails again at 20 s it is a hang, not load: look at
  the second agent's start.

- **`test/e2e/hold-view.spec.ts`, "scroll mode's search", sometimes fails at "marked as
  before"**: once on CI (PR 8, 2026-12-15) and once in about 60 runs on a Mac. Day or Night is
  changed, the matches are marked in its colours, it is changed back, and the first colours
  aren't seen again within 10 s. The cause isn't known: either the page didn't hear the change
  back, or the search made again for it (`panes.ts`, the `change` listener) drew no mark. The
  second would be the app's bug, not the test's. The failure's message now says which.

- **A channel sshd refused keeps its session counted until something else looks** (found
  2026-12-15, reading `host.ts` after a CI failure; not tried). `run` goes on to a session of
  its own when its channel is lost, but `session()` waits without `dropDeadChannels` unless
  another channel is idle. On a host with a low MaxSessions and the others busy, that run
  waits for one of them, though a session is free. Dropping the dead ones in that wait would
  mend it. A refusal counts such a channel too when it was asked for at the same time, so the
  limit learned can be one too high, until the next refusal.

- **While hold isn't answering, only an open hold session says so** (M7 step 5, commits 3
  and 4). The line under a hold session's terminal gives the reason while there is no link.
  A host with no hold session open still looks like any other: its rows stay, a start is
  refused with the reason, and web.log has one line. The host's panel should say it (step 8).

- **The packaged app's macOS hold binaries aren't the manifest's bytes** (M7 step 5, commit 3).
  Signing the app signs them again, so the manifest's size and sha256 hold only for the
  Linux ones. The app checks the length of what it sends and the build id the binary says,
  not the sha256, on any system. To check the sha256 on the host, `hold.sh` would have to
  sign the macOS binaries itself, in a way the app's signing leaves alone.

- **Emoji may take one column in the terminal page, where programs give them two** (M7 step 4,
  seen in the spike, not yet looked at in the app). zellij's web client loads xterm.js 5.5
  without the unicode11 addon, so xterm.js counts 🙂 as one column by Unicode 6. tmux and the
  programs count it as two. Text after an emoji on a line may then sit a column off. The pane
  Tessera draws (M7) loads unicode11; today's page would need the shims to.

- **Day's ANSI white may not read on coloured backgrounds** (Day and Night, found in review).
  Day's white and bright white (`terminal-look.ts`, `config.kdl`'s Alucard Velvet) are greys
  chosen to read on the cream background, so white text on red or blue (`ls`'s setuid files,
  vim's ErrorMsg, htop's bars) comes out near 1.3:1, and bright white is darker than white.
  Computed, not seen: look at those programs in Day before choosing other greys.

- **A ⌘ move with no terminal attached acts unseen, late** (M7 step 1, found in review). The
  script waits up to 10 s for the session's terminal (its page still loading, or gone), then
  goes ahead: a new tab or pane is made where nobody looks, a tab switch does nothing, and a
  focus move fails with "No connected clients", shown 10 s after the key. Not acting when no
  client came would be plainer.

- **VoiceOver and Voice Control can't follow a link in a conversation** (M5 step 5, seen in
  M6). Main follows a link only within 1 s of a mouse or key event in the page, so a page
  can't open links on its own. An accessibility press, the kind VoiceOver and Voice Control
  make, raises no such event: pressing the file name in a turn's changes row through
  accessibility did nothing, where a real click opened the viewer. VoiceOver itself wasn't
  tried. Taking a link
  while `app.isAccessibilitySupportEnabled()` is true, still at most one per 500 ms, would let
  them through.

- **agy installed by hand, with no agy tab on the host, shows in the menus only after the
  host connects again** (M5 step 8). New Antigravity Conversation is hidden on a host whose
  last check found no agy; the check runs when the host connects and after the app's own
  install, and a start that finds agy (Start Again in a tab, `:chat agy`, `tessera new
  --agent agy`) shows it at once (M6 step 2).

- **An agy that can't load sessions and never answers a stopped prompt holds its
  conversation for good** (M5 step 8). After 30 s the tab shows the turn stopped, but takes
  no prompt until agy answers the old one. Start Again (M6 step 2) isn't offered there: a new
  agy would end every agy conversation on the host, not free this one. Close it and start
  another.

- **A queue held because agy hadn't stopped doesn't go on its own when agy does** (M6 step
  1). The tab no longer offers Start Again then, but the queue waits for Send Now: the
  prompt it held was refused, and nothing sends it again by itself.

- **Codex's whole turn diff goes to the page again with each change in the turn** (M6 step
  4). Codex sends it whole each time; the app splits it each time and sends the page the new
  item, which the page needs only once the turn ends. A turn changing many big files sends
  it many times over, and it counts in the conversation's limit beside the file changes.
  Holding it until the turn ends would make both once.

- **At the sidebar's narrowest, an Antigravity conversation's line has room for a few
  characters of its title** (M6 step 5). The line shows a chat mark and "Antigravity ·
  title", and the state word gives way first, but at 200 px "Antigravity" leaves the title
  about five characters ("Fix t…"). Codex's has a dozen more. A shorter name on the line
  ("agy"), or the title on a line of its own, would give it the room.

- **An agy session stays open in agy after its tab closes** (M5 step 8). The app forgets it
  and stops its turn; it doesn't ask agy to close it (`session/close` is only for agents that
  say they have it), so it holds agy's memory until the last agy tab on the host closes.

- **After a reload, an agy conversation loses what only the app knew of older turns** (M5 step
  8): the app's notes in them, and that one was stopped or failed. The last turn keeps its
  ending and its notes. A turn that ran twice with the same prompt, the second cut off and not kept by agy,
  shows the first as cut off.

- **A link to a path with `#` in it is cut at the `#`** (M5 step 5). In an agent's text,
  `[x](C#/x.cs)` opens `C`: what follows `#` is taken for a place in the file, as in a web
  address. A link to `C%23/x.cs` works.

- **A prompt sent as its session is renamed can be lost** (M5 step 5). The view turns it away
  as sent to a tab no longer shown, and answers `unsent` under the tab's old id, whose composer
  the page no longer shows.

- **0.2 started while 1.0 runs isn't stopped** (M4 step 2). 1.0 won't start while 0.2 runs,
  but 0.2 checks nothing: started second, it stops the zellij web server on port 8082 that
  1.0's standard profile uses, and starts its own. They share nothing else since the isolation
  work (docs/ISOLATION.md), and this goes with zellij (part C). Until then only one should be
  open at a time.

- **A hold server outside the window is ended with a frame** (the isolation work, part A).
  Kill and Delete on a session "Started by an older Tessera" run the app's `hold kill`, which
  sends that server `K`. Nothing but a comment keeps a later protocol from changing `K`; the
  guard's digest would show the change, not refuse it. Ending by the server's pid from the
  list (SIGTERM, as the dev clean-up does) would need no frame.

- **Two dev data versions can't run at once any more** (the isolation work, part A). From
  version 3 every dev version shares `Tessera-dev` (Chromium's data and the single-instance
  lock), as ISOLATION.md's identity sets, where each older version had a support folder of its
  own. A second dev app at another version exits as a second instance.

- **A channel ended for running past its time may still hold its ssh session.** The app
  kills its ssh at once and counts the session free, while sshd keeps it until the script
  there stops. On a host with a low session limit the next session asked for may be turned
  away, and the app then takes the host to allow fewer. A channel given up while idle waits for
  its ssh to end first. Waiting for the script there to stop too would fix it.

- **Keys typed between ⌘K and the palette drawing go nowhere** (M3 step 5). Main gives the
  overlay view the keys as soon as the snapshot has a palette; its field exists a frame or two
  later. Keeping the palette drawn while the view is hidden would fix it, if it shows up in use.
  - Just after, as the view is shown and given the keys, its field can lose its focus for a
    moment (why isn't known; seen in `overlays.spec.ts`). Text typed then goes to the field
    (`strayKeyForField`); Return, Tab, Esc and the arrows are lost, as is a question's first key.

- **The viewer, against 0.2** (M3 step 6):
  - HEIC and TIFF pictures don't show: Chromium can't draw them, where 0.2's WebKit could. The
    page says "Can't show this image". Converting them on the Mac (`sips`) would fix it.
  - A PDF that changes on disk goes back to its first page: Chromium's PDF viewer loads it
    again. 0.2's PDFKit view kept the page.
  - A page's script can still send the view somewhere within a second of a click or a key in
    it: main can't tell a link's click from any other. 0.2 knew which navigation was a link.
  - When the viewer is hidden while it has the keys, they go to the window's page, not to the
    terminal, until something is clicked.
  - Nothing stops a page starting a download; Electron then asks where to save it.

- **Hover previews, as in 0.2** (M3 step 6):
  - A file gone between the underline and the card says "Empty file": `linesScript`'s status
    is `head`'s, so a file that can't be opened reads as empty. A test for it before `sed`
    would change 0.2's script, which the oracle keeps byte for byte.
  - A path under a home folder reached through a link (the tests' `/tmp`) is shown whole, not
    with `~`: zellij gives the pane's folder resolved.

- **Open in Editor's limits** (M3 step 9):
  - The line typed into the tab's shell is written for sh, bash, zsh and fish 3+. In fish a
    backslash in the path is read as an escape; nushell has no `&&`; csh expands `!` in
    quotes. It also goes into the shell's history, as an agent's start does.
  - The host's editor is asked once per connect: a changed `$EDITOR` needs Reconnect.
  - A path with a control character is refused rather than typed; the typed line can't carry
    one safely. Starting the editor without typing (a script the tab runs) would lift that.
  - Editors without `+N` (code, hx, subl) open at the top. `code -g file:N` and `hx file:N`
    would take the line.

- **Dragging in the sidebar** (M3 step 9):
  - A host goes last only when dropped on the lower half of the last host's section, and
    above a tall one only past its middle: the place is by the sections' middles. Their
    headers would be better marks.
  - A drop sends places by index, worked out from the snapshot the page has. A session that
    appears mid-drag can shift it by one. Refs would not.

- **Copy as Plain Text says nothing while it reads** (M3 step 9). Over a slow ssh link the
  read can take seconds; something copied meanwhile is then replaced when it lands, and an
  empty file empties the clipboard without a word. A transfer row, or a short note once it is
  copied, would show it.

- **No e2e on an ssh host** (M3 step 10). The plan had one on a Debian container: a session's
  view loading over the tunnel with its partition's cookie, and the host's Full Access. It
  needs Docker where Electron runs. This Mac has it now (OrbStack, since M6), so the test can
  be written and run here; CI's macOS runner still hasn't. A self-hosted Mac runner with
  OrbStack, or a Linux job running Electron under Xvfb, would.

- **Attention, against 0.2** (M3 step 7):
  - A notification left in Notification Center from an earlier run does nothing when clicked:
    Electron only reports clicks on notifications this run posted. 0.2 put the agent in the
    notification's `userInfo`, and its delegate got every click.
  - A network drop shorter than 5 s isn't noticed: main samples `net.isOnline` every 5 s. 0.2
    was told each change by `NWPathMonitor`. Hosts still reconnect on their own; they are just
    checked later.

- `tessera keys` goes through `zellij action send-keys`, which writes a program the legacy
  forms even when it asked for the kitty keyboard protocol (zellij 0.46.1): in Claude Code,
  Shift+Enter arrives as Enter. zellij doesn't say which protocol a pane's program asked for,
  so the app can't encode the keys itself yet.

- **`tessera watch` into a program that stops reading (`| head -1`) runs on until the pane
  next changes.** Only a write finds that a pipe's reader has gone, and the script can't write
  anything that wouldn't show. On a still pane it holds one of the host's 3 watch places until
  the pane changes or closes. `wait --match` covers the usual case; a way for the script to
  notice without writing would fix the rest.

- **An action sent the moment a session is created can be dropped.** zellij 0.46.1 ignored a
  `new-pane` sent right after `attach --create-background` (found in M2's tests; a second
  later it works). 0.2 is the same. Anything the app or `tessera` does to a session it has just
  started (a new agent tab) should first wait until the session answers.

- **Once, after the Mac slept overnight, a window's views stopped drawing** (M3's step 0: the
  window's own page drew, its `WebContentsView`s stayed blank and `capturePage` failed). Not
  seen again. If it comes back in the app, laying the views out again on `powerMonitor`'s
  `resume` is the first thing to try.

- **`zellij web --stop` can leave the server running.** Once in M2's tests it was still
  answering 5 s later; a second stop ended it. `ensureWebServer` stops a web server that isn't
  the app's once and waits up to 5 s; then the connect fails ("Could not stop the old zellij
  web server.") and tries again later. Stopping it again inside that wait would fix it.

- **On macOS, zellij keeps its session list under HOME** (`~/Library/Caches`, whatever
  `XDG_CACHE_HOME` says, found in 0.2). A web server started with another HOME has sessions
  the app's `list-sessions` doesn't show, even in the same socket folder. The app copies the
  server's socket and data variables, not HOME.

- **0.2's scripts fail on busybox hosts** in places 1.0 fixed (docs/TESTING.md, step 5):
  an HTML file in the viewer can't load its pictures or styles, and a paste into an agent
  fails. The Swift app still has both. Its fix for the web server's environment (branch
  `fix/zellij-socket-environment`) finds the server's process with `ps -u` and `ps -p`, which
  busybox's ps hasn't, so there it can't connect.

- **An rc file that never finishes holds up a connect** (M5 step 2). The scripts that ask the
  interactive shell for its proxy variables (`login-proxy.sh`) and for where the tools are
  (`tools`) wait for it with no limit, as 0.2's do: a `.zshrc` that waits on the network or
  leaves something holding its output stalls them until the connect's own time runs out. The
  agent's launch script asks it in the background and gives up after 10 s
  (`agent-launch.ts`); the others could do the same.

## Carried over from 0.2

These hold for 1.0 too, since 1.0 does what 0.2 does.

### Agents using Tessera

Decided: agents get an interface of their own, the `tessera` command, which speaks the
palette's language. An agent on a host reaches only that host unless the user gives it full
access (1.0); what they do is logged. No agent is built into the
app. Next:

- An instruction file for agents: what `tessera` does and when to use it, to add to their own
  global instructions.
- A helper slot: an agent of the user's choice in a fixed session, called up with a hotkey.
- An MCP server on top of `tessera`, if an agent needs one.
- One list of commands for the palette and `tessera`. Both are data now (`src/core/palette.ts`,
  `cli.ts`'s specs) but still separate: the palette acts on the selection and `tessera` on
  targets, and they share only new, open, quit, delete, seen and the agent tabs. Sharing those
  summaries is the next step.

### Hosts and zellij

- A running session can keep the keys of the config it started with. `~/zm-viewer-test`,
  started before sessions started locked, starts locked but still unlocks with ⌃G and ignores
  ⌃⇧G. Why isn't known yet. Quitting the session and starting it again gives it the current
  keys.
- Going to an agent can move another terminal attached to the same session (say, `zellij attach`
  in iTerm) instead of Tessera's. zellij's CLI switches tabs for the client that typed last,
  else the first attached, and has no way to name a client. Only keys make a client the last.
- Warn when a host's zellij is newer than 0.46.1. The shims were checked against 0.46.1 only.

### Later

- A private GitHub repository: a backup, and issues instead of this file. Needs the owner's OK
  before anything is pushed.
- **Keeping a turn running through a drop** (M5). Decided by the owner on 2026-12-08: keep
  them, through hold, built after ISOLATION.md's part B. Now a turn running when its
  connection goes (the ssh connection dropped, the Mac asleep) is lost, with any approval it
  waited on: the tab shows it cut off, with Send Again, and the history comes back when the
  agent starts again (`thread/resume`, or `session/load` for an agy that has it). One running
  when the app quits is lost too, and after the restart shows as stopped (Codex) or done
  (agy), as the agent's record has it. The two ways weighed in M5 were each against rule 5:
  Codex's `codex app-server daemon`, which needs Codex's standalone install, updates itself
  and stays running on the host; or `bin/tessera` holding the agent between the app's
  connections. hold is already allowed to outlive the app (rule 5, ISOLATION.md's runtime), so
  it keeps the agent's program and what it says while the app is away, and gives it back when
  the app links again, as it does for a terminal. The turn goes on unseen meanwhile: files
  change, and a question waits for the person's return. A change to hold's protocol, so it
  raises P (and dev's data version).
