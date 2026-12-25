# Changelog

What changed in each version of Tessera, newest first. Every change that someone using the app
would notice gets a line under "Unreleased" in the same commit. How the parts work is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Versions before 1.0 were built in Swift. Their changes are in that repository's CHANGELOG.md
(`~/WorkSpace/tessera`). 1.0 keeps everything in the last version released from there.

## Unreleased

### Added
- Codex conversations the app draws itself, beside a session's terminal: New Codex
  Conversation in a session's menu, the + button of a running one, the Session menu and
  `:chat` in ⌘K. Each one is a "Codex conversation" line under its session, with its state; it
  shows in place of the terminal, and a click on the selected session's row (or Show Terminal,
  `:terminal`, Open, or a new agent tab) brings the terminal back. Approvals are asked
  in a bar under it: Approve Once or Deny. One waiting on you is in Waiting on you, the badge,
  ⌘J and a notification, as an agent in a pane is. Close Conversation (`:close`) forgets it in
  the app; Codex keeps the thread. Conversations are kept across restarts. They need Codex on
  the host. A turn running when the connection goes is lost: it shows as cut off, with Send
  Again, and the conversation comes back with the host.
- Conversations with Antigravity (`agy`), beside Codex's: New Antigravity Conversation in the
  same menus (on a host that has agy), `:chat agy` in ⌘K, and `tessera new --agent agy FOLDER`;
  ids end in `@agy-N`. `:chat` now asks which agent. Approve Once and Deny are Antigravity's
  own "once" answers, never "always". A turn it doesn't stop within 30 s is shown as stopped,
  and a prompt sent then waits in the queue, held; Send Now sends it once agy has stopped. After
  agy stops, or the app restarts, the conversation comes back if that agy can load it;
  otherwise the tab says it can't be opened again, and `tessera wait` on it fails at once.
  Not yet tried with a real agy.
- A prompt sent while Codex or Antigravity works waits in a queue above the composer, and goes
  when the turn is done. Each row has Edit and Remove; the first has Send Now, which adds it to
  what Codex is doing, or stops Antigravity and sends it. A turn that is stopped, fails or is cut
  off holds the queue until you send it or clear it. A turn with more queued isn't news; the
  last one's end is. `tessera send` queues the same way; `tessera send --now` doesn't wait.
- Start Again, for a conversation whose agent won't go on by itself: an Antigravity that never
  said it stopped, a conversation it didn't open in time, or an agent that wasn't installed
  when the tab last tried. It starts that host's agent again and reopens its conversations,
  asking first when others are open there (their running turns are cut off). When an agent
  stops, its tab shows the last lines it wrote. A failed turn offers Send Again, as a cut-off
  one does. An agent installed by hand shows in the menus once a start finds it.
- A conversation's line in the sidebar shows a chat mark and "Codex · its title", in place of
  "Codex conversation · …", so the title has room beside its state. Waiting on you and the
  tooltips keep the full words.
- The plan an agent is following is a line above the composer, "Plan · 2 of 5 · Fix it",
  which opens to its steps. It is the last turn's newest plan; it stays in its turn too.
- A turn that changed files ends with a row, "2 files changed +4 −1", which opens to the
  files, each to its diffs; a file's name opens it in the viewer. The counts are of the lines
  that changed, a file changed twice in the turn being one file. For Codex it is Codex's own
  diff of the turn. `tessera read` says it too.
- Reads, listings and searches an agent makes one after another, with its thinking between
  them, show as one row, "Read parse.ts, 2 searches", which opens to each; a single one reads
  "Read parse.ts". For Codex, commands that only look (as Codex says of them); for
  Antigravity, its read, search and fetch tools, a fetch named by its address.
- Copy under each of an agent's messages copies it as Markdown, and Copy on a block of code
  copies the code. In a Codex conversation, Branch on a turn makes a new conversation of the
  turns up to it, in a new tab; Edit on the last prompt sends it again, changed, in place of
  its turn. Both go back only in the conversation: files stay as they are, as the app says
  where you choose them. Not yet past a turn that had a prompt added as it ran. Antigravity
  offers neither.
- A block of HTML or SVG in an agent's message has Code and Preview once it has been written.
  An SVG is drawn as a picture. A page runs in a box in the message, cut off from the app and
  the network; Open in Viewer opens it in the viewer, where Fill Window shows it whole. Its
  links go nowhere there.
- Pictures in a conversation: an image attached to a prompt, one the agent looked at or made,
  and a tool's, as thumbnails in their turn, and an image of a file in the tab's folder (outside
  its hidden folders) in an agent's message, in place. They load as they come into view, from the conversation's host. A
  click opens one in the viewer. An image on the web, or of a file elsewhere, is not loaded:
  its address is shown.
