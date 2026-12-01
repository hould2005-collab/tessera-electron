# Tessera 1.0 — Electron + TypeScript

## M3, the Electron app at parity, plus the features asked for since

### Context
- **Done:** M0, M1 and M2 on tessera-electron's `main` (M2 merged as 797064c), plus the fixes ported from Swift (fbe885b, c6cc2e3).
  - The store already runs the whole app minus its windows.
  - `src/main` and `src/renderer` are still stubs.
- **M3 puts the windows on the store,** at parity with 0.2, and driven end to end by Playwright:
  - the window, the sidebar, the palette and the sheets;
  - the terminals and the viewer;
  - menus and keys;
  - attention, transfers and host setup.
- **M3 also adds the features asked for** on 2026-11-30 and 2026-12-01.
- **Decided with you:**
  - **nvim's `p` doesn't read the Mac clipboard over ssh.** nvim's copies reach the Mac (OSC 52), and ⌘V pastes from the Mac. No program on a host can read the Mac clipboard.
  - **Favourites get a section of their own** at the top of the sidebar, across hosts.
  - **LazyVim comes through the Shell Setup Prompt,** not through an installer in the app (your suggestion).
    - The prompt already installs neovim and sets `EDITOR=nvim`.
    - The agent running the prompt deals with what a script handles badly: an existing nvim config, hosts without internet, Alpine's musl, old glibc, no git.
  - **One merge into `main`,** at the end.
- **Where the details are:** each step ports the 0.2 files it names, under `~/WorkSpace/tessera/Sources/ZellijManager`.

### First (approving this plan approves these)
- **The branch:** `feat/m3`, from tessera-electron's `main`, in this checkout. Push nothing.
- **Downloads:** `pdfjs-dist`, for PDF page counts. It was approved with the 1.0 plan but isn't installed yet. Nothing else new; if a step needs more, I ask first.
- **The dev app:** `npm run dev`, dev profile (port 8182, its own socket folder and folders). It runs on This Mac next to the Swift app. Connecting it to a real ssh host waits for your OK.

### Step 0: check what M3 rests on
Each check runs in a bare window of the real main, and its result goes in TESTING.md. A failed check changes the plan before the step that needs it.
- **The title bar:**
  - the traffic lights at the height of the sidebar strip (`titleBarStyle: 'hidden'`, `trafficLightPosition`);
  - whether a double-click on a `-webkit-app-region: drag` strip follows AppleActionOnDoubleClick. If it doesn't, main handles the double-click.
- **Keys** (real key presses through computer-use, since Playwright's don't reach the menu or `before-input-event`):
  - ⌘ shortcuts reach the menu while a terminal `WebContentsView` has focus;
  - ⌃⇥, ⌘= and ⌘ held alone reach `before-input-event`.
- **Focus** goes back to the terminal after the overlay view closes.
- **Notifications in Electron 45:**
  - replacing one by its id;
  - withdrawing one;
  - clicks after a relaunch;
  - the `failed` event on an unsigned build;
  - `dock.setBadge`.
- **PDFs:** Chromium's PDF viewer opens a `zmfile:` URL in the viewer's partition (`plugins: true`).
- **⌘W:** it only hides the window, so the terminal views stay live and come back when the window is shown again.

### Layout
**`src/core`**: the decisions, each with Vitest cases (rule 4).
- **`layout.ts`:** every view's bounds, from the window's size and the settings.
  - The bounds cover:
    - the 32 pt strip;
    - the sidebar (200…420 wide, or hidden);
    - the detail;
    - the viewer: the terminal at least 320 wide, the viewer at least 300;
    - the viewer filling the window;
    - the overlays and the transfer corner.
  - Terminal views are hidden, never shrunk below a real size: zellij joins a zero-size page as 1×2.
- **`menus.ts`:** the menu bar as data, worked out from a Snapshot.
  - Each item has an id, a title ("New Claude Code Tab", "Hide Sidebar"), an accelerator, and whether it is enabled or checked.
  - Main only turns this into an Electron `Menu`. Tests check each item against snapshots, and Playwright clicks items by id.
  - Context menus work the same way: the session's, the host's, the path's, the viewer's ⋯, and the folder rows'.
