# Testing

## Automatic checks
- `swift build -c release && .build/release/zm-check` runs the checks:
  - parsing, path tokens, file kinds, Markdown output, pane lookup, folder confinement;
  - `sh -n` on every host script;
  - `node --check` on every injected script;
  - the resize gate's behaviour in node (one run per burst, none while held, one after);
  - the standard config: written as is, with zsh, not rewritten when unchanged, and
    `zellij setup --check` accepts it;
  - the palette's pieces: fuzzy matching and its order, reading ":"/"?" input, command names
    by unique start (and `delete` only in full), Back / Forward / last-session history, and
    which agent ⌘T picks on a host.
- The `tessera` command: parsing every command and option, targets (folders, last parts,
  few letters, hosts, panes, ambiguity), the tables and JSON, when `wait` is over, and its
  script run end to end against a test socket. That covers arguments with quotes, line breaks
  and non-ASCII text, stdin, every exit status, a stale socket skipped and none answering.
- `tessera` was tried for real on This Mac and server (build 69b6b5b-dirty from
  feat/tessera-cli, installed for the test):
  - `context`, `sessions`, `agents` (also `--json`, `--waiting`), and the error paths;
  - `tab codex --prompt` in `~/zm-viewer-test`, `wait` until it answered, `read`, `send` with
    another prompt, `wait` again, a `wait` with nothing new timing out (124), `seen`;
  - `new` in a fresh folder, then from that session's own shell `command -v tessera` and
    `tessera context` (session and pane right), `send -` from stdin, `quit`, `delete`;
  - on server: the forwarded socket, `read .` from a session's folder, a fuzzy `read`, and
    `new`, then `tab` (through a hidden client over ssh), `wait`, `read`. `tessera` ran inside
    that session's shell and reached the app back through the forward.
  The tabs and sessions opened for this were closed and deleted again.
- The install, agent-check and probe scripts were run in a throwaway home with a stand-in
  `curl`:
  - zellij: it installs when the checksum matches and refuses when it doesn't.
  - Agents: the check tells "installed" from "installed, not on PATH".
- The Mac side of the offline install was run in a harness against a local web server holding a
  stand-in release: download into an empty folder, reuse when offline, wrong checksum, 404, no
  server, and bad kept files replaced by a good download.
  - The two install scripts for it (host download exiting 7, install from stdin) were not run:
    a safety check blocks running them from here, because they delete their temp folder. They
    pass `sh -n`.