- ⌘F finds text in a conversation: ⌘G and ⇧⌘G (or Return and ⇧Return) go to the next and
  previous match, Esc closes it. Jump to the End shows while the conversation is scrolled
  up; ⌥⌘↑ and ⌥⌘↓ go to the turn above or below.
- ⌘Return approves a conversation's question once, from the box with nothing typed in it,
  once its buttons are ready. Deny is still a click. The conversation's keys are in the
  shortcuts list (⌘/).
- `tessera` reaches the conversations too. `agents` lists them (ids like `gpu:~/x@codex-1`),
  `read` prints one as Markdown or `--json`, `send`, `wait`, `go` and `seen` take them,
  `approve` and `deny` answer a question by its key (from a host only with Full Access for
  tessera), `interrupt` stops a turn, and `tessera new --agent codex FOLDER` (or `agy`) starts one.
- Tessera 1.0 is an app of its own, not 0.2 in place: its bundle id is `local.tessera`, its
  folders are `~/Library/{Application Support,Caches,Logs}/Tessera`, and on every host, this
  Mac included, it keeps its files in `~/.config/tessera`. It reads nothing 0.2 left: add your
  hosts again, and macOS asks once more for the permissions. Until zellij goes it uses the
  same zellij web server as 0.2, so it won't start while 0.2 runs, and says so. About and each
  host's config say which build it is ("Tessera 1.0.0 (build 412, 1a2b3c4)").
- The settings (the sidebar, the font size, the window's place, favourites and the rest) are
  kept in a file, `settings.json`, in Tessera's folder in Application Support, not in macOS's
  defaults. The first window opens centred.
- What Tessera keeps between runs (the hosts, the settings, agent tabs, the setup prompt, the
  counts of what you do) is in a folder by data version, `data-v1` in Tessera's folder in
  Application Support. A later version that changes its form makes its own folder from this
  one and leaves this one as it is, so after `scripts/build.sh --rollback` the older build
  finds its data whole. Upgrading again takes what you used last; what that replaces is kept
  beside it, named "replaced".
- The list of hosts (`state.json`) is plain JSON.
- A session of Tessera's own kind that an older or a newer Tessera started, with a way of
  talking this build doesn't know, shows "older Tessera" or "newer Tessera" on its row. It
  can't be opened, and says why; Kill ends it. (That kind of session is still only in
  development builds.)
- `scripts/build.sh --install` puts the app in /Applications, keeping the app it replaces;
  `--rollback` puts that one back.
- `tessera keys` presses keys in a pane (`Esc`, `Up`, `"Ctrl c"`), `tessera type` types text
  without pressing Return, and `tessera write` writes bytes as they are, from stdin.
- `tessera read --full` adds the scrollback, and `--ansi` the colours and styles.
- `tessera watch` prints a pane's screen each time it changes, until the pane closes.
- `tessera wait --quiet N` waits until a pane's screen has stopped changing for N seconds, and
  `--match TEXT` until a line on it has TEXT. Both work on any pane, not only an agent's.
- Add Host says when a new host is the same machine as one already added (the same home
  folder and host name), since a program there could use both; Add Anyway adds it.
- The viewer has a preview tab, as VS Code has: a file opened from the terminal takes the
  place of the last one, shown with its name in italics, until you double-click the tab's
  name or choose Keep Open. 0.2 added a tab for every file and never closed one.
- The viewer can fill the window: its button, ⇧⌘\, or a double-click on its tab bar. Esc or
  the same again leaves it.
- Hover previews, Open on This Mac, Show in Finder, Copy “name” and Download, as in 0.2.
- Favourites: drag a session into the section at the top of the sidebar (it comes up while
  you drag, even with none in it yet), and drag favourites to order them. Dragged back into its
  host's list, a favourite leaves Favourites.
- Drag sessions within their host, and hosts by their headers, to put them in your own order.
  A line shows where a drop will land. The order is kept across restarts.
- Copy as Plain Text, in a path's menu, the viewer's ⋯ menu and a folder's rows, puts a text
  file's text on the clipboard, up to 8 MB.
- Open in Editor, in a path's menu, as the viewer's Edit and as `:edit`, opens the file in the
  host's `$EDITOR` (else `$VISUAL`, else vi) in a new tab of the session, named after the file,
  at its line for editors that take `+N` (vi, vim, nvim, nano, emacs and others). The tab
  closes when the editor quits. The menus name the editor ("Open in nvim"). `:edit` also takes
  a new file in a folder that is there.
- The Shell Setup Prompt sets up neovim with LazyVim: the starter config (a config already
  there is asked about, then moved aside), its plugins, and on ssh hosts copies that reach
  the Mac's clipboard. A `Setup Prompt.md` you made yourself keeps its own text, so it
  doesn't have this until you add it.