- **`palette.ts`:** 0.2's Palette.swift.
  - The Go to, Command (`:`) and Keys (`?`) modes, and the command list.
  - Scoring, on `navigation.ts`'s `fuzzyTerms`.
  - ⇥ completion and the ghost text.
  - The footer, the problem texts, and the list of shortcuts.
- **`sheets.ts`:**
  - **Add Host's check of a new entry,** on `ssh.ts`'s `explainSSHFailure` and `zellijProblem`.
    - Two entries whose `via` would collide are refused.
    - A new entry whose home and hostname match an existing one gets a warning.
  - **New Session's folder completion,** on `folder-completion.ts`.
  - **Open File's list:** the paths on screen, at most 14.
- **`viewer-tabs.ts`:** the viewer's tabs, done VS Code's way.
  - Every open goes to the preview tab, which shows its title in italics, replacing what that tab showed. The exception is a file that already has a kept tab: that tab is selected instead.
  - A tab is kept when its title is double-clicked, when Keep Open is chosen, or when you browse in it.
  - Closing a tab selects the next one. The viewer hides when no tabs are left.
- **`sidebar-order.ts`:** favourites, and the order you set.
  - The order is: favourites first (in their own order); then each host's sessions, in the order you dragged them; then the sessions you never placed, in 0.2's order.
  - It also covers moves, adding and removing favourites, and dropping entries when a session is deleted or forgotten or its host is removed.
  - ⌘1–9, ⌥⌘↑↓, the palette's list and `tessera`'s rows all follow this order.
- **`editor-tab.ts`:** the line typed into a new tab's shell to edit a file.
  - The editor is the host's `$EDITOR`, else `$VISUAL`, else `vi`.
  - `+N` is added only for editors that take it (vi, vim, nvim, nano, emacs, micro…).
  - The path goes through `shq`.
  - `&& exit` follows, so the tab goes away when the editor quits normally.
  - It also gives the tab's name and the menu's title ("Open in nvim").