- On the ssh host "server" (Linux, dash, GNU tar 1.35), in throwaway folders since removed:
  - The streams, over ssh: paste into a folder (UTF-8 and `$` in names, links, no `._` files or
    xattrs, an 8 MB binary identical), new names on a second paste, the temporary place and its
    week-old pruning, a place that can't be made, an 8 MB file and a folder back, a missing
    file, and `du` sizes.
  - Cancel over an app-style master (`-S`, no ControlPersist): a fetch of a 1 GB file and a
    500 MB paste each stop in under 0.5 s, with no partial file on the Mac and no staging
    folder, file, `tar` or `cat` left on server.
  - The kept shells (the app's `ShellChannel.swift`): the speed above, 8 requests in flight,
    300 KB of binary with stderr and status, a background job's late output, and a timeout
    ending the channel with nothing left behind.
  - In Tessera, through a temporary hook (since removed), in a test session `~/tessera-test`
    made and deleted through the app: the focused pane (a shell with its folder), files, a
    folder and a picture pasted into the shell's folder with the names typed; Codex started in
    that pane: seen as an agent behind its python wrapper, a picture went to
    `~/.cache/tessera/paste/…` and Codex showed `[Image #1]`; hover previews of every kind
    (text around a line, PNG, PDF, folder, `.env` held back, binary, missing line); the viewer
    at a line; Copy of a picture (file URL + PNG + TIFF), a folder and a 150 MB file (identical);
    Download of a file and a folder (identical, written under a hidden name until complete);
    the 200 MB prompt. Quitting the app ends its loops on server and their folders go.
- zm-check also covers the transfer pieces: the shell-channel parser and the real loop under
  `/bin/sh` (binary output, stderr, exit status, a background job's late output, 200 KB),
  `placeScript` into a folder and into `~/.cache` (with a stand-in HOME), free names, typed
  paths, and which pane a paste goes to. It also checks the loop's folder goes at end of input
  and when its reader leaves mid-request; macOS's `/bin/sh` (bash) ignores SIGPIPE, so only a
  host whose `sh` is dash showed that bug (checked on server).
- The streams were run in a harness that compiles `TransferJob.swift` with local `sh` standing in
  for ssh (22 checks): paste into a folder and a temporary place, no overwrite, links, no Mac
  metadata, a picture's bytes, a place that can't be made, a 6 MB binary file and a folder back
  byte for byte, a missing file, cancel (0.3 s), and a host side that quits early.
- `PasteSource` was run on the real pasteboard: Finder-style files, a PNG, TIFF only (becomes
  PNG), text beside a picture, plain text and a web link (text). The user's clipboard was
  saved before and put back after.
- In Tessera, through a temporary hook (since removed) that handed files to the paste code,
  because my tools may not press Paste: files and a folder into a shell's folder (names typed),
  a picture into the shell's folder, Paste as Paths (a file of this Mac typed as its own path;
  a picture into `~/.cache/tessera/paste`), and a picture into a Codex pane (temporary copy,
  Codex showed `[Image #1]`). With This Mac forced through the ssh-style streams: Copy of a
  picture (file URL + PNG + TIFF) and a folder, the cache reused, Download of a file and a
  folder (identical, second one "name 2.bin"), and the 200 MB prompt → Download. Test files
  were removed afterwards.
- The page side (right-click on a path sends it, elsewhere the page's menu stays; ⌥⌘V reaches
  the menu and not the terminal; the cursor cell) was checked on the xterm.js test page.
- Click handling was checked in a page running zellij's xterm.js in mouse-reporting mode:
  - A click opens once; a double-click or a drag opens nothing.
  - Links open on a click, and ⌘-click opens at once.
- `ZM_DEMO=1 ZM_DEMO_VIEW=/abs/file[:line],… ZM_SNAPSHOT=/tmp/x ZM_SNAPSHOT_WAIT=4` opens real
  files of this Mac in the viewer and saves a PNG of the window.
  - With no screen to capture (display asleep), the window is drawn offscreen instead: web
    views come from their own snapshots, and PDF pages don't show.
  - A snapshot of a real (non-demo) run quits the normal way, so its login tokens are revoked.

## Not yet checked by hand (needs the screen)
- Sessions starting locked: checked on This Mac in a session started with the new config
  (⌃⇧G in the terminal unlocks, again locks; the bar follows). Not checked on a Linux host,
  nor in the user's own sessions.
- Shifted keys with an input method: checked with Squirrel (Hans) in a throwaway session on
  This Mac: Shift+9 gives "（" once on the first press; Shift+A, "，" and pinyin still arrive
  once. Not checked with Apple's own Pinyin, Sogou or a Japanese input method.
- Going to an agent while its session's terminal is still connecting: checked on This Mac with
  `tessera go` to two panes titled like Claude Code in a throwaway session left on the other
  tab. The terminal joined a second later and showed the right tab; with it connected, `go`
  switched both ways. Not checked: a click on a notification or a sidebar row, ⌘J, a real
  agent finishing, and a session on an ssh host.
- `tessera go`, `open` and `--go`: they change what the window shows, and the user was using
  it at the time. Also `tab` starting claude or agy on a prompt (`agy -i`): only Codex was.
- `tessera` on a home shared by several hosts (NFS), on a host without curl, and in a session
  started by the web server after it was restarted (PATH).
- New Session's folder completion: Return (on a highlighted row, on a partial name), ↑ and ⇧⇥,
  and the list's width when it shows "No folders". Checked with real keys on server: Tab with
  one match, Tab–↓–Tab with several, Tab after a partial name inside a folder, Esc; and `:new
  This Mac:~/zm-v⇥` in the palette. The grey completion was checked the same way: it follows
  typing and the highlight, lines up with the text in both fonts, and → takes it. Not checked:
  a path longer than the field (the grey text should be cut off at its edge).
- A plain click on a path in a live terminal (checked in the xterm.js test page only), and
  Return / ↑↓ in Open File's list (clicking an item there was checked).
- A real install: zellij from GitHub, and the agents' installers (none were run). Also an
  install on a host without internet, sent from this Mac.
- Whether sessions already running pick up the shorter tab bar, or only new ones (the window
  couldn't be captured at the time).
- ⌘O pressed from the terminal. The other shortcuts were checked with real key events while
  the terminal had focus (the user lent the screen): ⌃⇥ twice, ⌘[ ⌘], ⌘K + letters + Return,
  Esc, focus going back to the terminal after the palette, ⌘2, ⌘T (Codex on This Mac), ⌘J
  twice across two finished Codex agents, and holding ⌘. The ⌘-hold check logged the events: ⌘
  arrives as flagsChanged, the numbers come up 480 ms later and go when it's let go. A build that
  kept them up showed ⌘1–⌘5 on the rows.
- OSC 52 copy, and an agent notification banner (macOS asks for permission on the first one).
- New Agent Tab starting claude / agy (codex checked: its tab opens and Codex starts).
- PDF pages, and dragging the viewer divider (should send zellij one resize, on release).
- How the terminal font looks at other sizes (the resizes and the saved setting are checked).
- Turn On Sharing for a session on an ssh host (checked on This Mac only).
- ⌘V and the two Paste items pressed by hand (my tools refuse menu items that read the
  clipboard), a real drag from Finder, the right-click menu popping up, and Cancel in the panel.
  The code behind them ran on server through the hook; only these entry points didn't.
- Claude Code and Antigravity taking a pasted picture's path (Codex did, here and on server).
- The Downloads stack bouncing in the Dock after a download (the file lands and is renamed; the
  bounce itself couldn't be seen).
- A finish clearing on its own once Tessera comes to the front with that tab showing (checked:
  it stays while the app is in the back; zellij does report the shown tab). Also no banner for
  an agent finishing on screen, the × on hover, and dragging the sidebar's edge.