- ⌘ keys for the terminal's tabs and panes, with zellij still locked, so nvim and the agents
  keep every Ctrl and Alt key: ⇧⌘] and ⇧⌘[ the next and previous tab, ⌥⌘1–9 a tab by its
  place, ⌥⌘T a new tab with a shell in the session's folder, ⌘D and ⇧⌘D a new pane to the
  right and below, ⌃⌘ and an arrow the pane that way. They are in a new Terminal menu and the
  shortcuts list. With a conversation in front, the terminal comes back first.
- ⌃Space, then one key, as in tmux, in a session started from now on: c a new tab, n and p the
  next and previous tab, 1–9 a tab by its place, % and " a pane to the right and below, an
  arrow (or h j k l) and o the pane to focus, z zoom, { and } move the pane, ! into a tab of its
  own, , rename the tab, [ scroll, r resize. zellij is locked again after each, and after
  leaving rename, scroll or resize; any other key leaves without doing anything, and none
  closes a pane. ⌃Space twice sends ⌃Space to the program (LazyVim's selection), which used to
  get it at once. macOS's own ⌃Space (Select the previous input source) has to be off or moved
  in Keyboard Shortcuts › Input Sources. ⌃⇧G still turns all of zellij's keys on and off; its
  rename, scroll and resize now end in locked too.
- Day and Night: View ▸ Appearance (or `:appearance`, `:theme` in ⌘K) follows macOS, or keeps
  to Day or Night. Night is the Dracula Velvet the app had; Day is Alucard Velvet, Dracula's
  light theme, with the same roles. The window, the palette and sheets, the viewer, the
  conversations, the terminal and each session's zellij turn together. A session started
  before this version turns too, once the app has connected to its host again. On a host
  whose zellij is older than 0.46.1, zellij's own bars stay Night; Install zellij updates it,
  for sessions started after.
- The app keeps a count of the actions you use, and how: by a key, a menu, the palette, a
  click or a notification. It counts what was done, never names, folders or what you type, in
  `usage.json` in its support folder. It stays on this Mac, and nothing shows it yet.
- The viewer goes to the next or previous file in the shown file's folder, as Quick Look does:
  ⌥⌘→ and ⌥⌘←, Next and Previous File in Folder in the View menu, or `:next-file` and
  `:previous-file` in ⌘K. Folders are skipped, hidden files are not, in the order the viewer
  lists the folder; it beeps at either end, once for a key held down. It goes in the preview
  tab and never changes a kept tab: from a kept tab the next file opens in the preview tab,
  and a file a kept tab shows is shown there. A click on the file's name in the viewer's bar
  lists the folder's files to pick one.
- Formulas in Markdown, in the viewer and in Codex and Antigravity conversations: TeX between
  `$$…$$` or `$…$` is drawn as math. Conversations also read `\(…\)` and `\[…\]`; the viewer
  reads GitHub's ```` ```math ```` blocks and `` $`…`$ `` instead, since in a file `\[1\]` and
  `\(` are Markdown's escapes. Prices, shell variables and patterns (`$5 and $10`,
  `$HOME/$USER`, `/^a$/`) stay text, `H$_2$O` and `km$^2$` don't, and in the viewer a `$$`
  never closed is text. A formula that can't be drawn (too long, one that defines a command
  or holds a `%` comment), or one past what a page or message may draw, shows as written, with
  why on hover. The viewer draws Markdown apart from the rest of the app: a file that would take
  too long or too much memory shows as its text.

### Changed
- Keys for going between sessions and agents, by how often they are used: ⌘↓ and ⌘↑ the next
  and previous session in the sidebar (from a terminal or the sidebar; in a conversation's box
  and the viewer they still move the cursor), ⌘] and ⌘[ the next and previous agent or
  conversation under the session (new; also in the Session menu and `:next-agent`), ⌥⌘[ and
  ⌥⌘] back and forward through the sessions you looked at, and ⌃1–⌃9 the terminal's tab by
  its place. ⌥⌘↓, ⌥⌘↑ and ⌥⌘1–9 do nothing now.
- The keyboard shortcuts (⌘/) are listed by group: sessions, agents and conversations, a
  conversation, the terminal's tabs and panes, ⌃Space, files and the viewer, the window, and
  the palette. Typing a group's name lists all of it.
- ⇧⌘P (⌘K, then :) has what the menus have: the Terminal menu's moves (`:next-tab`,
  `:previous-tab`, `:tab 3`, `:shell`, `:split right`, `:focus left`), a command for each
  conversation (`:codex-chat`, `:agy-chat`) as well as `:chat`, and the Host menu's
  (`:install`, `:full-access`, `:setup-prompt`, `:remove-host`).
- A new agent tab opened from a menu or ⌘T is the one the session's terminal shows, also when
  the session wasn't shown yet.