- **Copy as Plain Text:** files up to 8 MB (0.2's viewer `textLimit`), checked with `isText`, and the messages for a file that is too big or isn't text.
- **`api.ts`:**
  - **The Snapshot gains:** the viewer (tabs, current, shown, filling, width), favourites and order, the ⌘ hints, and each host's editor.
  - **New intents:**
    - reconnect, open file, open in editor, copy text;
    - favourite, move session, move favourite;
    - the viewer's actions;
    - confirming full access.
  - **New queries with answers:** folder completion, Open File's list, Add Host's check, and the paths on screen.

**`src/app`**: Node, with Vitest cases on the fakes.
- **`store.ts`:** the new intents and queries.
  - **Editor tabs** use 0.2's Edit rule to pick the session:
    1. the file's own session, if it is running;
    2. else the selected one on that host;
    3. else that host's first running one;
    4. else the message "Start a session on X first".

    That session is then shown, with `willShow`.
  - **Copy as Plain Text.**
  - **Favourites and the order,** kept in the settings.
- **`viewer.ts`:** 0.2's FileViewer, without its views.
  - The tabs.
  - Loading, through `Host.fileInfo`, `readFile` and `fetchFile`.
  - The content kinds, on `viewer-page.ts`: Markdown, code, HTML, image, PDF, folder, binary, failed.
  - A check for changes every 2 s.
  - The limits: text 8 MB, PDF 80 MB.
  - Links inside a document.
- **`mac-files.ts`:** 0.2's MacFiles.
  - Open on This Mac, Show in Finder, Download, and Copy “name”.
  - A file on an ssh host is cached first, up to 200 MB.
- **`hover-preview.ts`:** 0.2's `HostRuntime.preview`.
  - It gives text lines, folder entries, and image and PDF bytes, within `path-preview.ts`'s limits.
  - The thumbnails come through a `Platform` piece.
- **`platform.ts` gains:**
  - writing a file item to the clipboard;
  - thumbnails;
  - revealing a file in Finder;
  - `dock.downloadFinished`.
- **Host:**
  - `Host.newEditorTab`, built like agent tabs: `newTabScript`, then `newestShellPane` and `typeScript`, inside `withClient`.
  - A small probe of its own for the interactive shell's `EDITOR` and `VISUAL`. It is separate so that 0.2's `tools` script stays byte for byte.

**`src/main`**: Electron, kept thin.
- **`index.ts`:**
  - **The profile:** `TESSERA_PROFILE` picks dev, or test with a root and a port. The standard profile waits for M4.
  - `userData` per profile, and the single-instance lock.
  - `Store.start`, with the Electron `Platform`.
  - **Quit:** `before-quit` runs `store.shutdown()`, capped at 4 s.
  - **⌘W** hides the window; the Dock shows it again.
- **`platform.ts`:** the `Platform`.
  - Cookies in each host's partition.
  - Notifications and the badge.
  - The clipboard: plain text directly, the file item through a JXA helper.
  - `shell.openPath`, `showItemInFolder` and `beep`.
  - `net.fetch`, free ports, and focus.
  - The settings store, a file in the dev and test profiles.
  - Power `resume`, and a network check every 5 s, which call `woke` and `networkChanged`.
  - **In the test profile,** the clipboard, notifications, badge, beep and opening files are recorded, not real. Tests never touch your clipboard or Notification Center.
- **`window.ts`:**
  - The window: at least 760×440, 1280×800 at first, hidden title bar.
  - Its frame is kept in the settings.
  - On every resize, the views are placed with `layout.ts`, and the overlays are kept on top.
- **`terminals.ts`:** 0.2's TerminalPool.
  - **One view per open session,** in its host's partition.
  - **Loading:** only at a real size, and only while the host is ready. A view is shown once it has loaded.
  - **Navigation through `onBeforeRequest`:**
    - the app's own loads are allowed;
    - a path to another session opens that session;
    - a page reloading itself goes through `mayReload`.
  - **Crashes and retiring:** `render-process-gone` reloads the page; retiring closes the view.
  - **What the page sends:**
    - messages: `copy`, `open`, `openPath`, `pathMenu`, `switched`, `refused`, `log` and `cell`;
    - requests with replies: `zmpath` and `zmpreview`.

    Each one is tied to the view that sent it (`event.sender`) and that view's host, never to what the message says. This is part of the isolation.
  - **Live look changes.**
  - **The resize hold,** during live resizes and divider drags.
  - **Drops from Finder:** the preload gets each path with `webUtils.getPathForFile`.
- **`keys.ts`:** `before-input-event` on every view.
  - ⌃⇥ and ⌘=.
  - ⌘ held alone shows the hints after 450 ms.
  - Esc leaves the viewer filling the window.
- **`menu.ts`:** builds the menu bar and the context menus from `menus.ts`.
  - **⌘V** checks the clipboard first. Files or a picture start a paste transfer; anything else goes to `webContents.paste()`.
  - Also ⌥⌘V and ⌥⇧⌘V.
- **`viewer.ts`:** the viewer's view, in its own partition with no preload.
  - `zmfile:` is served with `protocol.handle`.
  - It is bound to the document's host, which the isolation needs.
- **`ipc.ts`, with `src/preload/app.ts`:** snapshots go out; intents and queries come in, typed by `api.ts`.

**`src/renderer`**: React. It reads snapshots and sends intents.
- **The shell:**
  - the strip, with room for the traffic lights;
  - the sidebar, the divider and the detail;
  - Velvet's colours as CSS variables (0.2's Theme).
- **The sidebar:**
  - Waiting on you, then Favourites;
  - host sections, with their state and ⋯ menu;
  - session blocks: state, ⌘N hints, the lock, "ended", and + agent;
  - agent lines, and the time since;
  - dragging to reorder sessions, favourites and hosts, with plain HTML drag and drop (no library).
- **The detail:** one of these, with the terminal itself as a view underneath.
  - the placeholder;
  - ending;
  - host status: zellij missing, failed, connecting;
  - the Refused panel: Turn On Sharing, Open in Terminal, Copy, Try Again;
  - the start/resume panel.
- **The overlays:** the same bundle, loaded in the full-window view and the corner view.
  - the palette;
  - the Add Host, New Session and Open File sheets;
  - alerts and confirmations: install, remove host, full access, a large paste, too big to copy;
  - the transfer panel.
- **The viewer's chrome:**
  - the tab bar, with the preview tab in italics;
  - Edit, which now opens the editor;
  - Reload, Fill Window, the ⋯ menu, and Hide.

  The content itself is the viewer's view.
