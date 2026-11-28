# How Tessera works

What each part does and why, for whoever changes it next. The notes are for zellij 0.46.1,
checked against the assets the local `zellij web` serves.

What changed when is in [CHANGELOG.md](../CHANGELOG.md); how it is checked, in
[TESTING.md](TESTING.md); what is still open, in [BACKLOG.md](../BACKLOG.md).

## Parts
- **Agent tabs** (`ZMCore/Agents.swift`, `Attention.swift`, `AgentViews.swift`): every host
  polls `list-panes --json --all` every 2 s. A pane is an agent if zellij's attention names an app
  (OSC 7501 from Claude Code / Codex / Antigravity), or its command or title is a known agent.
  - The sidebar (see **Window and sidebar**) says what each session's agents are doing; agents
    waiting on you are listed on top.
  - After the agent's name a row shows its label (`Agents.topic` / `Agents.labeled`). The first
    that applies wins:
    - the agent's topic: its pane title minus the status glyph, e.g. "Fix sidebar rows" from
      Claude Code's "✳ Fix sidebar rows";
    - the tab's name, when it says more than the agent's name;
    - nothing.
    Titles that only name the agent, a folder, the tab or a command line count as no topic. A
    freshly opened Codex shows its folder and agy shows "agy" until they get a prompt. Tab names
    that say nothing: zellij's "Tab #3", shell titles, and New Agent Tab's names such as "codex".
    When two agents of a session would read the same, both get a number ("review · 1", or just
    "1"/"2"). That covers several agents in one tab and tabs with the same name. The label also
    goes in notification subtitles.
    - Checked in the app with two Codex and one agy in `~/zm-viewer-test`, none prompted yet:
      the rows read "Codex 1", "Antigravity", "Codex 2". Not yet seen live: a title that carries
      a task. Codex and agy haven't been prompted here, and Claude Code's "✳ <task>" title
      format is only covered by the zm-check cases.
  - ⌘J jumps to the next agent waiting on you.
  - **Going to an agent** (a click, a notification, ⌘J, `tessera go`) selects its session, then
    runs `go-to-tab-by-id` and `focus-pane-id` on the host (`Agents.focusScript`). zellij does
    these for one client only: the last one that typed, else the first attached. Focus and mouse
    reports and resizes don't count (checked with two clients on 0.46.1). With no client
    attached the switch is dropped, and the next client joins on the tab the session showed
    last. So the script first waits, up to 10 s, until `list-clients` shows a client
    (`HostScripts.waitForClient`): Tessera's terminal is often still connecting. While it waits,
    the polls' answer on which tab is shown is ignored for that session.
  - **Seen** (`Attention.swift`): finished and failed stay marked until looked at, then read as
    idle. Looked at means the agent's tab was on screen in Tessera (the app in front, its session
    selected, and the tab shown by Tessera's terminal), or you clicked it, or dismissed it (× on
    hover, or right-click ▸ Dismiss). Which tab a terminal shows comes from `list-tabs --json
    --state` (`other_focused_clients`), fetched in the same poll as the panes. Clearing one also
    runs zellij's `mark-pane-seen`. At launch, a finish counts as unseen only when zellij's own
    attention status still says done/failed: the agent's last report (`program_status` "Done")
    never changes, and `mark-pane-seen` doesn't touch it (checked on server: attention Idle,
    seen false, report Done, before and after). Needs-you stays until answered.
  - Notifications fire on needs-you / failed / finished, but not for an agent on screen; the
    Dock badge counts agents waiting on you. The sidebar shows how long ago each state began
    (zellij's `changed_ms`).
  - Session ▸ New Agent Tab opens a tab in the session's folder and starts the agent there.
- **Window and sidebar** (`Sidebar.swift`, `ContentView.swift`): no title bar or toolbar. The
  terminal reaches the top edge; the window's buttons sit in the sidebar's first row, with Hide
  Sidebar, the viewer toggle and a + menu (new session on a host, add host) on its right. Not a
  NavigationSplitView: under a hidden title bar its floating sidebar started 9 or 31 pt down,
  depending on the launch. The sidebar is dragged wider or narrower at its edge (200–420 pt) and
  hidden with View ▸ Hide Sidebar (⌃⌘S); then a 32 pt band shows the window's buttons, the way
  back and where you are. Width and hidden are kept between launches.
  - One column on the left carries all state: an agent working (turning arc), needing you (!),
    finished (✓), failed (✗); a folder not running (ring), a session that ended (orange ring).
    Nothing else goes in it, so scanning down it shows where something is happening.
  - A session reads as its folder's name (the parent path only when two share a name). The
    selected one lists its agents, one line each, with a mark on the one whose tab is on screen;
    clicking one brings its tab up. Other sessions say it in one line: the most urgent agent,
    its label, "+N" for the rest, in the colour of what it is doing.
  - "Waiting on you" on top lists agents that need you, finished or failed, across hosts, with
    the folder and host, and the message when it needs you. Gone when empty.
  - Hosts are small capital labels; + (new session) and ⋯ (host menu) show on hover. Session rows
    have a + on hover for New Agent Tab. No "New Session…" rows, no Add Host footer.
- **Keyboard and the palette** (`Palette.swift`, `ZMCore/Navigation.swift`,
  `ZMCore/FolderCompletion.swift`, `App.swift`, `Sheets.swift`).
  The rule: the shortcuts you use all day take no looking. A key that needs you to read the
  screen first (⌘3 for "the third session") is slow, so it is there but not the main way.
  - The blind ones:
    - ⌃⇥ goes back to the session before this one; pressed again, it returns (vim's `:b#`).
    - ⌘[ and ⌘] go back and forward through the sessions you looked at, like a browser.
    - ⌘J goes to the next agent waiting on you; pressed again, the one after.
    - ⌘T opens a tab with the agent you last started (kept in `LastAgent`), if the session's
      host has it; otherwise one the host has (`HostSetup.agentForNewTab`), without changing
      which one counts as last. The menu item names the agent it will start. ⇧⌘T asks which.
      Asking for an agent the host doesn't have (`:claude`, the New Agent Tab menu) says so
      instead of opening a tab where the shell reports "command not found".
    - ⌥⌘J clears every finished and failed agent.
  - ⌘K (`CommandPalette`, replacing the old Go to Session list) goes to any session, folder or
    agent by a few letters of its name.
    - The matching is in `Fuzzy` ("lif" → life-ops, "zvt" → zm-viewer-test, "server lif"
      matches across name and host).
    - With nothing typed, the list starts with the sessions you were last in, then agents
      waiting on you, then the rest. The session you're in comes last.
    - Return goes to the top match, so ⌘K, a few letters and Return is blind as long as the
      letters are distinctive.
  - After ":" (or ">", or ⇧⌘P) it runs commands, the vim way:
    - Any unique start of a name or alias will do: `:q`, `:cl`, `:j`.
    - `delete` (the one that destroys something) answers only to its full name, unless you moved
      the highlight onto it yourself.
    - Tab completes the name, then the argument. Folders complete as in New Session (below):
      `:new ~/macb⇥`, `:new server:~/x`. Tab finishes the name as far as it is certain and
      otherwise takes the highlighted folder; Return takes the folder you moved to, or the one
      starting with what is typed.
    - The row under the command says what Return will do ("starts a session in ~/x on This
      Mac"). A command that can't run says why in the palette instead of closing.
    - Commands: new, open (e), claude / codex / agy, agent, quit (q), delete, start, waiting
      (j), seen, last, back, forward, next, previous, sidebar, viewer, font + / - / 0,
      previews, reconnect, host, copy-path (yank), forget, help.
  - New Session's Folder field completes the way a shell does (`FolderCompletion`, shared with
    `:new`). The parent folder is listed once over the host's ssh and matched as you type
    (`Fuzzy`: names starting with the letters first, then "rev" → cce_reverse).
    - Tab finishes the name: all of it and a slash when one folder fits, else what every
      folder starting with the letters shares. When that adds nothing it highlights the first
      row, and the next Tab takes it. ↑↓ move the highlight.
    - Return opens the highlighted folder, else the one folder starting with what is typed
      ("~/zm" → ~/zm-viewer-test), else the text. A loose match is never opened for a name that
      doesn't exist.
    - The field is the palette's `PaletteField` (an NSTextField): SwiftUI's TextField moves
      focus on Tab, and the default button takes Return before it.
  - Both fields show what Tab would add in grey after the caret (`Ghost`), only when Tab adds to
    the end of the text: so it is never a guess that Tab doesn't follow. With several folders
    fitting there is none until Tab or ↓ highlights one. → at the end of the text takes it, as in
    fish. The grey text is a view over the field editor, placed after the last glyph from its
    layout manager, and cut off where the editor's visible part ends.
  - "?" (or ⌘/, Help ▸ Keyboard Shortcuts) lists every shortcut. Letters after it filter the
    list.
  - ⌘1–⌘9 still pick a session by its place in the sidebar. Holding ⌘ alone for half a second
    shows the numbers on the rows; they go when ⌘ is let go or the app goes to the back.
  - Where you were is kept between launches (`RecentSessions` in UserDefaults). At launch, the
    last session comes back once its host lists it, unless you picked one first.
  - ⌃⇥ is caught by the app's key monitor before the terminal sees it (when no sheet is open).
    The rest are menu items (mostly the Session menu), so they reach the app while the
    terminal has focus.
- **Viewer** (`FileViewer.swift`, `ViewerViews.swift`, `ZMCore/Viewer.swift`, `ViewerPage.swift`):
  a right-hand pane with tabs.
  - Formats: Markdown (Foundation's parser → HTML), code (highlighted, line marked), HTML,
    images, PDF (PDFKit), folders, and unknown text files.
  - Files are read over the host's ssh master; the page reloads when the file's size or mtime
    changes, keeping its scroll position.
  - Edit opens `zellij action edit --floating` ($EDITOR, e.g. nvim) in the session.
  - Other actions: ⌘O Open File…, ⌘\ show/hide, "Open on This Mac" (an ssh host's file comes
    through the copy cache first). The ⋯ menu also has Copy and Download, and folder rows have a
    right-click menu: Open, Open on This Mac, Copy, Download, Copy Path (see Files below).
- **Terminal extras** (`WebShims.terminalExtras`), injected into the zellij web client:
  - ⌘ keys go to the app's menus. ⌘C copies the xterm selection. ⌘←/→/⌫ act as line
    start / end / kill.
  - ⇧⏎ reaches the program as Shift+Enter (`CSI 13;2u`), so Codex takes it as a new line while
    ⏎ still submits. zellij's web client leaves it to xterm.js, which sends a plain Enter. Not
    while an input method is composing.
  - Shifted keys from an input method (`WebShims.shiftedInput`): Squirrel commits Shift+9's
    "（" before WebKit sends that key's keydown, and xterm.js, which leaves text to the key's
    own events while Shift is down, dropped it. The script sends text committed outside a
    composition while Shift is down; in any other order xterm.js sends it. zm-check replays
    the orders of events logged from Squirrel and the US layout in node.
  - OSC 52 copies go to the Mac clipboard; clipboard reads are refused.
  - Paths in the output are underlined on hover once the host confirms they exist. A click
    opens them in the viewer, a click on a web link opens the browser. It has to be a click:
    a drag still selects, and a double-click (select a word) opens nothing, so a single click
    opens after 250 ms. Shift- and ⌘-click open at once; zellij never sees a ⌘-click.
    - The script finds what's under the pointer itself (`targetAt`, the same lookup for every
      kind of click) and doesn't use xterm's link activation, which is a no-op now. See Fixed.
  - Hover preview: a card below a path that exists shows what it holds (`HostRuntime.preview`,
    `ZMCore/PathPreview.swift`, `HoverPreview.swift`):
    - text: 14 lines from the top, or around the line `file:42` names, with that line marked;
      escape codes and control characters are dropped;
    - images (any format ImageIO reads) and a PDF's first page: a picture drawn on the Mac,
      with pixel size or page count. Nothing past 12 / 24 MB is fetched from this Mac, and
      nothing past 4 / 8 MB over ssh;
    - folders: their first entries, folders first;
    - otherwise a note: binary file, empty file, no such line.
    When (View ▸ Hover Previews, saved; `window.__zmPreviewMode` in the page):
    - Automatically (default): the pointer has stayed still on the path for 500 ms (moves of up
      to 3 px don't count), and it's been 600 ms since the last key, click or scroll. Passing
      over paths, or typing with the pointer parked on one, brings none up. The user asked
      for light guards, not strict ones, so there's no focus requirement.
    - While ⌥ Is Held: only then.
    - Off.
    Pressing ⌥ shows one at once in the first two. Moving off the word, a click, a key, a
    scroll, or the word changing under it hides the card. Answers are kept 5 s. Files that may
    hold secrets (`.ssh/`, `.env*`, `id_*`, `*.pem`, `credentials`, …) aren't shown, since the
    card comes up without being asked; a click still opens them.
    - Checked on the redraw test page with exact synthetic timings: passing over, 300 ms (none)
      vs 700 ms (shown), jitter, moving within the word, typing just before, a key hiding it,
      ⌥ at once, ⌥-only mode (none at rest, shown with ⌥, gone on release), Off. The menu is
      there in Tessera; the card itself hasn't been seen in Tessera (see Fixed).
  - Right-click on a path that exists: the app's menu for it (Open, Open on This Mac, Show in
    Finder on This Mac, Copy “name”, Download on ssh hosts, Copy Path) instead of the page's.
    Right-click elsewhere keeps the page's menu.
  - Paths, the viewer and previews work the same on ssh hosts: every check, read, listing and
    preview goes through `HostRuntime.run`, over the host's ssh master connection. Only "Open
    on This Mac" differs (it copies the file over first). Checked on the ssh host "server":
    every preview kind, and the viewer opening a file at a line.

- **Files between this Mac and hosts** (`ZMCore/Transfer.swift`, `TransferJob.swift`,
  `Transfers.swift`, `Clipboard.swift`, `PasteSource.swift`, `ShellChannel.swift`). Only what a
  terminal does badly and what crosses the Mac↔host line: no file browser, editor, search, git,
  rename or delete (agreed with the user, so the app doesn't turn into an IDE).
  - Persistent shells: on an ssh host, `HostRuntime.run` sends each command to one of up to 3
    `sh` loops kept open over the master (`ShellChannelProtocol`: the script as one base64 line,
    the answer as `ZMR status outlen errlen` and the bytes), so a path check or preview is one
    round trip instead of a new ssh session (on "server": 7–10 ms instead of 17–21 ms; the gap
    grows with distance). A channel that dies or times out is closed and the command runs the
    old way; big reads and transfers have sessions of their own. The channels close with the
    master. Each loop keeps its output files in `$TMPDIR/zm-chan.XXXXXX`, removed when the loop
    ends, also when the app drops it mid-request (SIGPIPE is trapped; see Fixed).
  - Pasting into a terminal (⌘V, This Mac and ssh): files and folders (Finder's Copy) or a picture
    with no text beside it (a screenshot, Copy Image) are sent as files; anything else pastes as
    text, through WebKit's own paste. Where they go depends on the pane that has focus
    (`FocusedPane`, from `list-clients` + `list-panes --json`; with several clients, the one
    whose pane holds the cursor):
    - a shell at its prompt: into its folder, as a paste in Finder would (taken names get
      "-2"); their names are then typed in;
    - an agent (also behind a wrapper: codex-shared-state) or any other program: temporary
      copies in `~/.cache/tessera/paste/<time>-XXXX/` on the host, their absolute paths typed
      in as a bracketed paste, so Claude Code / Codex attach a picture (Codex showed
      `[Image #1]`). On This Mac, files keep their own paths and nothing is copied. Folders
      there older than 7 days go at the next paste;
    - Edit ▸ Paste into Current Folder (⌥⌘V) and Paste as Paths (⇧⌥⌘V) choose the other way.
    - One tar stream (`bsdtar -H`: the items' links followed, links inside folders kept; no Mac
      metadata or `._` files) into `Transfer.placeScript`, which unpacks into a staging folder
      and moves each item in; it never overwrites. Above 500 MB it asks first.
  - Dropping files from Finder (or a picture) on a terminal does the same as ⌘V. It goes to the
    focused pane, not the pane under the pointer.
  - Copy (path menu, viewer): This Mac's file goes on the clipboard as is. An ssh host's comes
    through `~/Library/Caches/ZellijManager/files/<host>/<key>/` (files reused while size and
    mtime match, folders fetched each time, kept a week), up to 200 MB; past that it offers
    Download. The clipboard gets the file URL and its name, and a picture's PNG/TIFF too, so
    Finder pastes a file and other apps a picture.
  - Download (ssh hosts): to ~/Downloads under a free Finder-style name ("name 2.ext"), written
    under a hidden name and renamed when complete. It posts `com.apple.DownloadFileFinished`, which
    bounces the Dock's Downloads stack (not watched).
  - The panel at the bottom right shows a transfer that takes more than 0.4 s (bytes, a bar,
    cancel) and what finished (Show in Finder for downloads). Quick temporary pastes and copies
    pass without a card; pastes into a folder always say where they went.
  - ⌘O (Open File) lists the files on screen, the newest output first; typing filters the
    list, ↑/↓ choose, Return opens. Anything else typed there is opened as a path.
  - Relative paths are tried in the clicked pane's folder, then the session's folder, then
    the other panes' folders. `file:line:col` and `#L42` jump to the line.
  - Web links and OSC 8 links open in the browser; `file://` links open in the viewer. Every
    browser open is logged in `~/Library/Logs/ZellijManager/web.log` with where it came from.
    A page never sends itself to the browser: only a clicked link does.

- **Sessions** (`AppModel.quit/delete`, `TerminalPool`):
  - Quit Session (also in the Session menu) ends the programs; the folder's row stays, and Start
    begins a new session there. zellij 0.46.1 keeps nothing to resume after `kill-session`
    (checked: with and without a client attached, after a minute; Ctrl+q and `exit` in the last
    pane neither). A row shows "This session ended … Resume" only when zellij lists the session
    as EXITED, which it does when a session ends some other way (a crash, a killed server).
  - Delete Session ends it and forgets the folder, so the row goes.
  - A terminal the app lets go of is unloaded, not just hidden. Otherwise its page stays a zellij
    client and, once the session ends, reloads itself; zellij's web server then starts the
    session again.
  - A page reloading itself is let through only while its session still runs.
  - A terminal's page loads once the view has its real size. At zero size zellij's client joins
    as 1 row × 2 columns, and every shell redraws its prompt at that width (stacked prompts).

- **Resizing** (`WebShims.resizeGate`, `TerminalWebView`):
  - zellij gets one resize per change, not one per frame. During a live resize (window edge,
    viewer divider) the terminal keeps its size; then the client's resize handling runs once
    the size has been still for 160 ms. Zoom and full screen are coalesced the same way.
  - Why: zellij reflows text when a pane gets narrower and moves rows into scrollback when it
    gets shorter. A shell at its prompt redraws the prompt where it was, which after a reflow
    is the wrong line (powerlevel10k README, "Horrific mess when resizing terminal window").
    zellij 0.46 does this for any client; a plain `zellij attach` in a pty does the same.
  - Measured with a pty client (`ptyresize2.py`-style replays; prompt below some output):
    - p10k with right items on line 1: every shrink leaves 1 copy; a frame-by-frame drag ~14.
    - right items moved to the `╰─` line (`newline` first in RIGHT_PROMPT_ELEMENTS), no right
      items, or a plain zsh prompt: clean, drags included.
    - zsh needs ~60 ms to redraw, so stepping 1 column per frame doesn't help (16 ms: 25 copies).
  - This Mac's `~/.p10k.zsh` now has `newline` first in RIGHT_PROMPT_ELEMENTS (with the user's
    OK; the previous file is `~/.p10k.zsh.before-zellij-manager`). Checked in the app: a zoom
    cycle and a window-edge drag leave one prompt.
  - Prompt at the very top of an empty screen: a height shrink still pushes the prompt into
    zellij's scrollback, and growing pulls the copy back. zellij's grid; nothing to do here.

- **Hosts set up the same way** (`ZMCore/HostSetup.swift`, `SetupPrompt.swift`):
  - On every connect the app writes its standard zellij config to
    `~/.config/zellij-manager/config.kdl` on the host (only when it changed). It has the Dracula
    Velvet theme, rounded frames, the default plugins and keys, and `web_sharing "on"`.
  - Every client starts locked (`default_mode "locked"`): the program in the pane gets every
    key, and the app's ⌘ keys and palette do what zellij's would. ⌃⇧G unlocks zellij's keys and
    locks them again, instead of zellij's ⌃G, which reaches the program: Codex opens its
    external editor with it. The mode is each client's (each terminal in the app), and a page
    that loads again starts locked. zm-check makes sure locked mode keeps its way out.
  - A comment after the standard part says which build wrote it ("Written by Tessera 0.2.0
    (build 1, 1a2b3c4)"), so `grep "Written by" ~/.config/zellij-manager/config.kdl` on a host tells
    whether it has the current one. The stamp changes with every build, so each update rewrites
    the file once and sessions reload it, though not always their keys (BACKLOG.md).
  - The tab bar is kept short, since the sidebar already shows the session (its folder) and the
    other sessions: no session name (`hide_session_name`), no "N running" indicator
    (`session_indicator false`), and no startup tip or release notes over a new session.
  - Unnamed tabs show the pane's title, which the shell sets. Oh My Zsh's default is
    `user@host:/full/path`; the setup prompt sets `ZSH_THEME_TERM_TITLE_IDLE="%1~"` after Oh My
    Zsh, so a tab shows just the folder's name (and the command while one runs). Checked in a
    session started like the app's: the bar went from `Zellij (~/zm-viewer-test)
    platelet@MacBook-Air-3:~/zm-viewer-test` to `Zellij  zm-viewer-test`.
  - This Mac's `~/.zshrc` has that line (with the user's OK; the previous file is
    `~/.zshrc.before-zellij-manager`).
  - The web server and every session the app starts use it (`--config`). zellij's web server
    passes its config on to the sessions it starts.
  - A web server running another config, or another zellij version, is stopped and started
    again with the standard one. `zellij web --stop` stops every web server on the host.
    Sessions keep running.
  - zsh is preferred: `default_shell` is the login shell if it is zsh, else any zsh on the host.
    `SHELL` is exported to match.
  - The user's own `~/.config/zellij` is not touched. zellij started by hand reads it, unless
    `ZELLIJ_CONFIG_FILE` points at the standard config (the setup prompt does that).
  - zellij is needed to connect:
    - If a host has none, or one that is too old or lacks the web server, Add Host offers
      "Install zellij and Add". The host's page and its ⋯ / Host menu offer Install zellij.
    - The install downloads zellij's own 0.46.1 build from GitHub, checks it against the
      release's SHA-256, and puts it in `~/.local/bin`. No sudo.
    - The probe uses the newest zellij it finds, so this one wins over an older system zellij.
    - Hosts without internet (clusters): when the host can't download the release (exit 7), this
      Mac downloads it (system proxy settings apply), checks the zellij inside against the
      release's SHA-256, and sends the archive over ssh. The host checks it again when it has a
      SHA-256 tool, then installs it the same way (`ZellijRelay`, `installZellijFromInput`).
    - The Mac keeps the files in `~/Library/Caches/ZellijManager/zellij-0.46.1/` for the next
      host. If the Mac can't reach GitHub either, release files put there by hand are used.
    - Agents need internet on the host, so they aren't offered any other way.
  - Agents are optional, from Host ▸ Install Agent:
    - Each one runs its vendor's script: claude.ai/install.sh, chatgpt.com/codex/install.sh,
      antigravity.google/cli/install.sh.
    - The menu marks what a new tab's shell finds: installed, or installed but not on PATH.
    - Installs run over their own ssh connection, and downloads use the proxy the user's shell
      sets.
    - Output goes to `~/Library/Logs/ZellijManager/install.log`.
  - Host ▸ Copy Shell Setup Prompt: a prompt for an agent **on this Mac** to set up the host's
    zsh, Oh My Zsh, p10k, the plugins, Atuin, PATH, the tab title, a UTF-8 locale and
    `ZELLIJ_CONFIG_FILE`.
    - History is Atuin's (`atuin init zsh --disable-up-arrow`: Ctrl-R only, local, no sync).
      fzf stays only as fzf-tab's engine, without its own key bindings.
    - The agent may rewrite the zsh files freely (`~/.zshrc`, `~/.zshenv`, `~/.zprofile`,
      `~/.p10k.zsh`) after a timestamped backup next to each one; it keeps the host's own
      module/conda/PATH setup. sudo and passwords stay the user's.
    - The agent works on the host over ssh (`ssh -o BatchMode=yes <target> '…'`, scp/rsync),
      reads this Mac's own setup as the reference (`~/.p10k.zsh` is copied over), and changes
      nothing on this Mac.
    - One way for every host: it first checks whether the host reaches GitHub, and for an
      offline host does the downloads and clones on this Mac, with builds for the host's system.
    - For the This Mac host it checks this Mac against the standard and adds only what's
      missing.
    - Why the Mac rather than the host: offline clusters can't run an agent, the reference
      files are here, and the user's agent sign-in stays on the Mac.
    - Earlier versions put a copy of `~/.p10k.zsh` in `~/.config/zellij-manager/reference/` on
      the host. Nothing uses it now (This Mac still has one; it can be deleted).
    - Edit Shell Setup Prompt… writes the text to `Setup Prompt.md` in the app's Application
      Support folder. Once that file exists, it is used instead of the built-in text.

- **Font size** (View > Increase / Decrease / Reset Font Size, ⌘+ or ⌘=, ⌘-, ⌘0): steps of
  1 px on top of 13 px (or the host's `web_client` font_size), 7–40 px, for all terminals,
  kept in UserDefaults `TerminalFontDelta`. Through the resize gate, so several presses reach
  zellij as one resize.

- **Sessions started elsewhere** (`RefusedPanel`, `HostRuntime.shareSession`, `HiddenClient`):
  zellij lets only a plugin turn web sharing on for a running session, and config.kdl's
  `web_sharing` is read only when a session starts. Turn On Sharing therefore:
  1. attaches a hidden client when no terminal is attached. This is `zellij attach`, or
     `ssh -tt … zellij attach`, in a pseudo-terminal the app opens at the size its terminal
     will have. Its input is never written to.
  2. opens zellij's share plugin floating, sends Space to the plugin's own pane only, closes
     it, and detaches.
  3. opens the session.
  The manual way (Ctrl o, s, Space in an attached terminal) stays under "Do it by hand".
  The hidden client is `HostRuntime.withClient`; `tessera tab` uses it too (see below).

- **The `tessera` command** (`ZMCore/CLI.swift`, `CommandServer.swift`, `CLIRunner.swift`):
  agents, and people, in any terminal drive the app with the same words as the palette.
  `tessera help` lists the commands: `context`, `sessions`, `agents`, `go`, `open`, `new`, `tab`,
  `send`, `read`, `wait`, `seen`, `quit`, `delete`.
  - Transport. The app listens on `~/.config/zellij-manager/sockets/mac.sock` (folder 0700,
    socket 0600). Once a host over ssh is ready, the app readies `sockets/<via>.sock` there
    (`rm -f` first: sshd won't bind over a stale socket) and forwards it to that socket with
    `ssh -O forward -R` on the host's master connection. `<via>` is the host entry's id, first 8
    hex digits, so a home shared by several hosts (NFS) gets one socket each; only the one bound
    on the same machine answers. Quitting the app removes the sockets.
  - The script (`HostSetup.cliScript`) is POSIX sh and curl. The app writes it to
    `~/.config/zellij-manager/bin/tessera` on every connect (only when it changed), and on this
    Mac at launch. It posts its arguments as a form: `arg` for each one, plus `via` (the socket
    it used), `$ZELLIJ_SESSION_NAME`, `$ZELLIJ_PANE_ID`, `$PWD`, and stdin when an argument
    is "-". It tries `mac.sock` and then every other socket, skipping the ones that refuse.
    The HTTP status becomes the exit status: 200 → 0, 400 → 2 (usage), 504 → 124 (`wait`
    timed out), anything else → 1. Exit 3 when no socket answers.
  - PATH. `HostScripts.terminalEnvironment` puts the `bin` folder first for the web server and
    every session the app starts, so `tessera` works by name in their panes.
  - Targets (`CLI.resolve`) name a session the way the palette does:
    - "." (or nothing) is the session `tessera` ran in;
    - else its folder exactly ("~/x", "/home/me/x", "./sub", relative to `$PWD`);
    - else the folder's last part, then the best few-letter match.
    `host:` in front picks the host (`thismac:`, `server:`: the name in lower case without
    spaces). A pane adds `#id`, zellij's pane id: `server:~/x#3`, or `.#3` in this session (a
    bare `#3` is a comment in sh). Where several sessions fit equally, the one on the caller's
    host wins; otherwise it answers with the choices. Ids printed by `sessions` and `agents`
    are in this form.
  - What it changes. Only `go`, `open` and `--go` change what the window shows. The rest work in
    the background: `tab` starts a closed session without showing it. It attaches a hidden
    client when none is (zellij's `new-tab` does nothing without one), and doesn't change which
    agent ⌘T starts. Problems are answered to the caller, never shown as alerts.
  - `send` pastes (bracketed, so line breaks don't submit early) and then writes Return.
    `read` is `dump-screen`, folded for reading: one blank row where the screen had many.
  - `wait` (`AgentWait`) watches the agent polls the host already runs. It ends:
    - on needs-you, at once if that is new or after 4 s if it was already so;
    - on done or failed that happened after it began;
    - on idle after the agent was seen working.
    An old "done" fading to idle doesn't count. A pane may take 15 s to show up as an agent.
  - Every command and its answer go to `~/Library/Logs/ZellijManager/commands.log`.

## Safety
- `tessera` can do what the user can in the app, with no confirmation: agents are trusted by
  design. Only the user's own account reaches the sockets: the folders are 0700, the sockets
  0600, and sshd binds forwarded sockets with mask 0177. What was done is in `commands.log`.
- Markdown, code and image pages carry a CSP that allows only the app's own script (by nonce),
  so raw HTML in a Markdown file can't run code, load frames or send anything.
- HTML files do run their scripts. Their `zmfile:` handler serves only files inside the page's
  folder, after symlinks are resolved (`realpath`), and never hidden files (`.ssh`, `.env`).
  A page can't send itself elsewhere; links open as new viewer tabs or in the browser.

## Known limits
- Sessions, and zellij's web server, inherit the environment of whatever started them. Launch
  the app from Finder or the Dock: started from a shell (`open` from a terminal), it passes that
  shell's variables on to every session.
- WebKit stops painting a terminal while the window is fully covered; it repaints when shown.
- Fast injected typing garbles zsh's redraw in zellij's grid (input itself is correct).
- Some `zellij action`s (`new-tab`, the share plugin) need a client attached to the session.
  The app's terminal is one; where none is, the app attaches a hidden one for the moment
  (`HostRuntime.withClient`).
- `tessera` is on PATH only in sessions started after this build: the app's own, and ones the
  web server starts once it has been restarted. In older sessions it is
  `~/.config/zellij-manager/bin/tessera`. It needs curl on the host.
- A paste into a shell that runs ssh to a third machine (the pane's cwd isn't local) goes to
  temporary copies on this host, whose paths mean nothing over there.
- The size limits count as macOS shows sizes: 200 MB = 200,000,000 bytes.