- The viewer's Edit opens your editor in a new tab of the session, not neovim in a floating
  pane.
- A file opened from a folder in the viewer opens beside the folder, which stays.
- PDFs in the viewer are shown by Chromium's PDF viewer, with its own toolbar.
- HEIC and TIFF pictures don't show in the viewer yet.
- Tessera is built with Electron and TypeScript instead of Swift. It is not yet at parity with
  0.2 and is not for daily use.
- Tessera's ssh never forwards your ssh agent or X11 to a host, whatever ~/.ssh/config says.
- Tessera makes one ssh connection to a host and nothing else: when the host allows fewer ssh
  sessions on it, ssh no longer logs in again by itself.
- `tessera` on a host reaches only that host's sessions, unless you give the host full access
  in Tessera. This Mac's reaches every host. `tessera context` says which.
- commands.log names who ran a command by the socket it came in on, and notes it when the
  command claimed to come from somewhere else.

### Fixed
- The palette, the sheets and the questions keep the keyboard when the window comes to the front
  just as they open. What was typed could go to the window behind them.
- An input method's candidates come up at the cursor as a word starts. They sometimes came
  up where the last word had been typed, far off after the cursor had gone to another row,
  pane or tab, until the word was typed again.
- zellij's setup screen ("Welcome to Zellij") no longer floats over a new session, taking the
  keyboard, on a host where it was never approved.
- Closing the last zellij tab clears the old terminal. Resume Session can then reopen the
  saved session even if its old page never reloaded.
- Downloading a folder from a host no longer sometimes says “Couldn't write the data”
  when it worked: the rest of the archive after its end is read too.
- A host with a lower ssh session limit is no longer sometimes taken to allow fewer still: a
  session given up for a download or a large read is counted as free only once it has ended.
- A file or folder opened in the viewer is no longer sometimes loaded twice.
- A failed upload's message is the host's own, no longer sometimes run into another
  program's ("tar: No room here.").
- Text typed just as the palette or a sheet comes up reaches its field; some was lost.
- File names in the terminal are found when Chinese punctuation touches them
  (`见：docs/a.md。`), and when they have spaces and end in a known extension (PDF, ZIP and
  others) or are in quotes. Line numbers still work.
- An OSC 8 link to a file (Codex prints these) is that file: hovering previews it, and a click
  or the right-click menu opens it in Tessera, also when its label isn't a path.
- The underline, the hover preview, a click, the right-click menu and Open File take the same
  file, also for a name inside a sentence. 0.2 could underline one name and open another.
- Tessera lists the sessions the zellij web server shows, and its logins work, also when the
  server was started with other socket or data folders than an ssh command gets (a login
  shell that sets `XDG_RUNTIME_DIR`, `ZELLIJ_SOCKET_DIR`, a server started by hand). zellij
  commands run with the server's own; one that went away comes back with them.
- A terminal whose session ended while its host reconnected closes, instead of starting the
  session again.
- Esc reaches the program in the terminal: in vim or less it did nothing.
- Text from an input method can't be lost to the order its keys come in. 0.2 needed a fix for
  each case found (Squirrel's "（" on Shift+9).
- The hover preview of a file with Windows line endings (`\r\n`) shows its lines. 0.2 showed it
  as one long line.
- A `javascript:` link in a Markdown file shows as text, not as a link.
- A page in the viewer can load files only from its own file's host, and only while its tab is
  on screen; code, folders and pictures load nothing else at all. In 0.2 an HTML page could
  ask for files of another host.
- A paste or a new tab can't happen twice when a connection drops while it is being sent.
- A host whose zellij web server stopped while its sessions kept running reconnects. 0.2 never
  noticed.
- After This Mac reconnects, its open sessions load again with the new sign-in.
- When the Mac wakes, a host that had failed tries again at once, and This Mac is checked too.
- A host that allows fewer ssh sessions than Tessera uses: the request that found none free
  fails alone, and the next ones wait. 0.2 reconnected and reloaded every page.
- Connecting no longer fails when another program takes the tunnel's port at the same moment.
- A host that doesn't allow ssh port forwarding says so, and what to change there.
- A session list on This Mac that timed out no longer shows it with no sessions.
- Tessera keeps looking for agents on a host after a few slow or empty answers. 0.2 stopped for
  good until the host reconnected.
- On a host with busybox (Alpine), an HTML file in the viewer loads its pictures and styles.
  0.2 couldn't load any there.
- On a host with busybox, files pasted into an agent arrive. 0.2 failed to make their folder.
- A list of hosts (state.json) that Tessera can't read is kept aside, and Tessera says so. 0.2
  started with no hosts and wrote over it.
- Pasting a file that was moved or deleted meanwhile says so. 0.2 sent a link to nothing.