- **A fake backend,** with 0.2's demo fixtures (`Demo.swift`). The renderer then runs in plain Chromium, for fast tests and screenshots.

### The new features, as you'll see them
- **Favourites:**
  - Add a session with "Add to Favourites" in its menu, or by dragging it onto the section.
  - The section sits under Waiting on you. Each session in it shows its host's name, and it appears only there, not in its host's list.
  - Drag sessions within the section to order them.
- **Your own order:**
  - Drag sessions within their host, and hosts by their headers.
  - New sessions go after the ones you've placed.
  - **Where it's kept:** in the settings (`FavoriteSessions` and `SessionOrder`, as `host-uuid\tname` lines, like `RecentSessions`), not in `state.json`. 0.2 keeps settings it doesn't know, so rolling back and forward again (M4) loses neither. This changes what ARCHITECTURE says.
- **Copy as Plain Text:** for files, in the path menu, the viewer's ⋯ menu and the folder rows.
- **Open in Editor:**
  - It is in the path menu, as the viewer's Edit, and as a palette command.
  - It opens the file in a new tab of the session, named after the file, in the file's folder, running the host's `$EDITOR`.
  - The tab closes when the editor quits.
  - 0.2's floating pane (`editScript`) goes away.
- **The viewer:**
  - **The preview tab** described above.
  - **Fill Window:** a button, ⇧⌘\, or a double-click on the tab bar. Esc or the same again leaves it.
    - It covers the sidebar and the terminal.
    - The terminal views are hidden meanwhile, not shrunk.
- **LazyVim, through the Shell Setup Prompt** (`assets/setup-prompt.md`). Item 6, neovim, becomes neovim with LazyVim:
  - **neovim,** new enough for LazyVim: from the package manager, or the release build under `~/.local`, as now.
  - **LazyVim's starter** in `~/.config/nvim`.
    - If an nvim config is already there, the agent asks you first.
    - It then moves that config aside, with nvim's data, state and cache folders, under the prompt's backup names.
  - **The plugins** are installed once (`nvim --headless "+Lazy! sync" +qa`). A host without internet gets them as the prompt already says for everything else: downloaded on the Mac and copied over.
  - **On ssh hosts, a short block in `lua/config/options.lua`:**
    - copies go out as OSC 52;
    - `p` pastes what nvim copied last, because zellij doesn't answer OSC 52 reads and asking would hang;
    - ⌘V pastes the Mac's clipboard.
  - **`export EDITOR=nvim` stays,** so Open in Editor runs it.
  - **The prompt's checks at the end** add one: `nvim --headless +qa` gives no errors.
  - **Two side effects:**
    - The oracle compares the prompt with 0.2's, so the change gets a `fixedIn10` entry.
    - A `Setup Prompt.md` you made yourself keeps its own text; CHANGELOG says so.

### Tests
- **`npm run check`:** the new core and app cases, the menus against snapshots, and the viewer model and editor tabs against fakes.
- **The renderer in plain Chromium,** through Playwright with the fake backend:
  - the sidebar, drag order and favourites;
  - the palette's modes, the sheets and the alerts;
  - the viewer's chrome and the transfer panel;
  - screenshots of the main screens, compared.
- **`npm run e2e`:** the real `out/main/index.js`, in the test profile, against a throwaway zellij on This Mac.
  - **Launch:**
    - This Mac becomes ready and its sessions are listed;
    - New Session works through its sheet (menu item by id);
    - the terminal loads and takes typing.
  - **Getting around:** the palette goes to a session; ⌘1–9 and the neighbours work through their handlers.
  - **The viewer:**
    - Markdown, code, an image, a PDF, a folder;
    - the preview tab is replaced, and a double-click keeps it;
    - Fill Window hides the terminal views (checked by their bounds and visibility).
  - **Open in Editor:** a new zellij tab running a test `EDITOR` script that records its arguments.
  - **Copy as Plain Text and Copy Path:** checked on the recorded clipboard.
  - **Favourites and drag order** survive a restart.
  - **Refused sessions:** Turn On Sharing works; Open in Terminal records its `.command` file.
  - **Paste:** files pasted into a pane's folder, shown in the transfer panel.
  - **Quit** revokes the token and leaves nothing behind.
  - **One Docker host (Debian):**
    - a session's view loads over the tunnel with its partition's cookie;
    - the host's Full Access toggle works.
  - **Pictures of the window** for the main states (each view's `capturePage`, drawn at its bounds).
- **`test:host` and `check:hosts` stay green.** They also cover `Host.newEditorTab` and the editor probe, on Debian and Alpine.
- **Through computer-use on the dev app** (in the background, dev profile, throwaway sessions only):
  - real ⌘ shortcuts from a terminal, ⌃⇥, and ⌘ held alone;
  - focus after the palette;
  - the traffic lights and the double-click;
  - notifications and the badge;
  - a drag from Finder.
- **Left for you,** each listed in TESTING's "Not yet checked by hand":
  - input methods (Squirrel, the case that needed `shiftedInput` in 0.2);
  - how scrolling and resizing feel;
  - the LazyVim prompt, run on one of your hosts.

### Order of work
Each step is a commit on `feat/m3`, with its docs in the same commit.
0. Step 0's checks.
1. **Core:** layout, menus, palette, sheets, viewer tabs, sidebar order, editor tab, copy text, and the `api.ts` additions.
2. **Main and the renderer's shell:**
   - profile, window, IPC and quit;
   - the Electron `Platform`, with the test profile's recorded pieces;
   - Velvet;
   - the fake backend.
3. **Terminals and keys:**
   - the pool, navigation, messages, look and resize hold;
   - paste and drop;
   - Turn On Sharing and Open in Terminal.
4. **The sidebar, the detail states and the menu bar,** wired to the store.
5. **Overlays:** the palette, the sheets, the alerts and the transfer panel.
6. **The viewer:**
   - its app model, its view, `zmfile:` and its chrome;
   - hover previews;
   - MacFiles.
7. **Attention on screen:** notifications, the badge, ⌘J, power and network.
8. **The Host menu:**
   - installs and the setup prompt;
   - Full Access, which asks before it turns on;
   - Reconnect and Remove Host;
   - Add Host's check.
9. **The new features:**
   - favourites and order;
   - the preview tab and Fill Window;
   - Copy as Plain Text;
   - Open in Editor, with the viewer's Edit;
   - LazyVim in the setup prompt.
10. **Wrapping up:**
    - fill out the e2e suite;
    - the computer-use checks;
    - the docs: ARCHITECTURE (M3's parts, favourites in the settings, LazyVim through the prompt), TESTING, CHANGELOG and BACKLOG.

Then I ask you before merging `feat/m3` into `main`.

### Not in M3
- **M4:** the standard profile, reading 0.2's state and settings, packaging, install and rollback.
- **M5:** GUI agent tabs.
- **The comma bug,** set aside.

### Verification
- `npm run check`, `npm run e2e`, `npm run test:host` and `npm run check:hosts` are green.
- **Untouched by the tests:** port 8082, your sessions, your clipboard and your Notification Center. Nothing of ours is left after each suite.
- **The dev app,** used through computer-use on This Mac, behaves as above for keys and the window.

---

## Later milestones (from the 1.0 plan)

The 1.0 design (views and partitions, shims, keys, overlays, profiles, the macOS pieces Electron lacks) is in tessera-electron's `docs/ARCHITECTURE.md`.

**M4 — Switch**
- **Settings and state:**
  - The standard profile reads 0.2's `state.json`, its UserDefaults (through `systemPreferences`) and its window frame.
  - It writes `state.json` in a form 0.2 still reads, so a rollback works.
- **Scripts:** packaging, install and rollback that keep the previous app (as `build.sh` does), a release script, and the "Written by" stamp.
- **By hand with you:**
  - input methods, real keys, a Finder drag, notifications;
  - the permissions macOS asks for again for a newly signed app.
- **Then** the Swift repo is frozen.

**M5 — Codex and agy GUI**
- **Codex:** `codex app-server` through its daemon (`app-server proxy`) over ssh. Types are generated for a pinned Codex version.
- **agy:** `agy acp`. How it survives an ssh drop is decided first.
- **`tessera` verbs for GUI tabs:**
  - `read`: Markdown, or `--json`;
  - `send`, `wait`, `approve`/`deny`, `interrupt`;
  - `new --agent codex|agy FOLDER`.

  Ids take the same form as panes (`server:~/x@codex-2`). Isolation applies as it does to panes.
- **Reference:** Iris's adapters.
