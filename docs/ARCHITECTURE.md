# Architecture

How Tessera 1.0 is built. 0.2's behaviour, which 1.0 matches, is in
[0.2/ARCHITECTURE.md](0.2/ARCHITECTURE.md).

## Where the port stands

| Milestone | What | State |
|---|---|---|
| M0 | Scaffold, `npm run check`, two spikes (zellij isolation; zellij's page in Electron) | done: results in [TESTING.md](TESTING.md) |
| M1 | `src/core`: ZMCore and the app layer's decisions, with every zm-check case | ZMCore done, the shims included. The app layer's decisions come over with the code that uses them, in M2 and M3 |
| M2 | `src/host` and `src/app`: connections, polling, transfers, the store, and `tessera`'s isolation and pane verbs | done |
| M3 | The Electron app at parity, and the features asked for since | on `feat/m3`: step 0's checks are in TESTING.md; the window's decisions are in `src/core` (step 1); main's shell, the app's pages and the demo (step 2); the terminal views, keys, paste and drop (step 3); the sidebar, the detail's panels and the menus (step 4); the palette, the sheets, the questions and the transfer panel (step 5); the viewer, hover previews and the Mac's side of files (step 6); attention on screen (step 7); the Host menu (step 8); favourites and order, Copy as Plain Text, Open in Editor and LazyVim (step 9); the e2e filled out, with pictures of the real window (step 10). Left: the checks by hand, and the merge into `main` ([HANDOFF.md](HANDOFF.md)) |
| M4 | Switch: the standard profile, install and rollback, checks by hand | on `feat/m4` ([M4-PLAN.md](M4-PLAN.md)): settings in UserDefaults (step 1; in a file since the isolation work); the standard profile in a packaged build (step 2); the build, install and rollback, and the packaged e2e (step 3); the owner's notes for the switch, [SWITCH.md](SWITCH.md) (step 4) |
| M5 | Codex and agy GUI | on `feat/m5` ([M5-PLAN.md](M5-PLAN.md)): the checks it rests on, with the real Codex and a stand-in model (step 0); the conversation and Codex's events, in `src/core` (step 1); the Codex connection: JSON-RPC, the client, starting `codex app-server` on a host (step 2); one link a host, reconnecting (step 3); the tabs in the store, and attention (step 4); the conversation's view, page and preload (step 5); the tabs in the sidebar, menus and palette (step 6); the `tessera` verbs for conversations (step 7); agy over ACP: its events, client and stand-in, one link for both agents (step 8); the docs (step 9). Left: the checks by hand ([TESTING.md](TESTING.md)), and the merges into `main` |
| M6 | The conversations beside the agents' own apps | on `feat/m6` ([M6-PLAN.md](M6-PLAN.md)), from `feat/m5`: all seven steps built, 1 (the queue), 2 (Start Again), 3 (the plan in view), 4 (a turn's changes), 5 (the sidebar line), 6 (⌘Return on the approval bar) and 7 (reads and searches together); `check`, `e2e`, `test:host`, `e2e:packaged` and `check:hosts` (Docker through OrbStack) pass here |
| M7 | The terminal's tabs, panes and keys become Tessera's | on `feat/m7` ([M7-PLAN.md](M7-PLAN.md)), from `feat/m6`: ⌘ keys for zellij's tabs and panes (step 1); ⌃Space and one key, as in tmux (step 2); the holder interface, with zellij behind it (step 3); a prototype of two holders, tmux's control mode and `hold`, and `hold` chosen (step 4); `Host` split into the connection and a `ZellijHolder` (step 5, commit 1); `hold` built at `hold/` (commit 2); `hold` shipped in the app, written on hosts on connect, and its sessions listed, started and ended, behind `TESSERA_HOLDER=hold` in the dev and test profiles (commit 3: nothing shows them yet); the app's end of `hold link`, one a host, and writing to a hold pane (commit 4a); a hold session shown in the app's own terminal page, xterm.js 6.0 (commit 4b); a headless terminal in the app for every hold pane, with hold's standby attach and protocol 2 (commit 5); Day and Night, asked for beside them. Step 6, tabs and splits for hold sessions: the layout in `src/core` (commit 1); hold's protocol 3, with a pane's place, `F` and unknown frames refused (commit 2); the holder keeps each session's layout on a channel of its own, and a page is fed the focused pane (commit 3); the page shows a tab bar and the shown tab's panes, a click focuses a pane, a dragged line resizes, and the ⌘ moves work on hold sessions (commit 4); ⌃Space and its modes in the page, rename, scroll and resize (commit 5); links and paths on the page (commit 6a); the other tabs' panes kept attached, so a tab is shown at once; hover previews and the link hint (commit 6b); search in scroll mode (commit 6c). Step 7: the agents in hold sessions, from what each pane's program says of itself (OSC 7501, its title, notices and the bell), with the same rows and notices as zellij's. The isolation work (December 2026, [ISOLATION.md](ISOLATION.md)): part B, `tessera` from a hold pane, `OSC 7501 ; ?` answered with the ending it came with, a program's copy (OSC 52) from a hold pane, and hold in the e2e and Docker checks; part A, Tessera's own identity, settings in a file, `data-v<D>` and its import, hold's window [P − 1, P], and the guard with its samples. Beside it, a conversation's Code/Preview for HTML and SVG and its pictures as thumbnails. Left: part C (zellij goes, step 9) |

Parts below marked *(planned)* aren't built yet.

## Why Electron

Agents must be able to check their own changes without a person or the screen. That means:
- one strict language (TypeScript);
- Playwright on a real Chromium: DOM text, screenshots, key presses;
- Docker for hosts;
- zellij in a namespace of its own.

## Folders and their boundaries

AGENTS.md has the table. The rule behind it:
- **`src/core` is pure.** Everything that decides something lives there and has Vitest cases.
- **`src/host` and `src/app` are Node only,** so a test can run the whole app minus its windows.
- **`src/main` and `src/renderer` are thin.**
- **The boundaries are enforced twice.** Each folder's tsconfig leaves out the types the folder
  mustn't use. `eslint.config.js` bans imports across folders.

## The port against 0.2

`src/core` must answer as 0.2's ZMCore does, so the port is checked against 0.2 itself.
`test/oracle` compiles 0.2's ZMCore with a small Swift driver. It records 0.2's answers to
generated inputs, and the port must give the same ones (TESTING.md). Matching 0.2 means copying
how Swift and Foundation behave where JavaScript differs:
- text is split into Characters (`Intl.Segmenter`), and strings compare by canonical
  equivalence;
- `NSRegularExpression`'s `$` matches only at the end;
- JSON is read as `JSONSerialization`'s casts read it, and written in `JSONEncoder`'s pretty
  format;
- tables pad by UTF-16 unit, as `NSString` does;
- bytes decode to text with one U+FFFD for each bad UTF-8 piece.

Where 1.0 fixes a 0.2 bug on purpose, the oracle leaves those cases out (`fixedIn10`) and
CHANGELOG.md says so.

Some checks ask Swift while they run, where swiftc and the Swift repository are
(`test/support/swift-oracle.ts`, built once and kept in the temp folder): 0.2's own
`Persistence.swift` reads every `state.json` 1.0 writes, and Foundation's `ByteCountFormatter`
writes the sizes `byteCount` writes.

**Host texts.** `config.kdl` and the fixed sh scripts are files in `assets/host`, copied from
0.2 unchanged but for `config.kdl`'s keys (M7 step 2: ⌃Space and one key, as in tmux) and its
themes (Day and Night: `theme_dark` and `theme_light` in place of `theme`, and Alucard Velvet).
`src/core` imports them with `?raw`. The scripts with values in them are template literals in
`src/core/host-scripts.ts` and `host-setup.ts`, with every value quoted by `shq`. With 0.2's
host folder in place of the standard profile's own, all of them come out byte for byte as
0.2's do, but for those keys and themes (`oracle.test.ts` puts 0.2's back and compares).

## Profiles

*The rules for identity, data and hold's sessions are in [ISOLATION.md](ISOLATION.md), agreed
on 2026-12-07. This section says how they are built. Part A of that work is done (the
identity, settings in a file, data versions, hold's window, the guard); zellij still runs until
part C.*

A profile fixes everything that touches the outside world: the bundle id, the folders (the
support folder with the data folder in it, Chromium's own data, Logs, Caches, the host root on
the Mac and on hosts), the zellij socket folder, the web port, the `tessera` socket and the
single-instance lock. Each profile's identity is its own and is never changed, and no two
share a folder, a socket, a lock or a bundle id, so a dev app and a release run at once.

| Profile | Used by | Bundle id | This Mac's folders | Host root | zellij, until it goes |
|---|---|---|---|---|---|
| `standard` | releases | `local.tessera` | `~/Library/{Application Support,Caches,Logs}/Tessera` | `~/.config/tessera` | zellij's own socket folder, port 8082 |
| `dev` | `npm run dev` | `local.tessera.dev` | `…/Tessera-dev` | `~/.config/tessera-dev-<n>` | its own socket folder (`zm-dev<n>`) and home, port 8182; `<n>` is the dev data version |
| test | tests | `local.tessera.test` | under the test's root | `~/.config/tessera-test` | a socket folder under the root, a free port |

Nothing is 0.2's. 1.0 reads no file, setting or socket that 0.2 left: the owner adds the hosts
again (ISOLATION.md, "The owner's clean-up of 0.2"), and macOS asks once for the permissions
of the new bundle id. One thing is still shared until zellij goes: the standard profile runs
zellij in zellij's own socket folder with its web server on port 8082, as 0.2 does, so it
refuses to start while 0.2 runs (`standardConflict`).

Every command the app runs on this Mac gets `localEnvironment` (`src/core/environment.ts`):
- the install places are added to PATH;
- zellij's, Electron's, Vite's and npm's variables are left out;
- the profile's socket folder is set.

So a dev app started from inside a zellij pane can't act on that session; nor one started in
a release's pane, since `TESSERA_*` is left out too.

They are defined in `src/core/profile.ts`. What the host scripts need from a profile is its
`HostSide`: the host folder, the web port, the "Written by" stamp, and whether zellij has a
home of its own.

**The holder switch** (M7 step 5). `TESSERA_HOLDER=hold` starts new sessions in Tessera's own
holder. It is read where the profile is decided (`chooseProfile`, into `Launch.holder`), for
the dev and test profiles only: the standard profile is zellij's whatever the environment
says, and another value is a problem said at launch. From there it is passed down, never read
again: main gives the store the folder of hold's binaries (`holdBinaries`:
`process.resourcesPath/hold` packaged, `out/hold` beside the built main otherwise) as
`StoreOptions.hold`, the store gives it to each `Host` as `HostDeps.hold`, and a `Host` with it
makes a `HoldHolder`. Without it nothing of hold runs.

zellij shares some things between socket folders (Spike A):
- **Ended sessions.** zellij keeps them in its cache folder, which every socket folder sees: a
  folder lists the others' by their id. So the dev profile's zellij has a home of its own, and
  with it a cache.
- **Login tokens.** These are shared too, and zellij picks their names. So each profile revokes
  only the tokens it made, by name.

**The dev profile's zellij has a home of its own** (`Profile.zellijHome`). On every host, This
Mac included, the app writes `bin/zellij` in the dev host folder as it finds zellij
(`writeZellijHome`), and runs zellij only through it (`ZellijHolder.zellijPath`). It runs the
host's zellij with HOME set to the host folder's `zellij/`, and XDG_CACHE_HOME and
XDG_DATA_HOME unset: on Linux those come before HOME. So dev's sessions, the ones that ended,
and its tokens are never mixed with the user's, in either direction.
- Its panes start in `bin/shell`, the dev config's `default_shell`, which sets HOME back to the
  real one and runs `$SHELL` (zsh, as `preferredShell` set it). config.kdl's `env { HOME }`
  can't do this: zellij applies `env` to the process that starts its server too, and the
  server then keeps its sessions in the real HOME's cache.
- A command pane (`zellij run`) is started by zellij's server, so it has zellij's home. The app
  opens none: its panes are shells, and agents are typed into them.
- The path goes in config.kdl, so a home folder with `"` or `\` in it fails the dev profile's
  connect with that.
- The config also turns off zellij's setup screen: zellij offers it until it is approved in
  zellij's own data folder, which is new here.

**Data versions** (`dataVersion` and `Profile.dataFolder` in `profile.ts`,
`src/core/data-folders.ts`, `src/host/data-start.ts`, `src/app/data-stamp.ts`). What a later
run reads back is in `<support>/data-v<D>/`: `state.json`, `settings.json`, `agent-tabs.json`,
`usage.json` and `Setup Prompt.md`. D is `dataVersion` (1) for releases and tests, and
`devDataVersion` for dev. Chromium's data, the logs and the caches are beside it, not in it:
they are derived, and never imported.
- **Raising D.** D goes up in the commit after which a build can't read what the last release
  wrote. That commit adds `dataSteps[D − 1]`, a pure function from the older folder's files (as
  text) to the new one's, and a sample of the new folder in `test/fixtures/`. A change that
  still reads the old data keeps D.
- **Import.** As the app starts, before the store or the settings read anything
  (`startData`), a build with no `data-v<D>` makes it from the newest older folder: each step
  in turn (`importData`), written to `data-v<D>.part` and renamed into place, with
  `imported.json` saying which version it came from and that folder's count then. The older
  folder is never written. A step that is missing or throws imports nothing: the build starts
  with no data, the older folder stays, and the log says so.
- **The stamp.** `stamp.json` in a data folder is a count that goes up with the first save of
  every run (`DataStamp.saving`, which the store, the settings, the agent tabs and the usage
  counts call before they write).
- **Rollback, and upgrading again.** The build before finds its folder as it left it. When the
  newer build starts again and the older folder's count isn't the one its import took, the
  older build was used since: it imports again, and the folder that replaces is renamed aside
  ("data-v2 2026-12-08T10-00-00Z replaced") and never read. A folder a rolled-back build made
  but never saved in doesn't count as used. Rolled back two versions, the source is the folder
  used last, not the stale one between (`dataStanding`).
- **Clean-up.** After the import, folders older than the newest older one are removed (but
  not the one the build's own was made from, while that is how it knows of a rollback). A newer
  version's folder is never touched: it is a rolled-back build's future. An import that was due
  and failed is owed: the build's folder gets an `imported.json` made from that version at a
  count no folder has (`importOwed`), so each run tries it again, even after the app has saved
  there, and nothing is removed until it is made; what was saved meanwhile is then kept aside
  as "replaced", unread. If the data version is raised first, the next build imports from the
  version the import was owed from, and what was saved under the owed folder is not read; it
  goes with the other older folders a version later (BACKLOG). Each step says so in the log (lines from before the store are put in its log
  once it starts). If the import's last rename fails, the folder moved aside for it comes back.
- **Settings** are written whole a moment after a change and on quit; a write that fails is
  logged and tried again at the next change or flush, the quit's included, never thrown, so it
  can't keep the app from quitting.
- **Dev** imports only the hosts of the newest older version, without their login tokens
  (`seededState`), and removes every older version's data.

**One decision for what is found** (`verdict` in `src/core/spaces.ts`): a data folder, a
hold server, a cache, or the dev profile's folder of another version on a host, in a profile
at its data version and window of hold's protocols, is used, imported, kept, removed, shown as
older or newer, or (dev only) ended. `data-start.ts` and the dev scripts carry it out; hold's
list reads a server's standing the same way (`serverStanding`). No cache carries a form
number today: the downloaded zellij is in a folder named with its version, and the files cache
is checked against the host's file each time.

**The guard** (`test/core/versions.test.ts`, in `npm run check`). A digest of the data's form
(the state's schema as JSON Schema, the settings' table, the agent tabs' and the usage file's
own versions, and what each writer writes for one of everything) and a digest of hold's frame
table (the comment tables in `hold/main.go` and `hold/link.go`) are written down for the
current D and P in `test/fixtures/versions.json`. A change to either fails the check with what
to do: raise the number and add its sample, or, when the old data is still read (a frame only
added), write the new digest. It also holds that there is a sample `data-v<k>` for every data
version up to D, each imported to D and read whole, and a recorded session `hold-p<k>` for
exactly the protocols in the window.

**Dev data versions** (`devDataVersion` in `profile.ts`, `src/core/spaces.ts`,
`src/host/data-start.ts`). The dev profile pays for no compatibility: its data folder on this
Mac (`Tessera-dev/data-v<n>`), its host root (`~/.config/tessera-dev-<n>`) and its zellij
socket folders (`zm-dev<n>`) carry the number, so its runtime carries it too. It is raised by
hand when a build can't use what an older one left (AGENTS.md, rule 11), so a dev build never
meets data or a server it doesn't understand. The versions before 3 had 0.2's names and a
support folder each, and are still found by them: `ZellijManager-dev-<n>`,
`~/.config/zellij-manager-dev-<n>`; version 0 is the dev profile from before versions
(`ZellijManager-dev`, `zellij-manager-dev`, `zm-dev`).
- As it starts, a dev app at version n with no state.json of its own takes the hosts of the
  newest older version's, without their login tokens (that version's zellij made them).
- Then it removes the older versions' data on this Mac (a version before 3: all its folders).
  As each host connects, This Mac included, it ends what they left there: hold's servers
  (SIGTERM, from their own `hold list`), zellij's sessions and web server (with that version's
  `bin/zellij`, or the host's zellij for version 0). Then it removes their host root and socket
  folder.
- A newer version is never touched, nor an older one whose app is running (its `mac.sock`
  answered when this one started).
- On a host it runs once per app run (`Host.olderDevEnded`), after zellij is found and before
  the web server starts, and shows as "Ending what older dev versions left". Where it fails it
  is tried again at the next connect.
- Version 0's zellij had the user's home, so what it left in zellij's cache (its ended
  sessions) and data folder (its login token) stays there.

**On a host.** The dev and test profiles set the host's `ZELLIJ_SOCKET_DIR` to a folder of
their own, `/tmp/zm-dev<n>-<uid>` or `/tmp/zm-test-<uid>`, in front of every script
(`hostZellijEnvironment`). `ensureWebServer` stops a web server that isn't the app's with
`web --stop`, which stops every web server in the socket folder, the user's 0.2 one included.
So a dev or test profile that finds a web server on its port in another socket folder fails
with that, and neither uses nor stops it (`webProblem`).

**The socket folder is short.** `web --stop` silently does nothing once
`<folder>/contract_version_1/web_server_bus` is longer than 98 bytes (TESTING.md), so a profile's
folder is at most 64 bytes, on this Mac and on hosts. After a stop, the app checks that the port
is free before starting a server.

**Every socket path has a budget** (`src/core/socket-paths.ts`, checked for each profile):
103 bytes for a unix socket on macOS, 86 for the ssh master's (OpenSSH binds 17 bytes past it
first), 98 for `web_server_bus`. Test roots are under `/tmp/zmT.*` for this reason.
- The ssh master's socket is `<temp>/ssh/<via>`, in the profile's temp folder, so no two
  profiles (nor 0.2) share a master.
- A host's `tessera` reaches this Mac through a socket of its own,
  `sockets/hosts/<via>.sock`, so the app knows the caller by the socket. The Mac's own
  `tessera` looks only in `sockets/`.

## zellij's page inside Electron *(Spike B checked it; built in M3)*

- **Views and partitions.** Each open session is a `WebContentsView` with `backgroundThrottling: false`, in an in-memory partition for its host.
  - Hosts can't share a partition: every host's web server is on 127.0.0.1 at its own port, and cookies ignore ports.
  - The login cookie is set with `cookies.set`: HttpOnly, SameSite=Strict, Path=/.
- **Shims.** The terminal preload (`src/preload/terminal.ts`) runs each shim in the page's own world with `contextBridge.executeInMainWorld`, before zellij's `app.js`. zellij's CSP (`default-src 'self'`) would block a `<script>` tag.
  - In 0.2's order, one file each in `src/shims`: `diagnostics` (errors, sockets and the cell size to the web log), `resizeGate` (one resize per change of size), `keyInput` (the page's half of the key input, below; where 0.2 had `shiftedInput`), `previewMode`, `sessionName` (names that aren't plain URL text), `bridge` (the look, font size steps, session switches and refusals), `terminalExtras` (⌘C, the clipboard, links and paths, hover previews).
  - The page's types are in `src/shims/page.d.ts`; shims may import types from it and nothing else.
  - The preload reads `TerminalValues` (font steps, hover preview mode) from main with `sendSync` on every load, so a page that loads again starts with the current ones. The channels are `terminalChannels` in `src/core/terminal-page.ts`.
  - Live changes (a font step, a new preview mode) reach open pages from main with `executeJavaScript`, calling what the shims leave on `window` (`__zmSetFontDelta`, `modeScript`).
  - A shim is a self-contained function; values come in as arguments.
  - `window.webkit.messageHandlers.*` is exposed with `exposeInMainWorld`, so the shims keep 0.2's calls.
- **Keys and text.** The terminal takes its keys in an element of its own (`src/preload/key-input.ts`), not in xterm.js's textarea, so neither xterm.js nor zellij's client handles a key.
  - Text comes only from the element's `EditContext`: what is typed, and what an input method commits. Other keys come only from `keydown`, through `keyBytes` (`src/core/keys.ts`). A key an input method has (keyCode 229, or one pressed while composing) is left to it.
  - 0.2 read both from one textarea and worked out what was typed from the order of events. That lost text an input method committed while a key was down (Squirrel's "（" on Shift+9), and needed `shiftedInput`.
  - Keys go as the kitty keyboard protocol's first level writes them (Esc is `CSI 27 u`, Ctrl+C `CSI 99;5 u`), plain where that is the same (Enter, Tab, Backspace), and as xterm writes cursor and function keys. zellij's web server reads them and writes each program the form it asked for (TESTING.md). zellij 0.46.1 drops a lone ESC from the web client, which is why Esc did nothing in vim in 0.2.
  - ⌥ is Meta, as in 0.2: ESC and the character the key types without ⌥. ⌥← and ⌥→ are Meta b and f, ⌘← ⌘→ ⌘⌫ are Ctrl+A, Ctrl+E and Ctrl+U, as in a Mac terminal. Other ⌘ keys are the app's.
  - The element sends to the page's world (`src/shims/key-input.ts`) as a `zm-input` event whose detail is a JSON string: typed input goes to `term.input`, a paste to `term.paste` (bracketed when the program asked).
  - xterm.js asking for focus gives it to the element, and xterm.js hears the element's focus come and go as its textarea's, so its cursor follows. zellij 0.46.1 doesn't turn on focus reports in its web client, so programs get none.
  - The element sits on the cursor, in the terminal's font and colours: an input method's candidates come up there, and what it is composing shows there.
  - Chromium is told where the element is (the EditContext's control and selection bounds) whenever the page moves it, and as it takes the keys, not only while a word is being composed: an input method asks for the place as it starts a composition, before the page hears of it, and Chromium answers with the last place it was told. Told only while composing, the candidates came up where the last word had been. The app's own terminal page moves the same element (below), so it has the same fix.
- **Files in the terminal** (`src/shims/terminal-extras.ts`). Each row gives one list of file targets, and the underline, the hover preview, a click, the right-click menu and Open File (`__zmScreenPaths`) all take theirs from it, so they agree on which file is under the mouse. 0.2 had a list for each and they disagreed.
  - A target is an OSC 8 link to a `file:` URI, whose label isn't read as words, or a name in the row's text, in this order: a quoted name, spaces and all; each word, whole, then its parts between Chinese punctuation (`：`, `（`, `。` and the like), so `见：docs/a.md。` finds `docs/a.md`; a name with spaces that ends in a known extension, up to eight words back, where a word starting `/`, `~/` or `./` starts it.
  - The page sends the targets as tokens; a link's carries `fileLink`, and main takes its path from the URI, with no line (`pathTokenFromFileURL`). Where targets overlap, the first that is a file wins.
  - A link to anything else still opens in the browser.
- **The terminal's font.** The look (`src/core/terminal-look.ts`) names the installed JetBrainsMono Nerd Font Mono, which Chromium finds, icons included. 0.2's `zmfont` handler, which sent the font files to the page, isn't needed.
- **Hidden views stay live.** A hidden view keeps its sockets and keeps receiving output, and one created hidden already has its full size.
- **Typing into a session from the app (M2)** names the pane: `zellij action write-chars` without `--pane-id` is dropped when no client is attached.
- **Sessions start with the app's config.** A session started without `web_sharing "on"` refuses the web client, which then loads again every few seconds.
- **Navigation.** Main-frame loads pass through the partition's `webRequest.onBeforeRequest`. Its callback can wait, so a reload of an ended session can be refused after asking the host, as 0.2 does. zellij's own reloads, after its web server restarts, come through here too.
  - A page's own reload is allowed only when the host is ready and a list taken then shows its session running (`mayReload`). M3 also loads a view only while its host is ready.
  - When a complete host list shows a zellij session that was running listed as ended, the
    store drops its old view (`zellijEnded` in `store-rules.ts`), since its page can stay
    painted without reloading. Resume opens a fresh page that attaches to the saved session.
    Further lists showing the same ended session leave the new page alone while it attaches.
    A name missing from the list doesn't count: zellij's list script ends with 0, so a list it
    failed to make reads as none, and a session renamed in zellij goes on under its new name.
    A list that comes back after a later one is dropped (`NewestAnswer`).
- **Overlays.** Views draw above the window's page, so the palette, sheets and alerts go in a full-window overlay view. The transfer panel goes in a corner one.
- **The viewer** is a view of its own with its own partition and no preload, because HTML files run their own scripts there.
  - Its pages (`src/core/viewer-page.ts`) carry their script inline under a fresh nonce. The script and CSS are `assets/viewer/page.js` and `page.css`.
  - Formulas in Markdown (`src/core/markdown-math.ts`, a markdown-it plugin the conversations use too): TeX drawn by Temml 0.14 as MathML, which Chromium lays out itself, in macOS's STIX Two Math. Nothing is loaded.
    - `$$…$$` (with no space just inside, so `PID is $$ and parent $$` is text) and `$…$`. The conversations also read `\(…\)` and `\[…\]`, which models write; the viewer reads GitHub's set instead, ` ```math ` fences and `` $`…`$ `` too, because in a file `\[1\]` and `\(` are Markdown's escapes, which Pandoc and HTML-to-Markdown tools write. Read before markdown-it's escape, which makes `\(` a `(`.
    - `$…$` as Pandoc reads it (no space just inside either `$`, no digit just after the closing one), and more. No letter, digit or backslash just before the opening `$`, unless the formula starts with `_`, `^` or `\` (`H$_2$O`, `km$^2$`, `3$\sigma$`). No letter or digit just after the closing one, unless it starts with `_` or `^`; no `{`; no `(` after one that starts with `(`. No `'`, `)`, `]` or `}` just inside the opening `$`, and no `"` just inside either with a space on its other side. No price (`$5.$`); no closing HTML tag between. The first `$` after the opening one decides. So `$5 and $10`, `US$5`, `$HOME/$USER`, `echo $a,$b`, `$(CC)$(LD)`, `/^a$/`, `the "$" sign`, `'$' and '$'` and `<kbd>$</kbd> and <kbd>$</kbd>` stay text, and so do `the $n$th` and `2$x$`; `设$x$为`, `$x$/$y$`, `|$x$|`, `$f$($x$)` and `$"a"$` are formulas. The cases are in `markdown-math.test.ts`.
    - A line that starts with `$$` (or, in a conversation, `\[`) opens a formula of its own (also after a line of text), which ends with the first line that ends with its closer, `.`, `,` or another stop after it allowed (drawn with the formula, as after an inline `$$…$$`). In a conversation, one with no closer runs to the end, as a fence does, and shows as code, so a message still arriving never has a part end inside one. In the viewer, one with no closer before a blank line (TeX allows none in a formula) is text, so `$$ is the pid` never takes the file with it.
    - Code spans and code blocks stay code; a formula holding a backtick isn't one.
    - One Temml can't draw shows as written, as code, with Temml's reason on hover.
    - Temml trusts nothing (no `\href`, `\includegraphics` or `\html…`); sizes are held to 10em and 100pt, and `\ref` and `\eqref`, which are links, are refused.
    - No command is defined (`\def`, `\let`, `\newcommand` and the rest: `\def\a{xx…}\a\a…` would be megabytes). Temml's definers are replaced, through its `macros` option, with macros that refuse: a macro expands before Temml's parser sees a command, so whatever spelling Temml reads as `\def` (one behind a comment ran the heap out), what runs is the refusal. `\tag` and `\nonumber`, which Temml writes with `\gdef`, are replaced with ones that set what they set without it. A test reads Temml's source for every place that sets a macro, and fails on one the list doesn't know.
    - The TeX is also read here with Temml's own token pattern, for what the macros can't see: `\verb` (one token to Temml's lexer, which once hid a `\def`), a comment (`%`, of no use in Markdown, which hid one from this reading; `\%` is a percent sign), Temml's own commands with `@`, and anything that can't be read to its end. Each is refused.
    - What one formula costs is bounded: at most 4,000 characters of TeX, and 100,000 tokens read by Temml, its own macros' included (`\set{\set{…}}` reads its argument again at each level). mhchem's `\ce` and `\pu` take at most 500 characters each, measured on what Temml hands mhchem, since their time grows faster than their text. The parsed tree weighs at most 10,000 before anything is built, counting what Temml builds more than once (`\llap`'s body twice, `\cancelto`'s three times, a part the tree holds in two places twice), since nesting those grows as a power. MathML over 300 kB is refused. One then takes at most some tens of milliseconds. Temml's 1,000 expansions only stop a macro that expands for ever.
    - What one text's formulas cost is bounded too (`MathBudget`), by what is the same each time, so a page draws the same each time it loads and a message drawn in parts as it would whole: 600,000 units of work (a token read, a node of the tree, 4 for a character of `\ce`, 1 for 20 characters of MathML) and 4 million characters of MathML. Measured on this Mac, an ordinary formula is about 120 units at 0.45 µs each and the slowest for their work about 1.3 µs, so a note of 1,600 paragraphs of ordinary formulas (4,800, 250 kB) draws whole and the worst page in under a second. Past it, no formula after is drawn (each would be read first): the rest show as written, "Not drawn: too many formulas here" on hover. A formula drawn before costs the same again. The viewer has one for each page; a conversation's message one, which its settled parts spend in order and the rest takes what they left (`AgentDrawing`), so a part drawn once is what the whole would draw. Measured: 500 formulas of 714 kB each, which ran the heap out, take 4 ms; 48 `\pu` of 3.6 kB, which took 7 s, 13 ms; a 1 kB formula behind a comment, which ran the heap out, 1 ms. An 8 MB page is mostly markdown-it's own time and memory (0.6 s with no formulas, 0.9 s with 250,000).
    - A text full of openers with no closer is read once: what is next from a place is remembered for each text, and where each run of backticks starts, by its length, is found once.
    - Each formula is drawn once and kept, the last 5 million characters' worth: more than a text may draw, so a message drawn again with each word draws none of its formulas again.
    - The viewer keeps Temml's style attributes, which its policy allows; the conversation's are classes or dropped, those Temml sets as attributes too (`\pmb`, `\sideset`), and a test draws each of Temml's commands to see none is left. Equation numbers that Temml leaves to CSS (`align`, `equation`) aren't drawn; `\tag` is.
    - The CSS is `assets/math.css`, on both pages: after Temml's own, for Chromium, which draws no `<menclose>` (`\overline`, `\cancel`, `\fbox`). A formula of its own is centred, and scrolls sideways when wider than the page; an inline one may break after a relation or an operator.
    - Markdown is drawn in `viewer-page.ts`, not in `viewer.ts`, which the window's pages import for paths: so they don't load markdown-it and Temml.
    - A Markdown file is drawn in a worker thread of main's (`src/host/markdown-drawer.ts`, `markdown-worker.ts`, built by electron-vite's `?nodeWorker`), with 768 MB and 5 s (`markdownWorker`): a file past them ends the worker, not the app, and shows as its text, saying it couldn't be drawn. The next file gets a new worker. Every bound above held, three reviews still each found a way to take the heap; the worker is so the next one can't take main. An 8 MB file draws there in under a second.
  - A PDF opens in Chromium's PDF viewer (`plugins: true`); 0.2 used PDFKit.
  - How a page is kept to its own tab's files is under "The window", `viewer-doc.ts` and `viewer.ts`.
  - They name the installed JetBrainsMono Nerd Font Mono. 0.2 had to send the font files to the page, because WebKit hides installed fonts from pages; Chromium doesn't.
- **Tests.**
  - Playwright sees each view as a page.
  - Its key presses reach the page but not `before-input-event` or the menu, so tests click menu items by id and call the key handlers directly.
  - A picture of the window is each view's `capturePage`, drawn at the view's bounds.

## Hosts *(M2: the decisions are in `src/core`; processes, channels, the master, the connect flow, sessions, agents, files, transfers and installs in `src/host`)*

- **The holder of sessions** (M7 step 3, `src/core/holder.ts`): what the app asks of whatever
  keeps a host's sessions running, read off what it asked of zellij. `SessionHolder` lists
  sessions and their state, starts, kills and deletes one, gives the agents in their panes
  and the tabs the terminals show, focuses a tab or pane, runs the terminal's moves, opens a
  tab running a line, writes to a pane (a paste, keys, text, bytes), reads its screen or
  watches it, and says how a session's terminal is shown (`view`: for zellij, its web
  client's page at a port on this Mac), and answers what the app asks about a session's
  terminals (how many are attached, sharing, Day and Night). Sessions go by Tessera's name,
  panes and tabs by the holder's numbers. Not in it: the connection, files and transfers,
  installs, and what zellij's page needs of the app (the web server, tokens and cookies,
  refusals), which stay zellij's. `Host` answers the same verbs for its holders
  together, and builds a few of its own on them (an agent's or an editor's tab on `newTab`, the
  paths on screen on `paneSpots`). The store, `tessera` and main ask a host for sessions
  through these; a lint rule keeps reads of `zellijPath`, `runZellij` and `localPort` out of
  `src/app` and `src/main` (it doesn't stop a zellij script handed to `run`).
- **`Host`, split into the connection and its holders** (M7 step 5; no change in behaviour
  unless hold is switched on):
  - **`Host`** (`src/host/host.ts`) keeps the connection (the master, the channels, the budget
    of sessions, the probe, `run` and `runDirect`), `tessera`'s socket, files and transfers,
    installs, the agents' programs, and the tools and editor it finds. It is the facade the
    store and main call, and routes each session's verb to the holder the session belongs to.
  - **`ZellijHolder`** (`src/host/zellij-holder.ts`) is zellij as a `SessionHolder`: its path
    and version, the web server and `runZellij`, the login token and the pages' cookie, the
    port, its list of sessions, the agents and the tabs shown, the moves' and themes' chains,
    both polls, and its part of the connect flow (the web server, the tunnel, signing in, the
    first list). `Host` runs the probe before that part and says when the host is ready after
    it, which starts the polls.
  - **`HolderHost`** (`src/host/holder-host.ts`) is all a holder sees of the host: `run` and
    `runDirect`, `stream` (a watch's process, with its ssh session), the side, whether it is
    This Mac, the home folder, the state, `reconnect`, the clock (`now`, `sleep`), the log, and
    three events (listed, agents changed, agents polled). What only zellij needs is
    `ZellijHost`, beside its holder: the profile, the ssh target and the scripts' prelude (for
    the attach command), the cookie jar and fetch, the token's name, `openTunnel`,
    `startClient` (the hidden client, with its ssh session) and reloading the pages.
  - **`HoldHolder`** (`src/host/hold-holder.ts`) is hold as a `SessionHolder`, made only where
    the switch is on ("Profiles"). Nothing of the connect flow is its: once the host is ready
    (zellij's sessions listed and shown) it checks the host's hold (below), then lists its
    sessions, which appear then; after that it polls the list as zellij's holder does. One
    line in web.log says how the check ended.
    - **What it knows of the host's hold is one of three** (`state`): `unknown` (not checked
      on this connection yet, or the host didn't answer the check), `ready`, or `unusable`
      (no hold to be had on this connection). Unknown is not unusable: a refused ssh
      session, a timeout or a lost connection says nothing about hold, so the list stays as
      it was (its sessions may well be running), and the check is made again at each poll.
      `unusable` stops the poll until the next connection.
    - **Unknown can't last for good.** A check or a list that times out ran on the host and
      hung (a `bin/hold` whose `version` hangs, a stuck server). After three of those in a
      row (`holdGaveUp`; any answer starts the count again, a refused or lost ssh session
      neither counts nor clears it) hold is unusable until the next connect, said once in
      web.log. New sessions then start in zellij, and hold's last list is kept, so a name it
      held can't be started again; a kill that works takes the row out of that list. A host
      that can have no hold at all (no build, a write turned down) has its list cleared.
    - `hold list` gives `live` (`parseHoldList`: a session whose panes have all ended lists
      as ended). A server that didn't answer the list keeps the session its socket had in
      the list before (`holdListAfter`), so a server slow for one poll neither loses its row
      nor frees its name. A list that failed leaves everything as it was.
    - `startSession` runs `hold new` in the folder with the shell zellij's sessions run
      (`preferredShell`), at 80×24 until a terminal attaches. While the state is unknown it
      refuses ("hold isn't answering on … yet"): a session of that name may be running there
      unlisted, so zellij isn't used instead. `hold new` ending with 0 means it started; a
      list after it that failed, or lacks it, is logged and left to the next poll.
    - `killSession` runs `hold kill`, and `deleteSession` is the same, since hold keeps
      nothing to resume.
    - **The link** (`src/host/hold-link.ts`; what goes over it is `LinkMux` in
      `src/core/hold-link.ts`, the frames `src/core/hold-frames.ts`). While hold is ready on
      a connection that is, one `hold link` runs for the host (`HolderHost.duplex`): a
      process on This Mac, and over ssh one session of the connection, taken from the budget
      as `holder`. It is started when the check ends ready and stopped with the connection.
      When it ends by itself, never starts, or speaks another protocol, the reason is logged
      once and it is started again after 1 s, doubling to 30 s, while the connection stands;
      the host stays ready meanwhile, and the list and the poll don't use it.
      - **A channel for each thing the app does with a session**, not one a session: each is
        a connection of its own to the session's server, so a pane can be let go and
        attached again with nothing said about the rest, and a replay is told from live
        output by the channel it came on. Numbers are never used again (the link may say
        one is free twice). The app says hello on each as a driver, and `LinkMux` answers
        each server's ping on its channel, so the page needn't be awake for the app to stay
        a session's client.
      - A frame longer than the link relays (64 MB), or a link that says another protocol
        first, ends the link with the reason. So does a link that hasn't said its version
        15 s after its start (`linkSilentMs`: a host that took the session and hung); it is
        then started again like any other that ended. A frame that comes before the version
        is passed over, not taken for the end of the read.
      - **What waits for the link's pipe** (`LinkOut`). One pipe carries every session, and
        `Host.duplex` says when it is full. Then pongs go first (a server drops a client
        silent for 20 s), a channel's other frames go ahead of other channels' waiting input
        but never ahead of their own channel's, and input goes in pieces of at most 64 KB a
        write as the pipe drains.
      - The link's ssh session goes back to the budget when its process has closed, which
        `stopGroup` makes soon: until then the host still counts it, and a link started on
        the same connection would be refused for it. The next link starts a second or a
        round trip later. On a connection that has gone the session went with it, so it goes
        back to the budget as the link is stopped.
      - A link that hasn't said its version 15 s after it started is ended and started
        again; one whose start failed isn't waited for.
    - **A terminal's session** (`Host.holdSession(session, event)` → `SessionHandle`, a
      `PageSession` in `src/host/hold-sessions.ts`; each pane's decisions are `PaneFeed` in
      `src/core/pane-feed.ts`). The terminal says it is ready with its size in cells. It is
      told the session's layout and the app's focus (step 6, commit 3: "A hold session's
      tabs and panes"), and fed the focused pane, on a feed of its own, once the session's
      channel has said the layout (`pageStep`): until then the page is told why it waits, and
      a pane already fed is left at its size, since one fed before the layout is known could
      be the wrong pane at the wrong size. With no session's channel to be had (tried three
      times), it is fed the session's first running pane at the page's size, as in step 5.
      The pages are looked at again after each list, when the link comes up, and a second
      after a session's channel ends, so one waiting makes the channel it needs. The feed opens a
      channel, gives hold the colours, attaches the pane, and tells the terminal, in order: `replay` (start
      from nothing), `size`, `output`, `live` (the replay ended; whether this terminal is the
      pane's driver, and whether hold makes the program draw again), then `driver`, `ended`
      with the status, `gone`, `refused`, and `waiting` with why there is no link (not
      connected, hold not checked yet, the link's own reason). When the link is back the
      feed attaches again and a new replay follows. A channel its server closed is opened
      again, three times without a replay ending before the feed gives up (`gone`); an ended
      pane's too, until its end has been seen.
      When the focus moves, the old feed lets its channel go and the page is fed the other
      pane from its replay. A fed pane that goes (`paneGoneStep`) hands on to the pane the
      layout then focuses, once the session's channel has heard it go, the link come back
      included; the session has gone when its channel says so, or when the feed gave up
      (`gone` with `gaveUp`), as in step 5. Main's view (`PanesSide`) sends the page the
      shown pane's events, and Return after a pane's end closes the view only when it was
      the session's only pane.
      - **A terminal that falls behind.** The terminal says how many bytes it has drawn
        (`drawn`). Once more than 4 MB of live output is sent and not drawn (`behindLimit`;
        a replay doesn't count, being one history hold has bounded), the feed lets its
        channel go, so main forwards nothing more and hold keeps nothing for it. A new
        channel holds its place without attaching or taking the pane: hold gives the pane to
        the app's headless terminal meanwhile (commit 5), which answers the program, and the
        first key typed takes it back, so ^C still reaches a program that prints without
        end. When the terminal has drawn what it was sent, the pane is
        attached on that channel and replayed: the terminal comes to now for the cost of
        one history, whatever was printed meanwhile.
      - What is typed during a replay is kept (up to 256 KB) and sent when it ends; what was
        typed into a channel that closed is not typed into the next. Once the 256 KB are
        full, everything typed after goes too until the replay ends: keys after a hole would
        read as something else.
      - The terminal's own answers to the program (`input(bytes, answer)`) go only while it
        shows what is live: during a replay, and while it is behind, they are about output
        from before.
      - **One write or paste is at most 768 KB** (`maxWrite`), whole or not at all: hold takes
        1 MB of input waiting and drops what comes past it piece by piece, which could lose
        a bracketed paste's end mark. A longer one is refused with `refused` ("Too long to
        paste at once."), which the page shows. hold's own refusal of input to a program
        that isn't reading says that only part was written.
      - Input goes only once the replay has ended. A terminal that isn't the pane's driver
        (another took it) takes the pane back with its next input, and the pane then takes
        its size: the plan's "on a key".
      - Only the driver resizes. A size that changed during the replay is sent at its end.
      - `seen(gen)` (`k`) is sent for an ended pane, once: only for the end of the replay
        now shown (each `replay` has a number, which the page says back), and only when the
        terminal has drawn the output up to the end, since hold forgets the pane at that
        word. The session ends with its last pane, the feed says `gone`, and the list is
        asked again at once.
      - **An end while behind.** A pane that ends while its terminal is cut off (above) is
        attached at once, so the replay holds the program's last output and the end comes
        after it. hold says an end only to the clients there then: one that came between the
        old channel's close and the new one's hello is in the new channel's session word,
        and is attached at once too. One that goes meanwhile is `gone`, and nothing is
        attached afterwards.
    - **The app's own writes** (`writeBytes`, `typeText`, `keys`, `send`, and `newTab`'s
      line) go through the page that shows the pane when there is one (`PaneFeed.write`),
      which stays its driver: during a replay, and before the session has said which pane
      the page shows, they wait their turn with what is typed there. A page that is behind
      doesn't carry them: it would take the pane from the headless terminal that answers
      meanwhile. Otherwise they go through the app's headless terminal for the pane
      (commit 5), which takes the pane and keeps it to answer the program. With neither
      (no terminal yet, or both behind) they go on a channel made for the write, which
      takes the pane, writes, and is let go; hold then gives the pane back to the headless
      terminal, or with none answers the program's queries itself.
      - **Done when hold has read it.** The write goes between two marks (`toHold.sync`: a
        frame for a pane no session has), which hold refuses in turn and to this channel
        only. By the second it has taken or refused the write (`e`: no pane, full, ended:
        hold says so of input to a pane that has ended, rather than drop it). A refusal names
        no frame, so through a terminal the write's own are those between its two answers;
        the ones before are what was typed there, and the terminal says them. A layout query
        wouldn't do: every client gets an `L` whenever any of them changes the layout.
      - A terminal that falls behind isn't paused while a write waits for its marks, whose
        answers come on its channel only; it is paused as they come, a little further
        behind.
      - Ten seconds without the mark fail it. If the input had gone by then, the message
        says it may have been written, so the caller doesn't send it twice. One still
        waiting for a terminal's replay is taken back, and never written.
      - A new tab's pane is closed when its job gives up: when the pane opens after that
        (heard for a minute on the job's channel), or when hold doesn't say it has read the
        tab's line. The caller was told it failed, and nobody else knows of the pane.
      - More than 768 KB is refused whole, as from a terminal.
      - `keys` takes zellij's key names and writes what a terminal writes
        (`namedKeyBytes`, `legacyBytes` in `src/core/pane-bytes.ts`): the arrows in
        application cursor mode, and kitty's first level (`kittyBytes`: Esc, and Enter, Tab,
        Backspace or Ctrl with a character, with what kitty adds), as the program asked the
        app's headless terminal for the pane; before it has read that, the page's modes, and
        otherwise as to a program that asked for nothing. zellij translated keys for each
        program, and nothing does now. A name with Super, or one that isn't a key, is
        refused.
      - `send` is a paste, then Return on its own 0.2 s later unless told not to
        (`sendParts`; zellij's `paneSend` waits as long, since a Return on the heels of a
        paste can be read as part of it). `pasteBytes`: line ends as Return; between the
        bracketed-paste marks when the program asked the app's headless terminal for the
        pane for them, with any end mark in the text taken out. No text is no paste, and
        outside the marks a line end at the end of the text is the Return, not a second one.
      - `newTab` opens a pane running what the session's first pane runs, in the tab's
        folder, at that pane's size, and types the tab's line into it. Its place is a tab of
        its own, and the session's channel writes it into the layout so (`placed`), focused
        when it is to be shown. Its tag names this run of the app (`tab-<random>-N`), since every
        client of the session hears of a new pane. A pane that opens after its job gave up
        is closed (`c`): the channel is kept a minute to hear of it.
      - Day and Night (`setTheme`) gives every channel's server the colours again.
    - `view` is `{ kind: 'panes' }`, never null: the app's own page ("The app's own terminal
      page") needs nothing from the host to load, and says itself when there is no link.
    - What later steps bring answers that it isn't there yet (`notYet`) and never throws:
      the moves say so. The agents come from each session's channel (step 7, "A hold
      session's agents"). `screen` and `watch` read the app's
      headless terminals (commit 5, below). `clientCount` is the connections hold lists for the
      session; there is nothing to share.
  - **hold on a host** (`src/host/hold-install.ts`, decisions in `src/core/hold.ts`, scripts in
    `hold-scripts.ts`): the probe's `uname -sm` picks the binary (`holdTarget`:
    Darwin arm64 and x86_64, Linux aarch64, arm64 and x86_64; anything else has none). A
    script over the channel asks `bin/hold version` in the profile's config folder. Only when
    its build id differs from the manifest's (`holdNeedsWriting`) does the binary go, as the
    input of `installHoldScript` in an ssh session of its own (`runDirect`; on This Mac the
    same script by `sh -c`): written under a name of its own in `bin/`, its size checked,
    made executable, asked its version (which must be the app's line exactly), then
    `mv -f` over the old one. The file under its own name goes however the script ends: by
    an EXIT trap, and by one for HUP, INT and TERM (dash runs no EXIT trap for a signal).
    Servers already running keep the binary they started from. The same build id writes
    nothing. How a check ends (`HoldCheck`):
    - **ready:** the host has the app's build, or it was written, or the write wasn't made
      and an older hold that speaks the same protocol is there, which stays in use
      (`holdUsable`, `withoutWrite`).
    - **unusable:** no build for the system, no manifest in the app, or a write the host
      itself turned down (no room, a home that runs nothing, the wrong bytes) or that timed
      out, with no usable older hold. The host's new sessions are then zellij's (`Host.fresh`). It never fails
      the connect.
    - **unreached:** the host didn't answer the question or the write (`holdAnswered`). It
      is asked again at the next poll.
    - A write the host turned down, or that timed out, is remembered by build id
      (`afterHoldWrite`), per host, for this run of the app: that build isn't sent again at
      each reconnect, nor at each poll. The next start
      of the app tries again.

    Its sessions' sockets are in `hold/` beside `bin/`, and stay while the sessions run
    (AGENTS.md rule 5).
  - **Routing** (`src/core/holder.ts`): a listed session says whose it is
    (`ListedSession.holder`); `mergeLists` makes the holders' lists one; `holderFor` gives a
    session's holder, and one not listed goes to the holder a new session starts in
    (`Host.fresh`: hold where it is on, unless this host can have none, then zellij);
    `mergeAgents` gives each session its own holder's agents. zellij's parser stays 0.2's
    (`sessions`), and its holder marks the list as its own (`listedBy`). The client count,
    sharing and Day and Night go to the session's holder like every other verb.
    - **A name is one session.** `Host.startSession` refuses a name any holder lists
      (`startProblem`); with two holders it asks both again first, since 0.2 may have opened
      the folder in zellij since the last poll.
    - **A name twice in one holder's own list** (zellij printing an ended and a live line)
      is that holder's running one, as before there were two holders, whatever follows.
    - **A name two holders list anyway** is listed once, where the name first stood, and
      stays with the holder that had it, for as long as that holder still lists it. So a
      session never changes holder between two lists while both list it. One that neither
      had is the running one's; when both run it, hold's wherever the switch is on (`prefer`);
      else the earlier holder's (zellij's). Who had a name isn't kept across a start of the
      app, so that preference is what gives the same answer at every start.
    - **Who had it** is kept by `MergedSessions`, and only from a merge made when every
      holder had listed on this connection. The holders list one at a time, and a holder
      that hasn't listed yet has a list that says nothing (empty at first, old after a
      drop): a merge with such a list never settles whose a name is, or zellij, which lists
      first, would keep an ended session's name from the one running in hold. A connection
      made again starts the count of who has listed afresh and keeps what was settled;
      `Host.stop`, which clears the holders' lists, clears that too.
    - **The whole list** (`Host.listComplete`): every holder has listed on this connection,
      or was found unusable. With zellij alone that is its first list. The store waits for
      it before it acts on what a host lists: showing the session last looked at again
      (`restoreOnListed`), and dropping the agent tabs of sessions that are gone. zellij's
      list alone would decide both without hold's sessions.
- **A host's connection** is a state machine (`src/core/connection.ts`): idle, connecting (with
  its step), ready, failed (with why).
  - Each connect flow has a generation number, and only the newest may change the state. In 0.2
    a flow that had been replaced could still fail the host, or make it ready with a dead tunnel.
  - After a failure the next try waits 1 s, doubling to 30 s, and back to 1 s once ready.
  - After a wake, a ready host is checked and a failed one connects at once. 0.2 checked only
    ready ssh hosts.
  - The session poll runs every 4 s and asks the web server every 4th time; two misses in a row
    reconnect.
- **A command's result** (`src/core/command-result.ts`) says how it failed: its status, a
  signal, a timeout, that it couldn't start, or that sshd refused one more session. A host
  counts as not reached only when ssh itself failed (255), the command couldn't start, or it
  timed out. 0.2 read that from the status alone (255 or −1), so a local command that timed out
  looked like one that ran.
- **Every ssh** is built by `sshArgs` (`src/core/ssh.ts`): the master, its `-O` controls, the
  shell channels, direct runs, transfers, watches, the hidden client, and runs with no master.
  - All of them get `ForwardAgent=no` and `ForwardX11=no`, so a program in a pane can't use this
    Mac's keys to reach other machines.
  - Runs on the master get `ControlMaster=no`: with `ControlMaster auto` in the user's config, a
    run that found no master would become one, and outlive the app's.
  - The test profile adds its own `-F` config, known hosts and key, and no agent: OpenSSH finds
    `~/.ssh` from the password database, not `$HOME`.
- **sshd's session limit.** sshd allows 10 sessions per connection (MaxSessions), and each
  channel, direct run, transfer, hidden client, watch, agent's program and hold's link takes
  one. `SessionBudget` keeps the app under it: at most 3 channels, 3 watches, 2 agents and 1
  link (`holder`). The agents and the link together always leave a session for the rest, so
  there are none on a host that allows one, and a running link leaves the agents one fewer.
  Anything else waits for a free session. An idle channel gives its session up to a run that needs one, one at a
  time, and the session counts as free only once the channel's ssh has ended: sshd turns away
  one asked for sooner. (A channel ended for running past its time is killed here at once, and
  its session may stay sshd's a moment longer: BACKLOG.) A session sshd still refuses (a host
  with a lower limit) fails only that request; it doesn't count as a lost connection. 0.2
  reconnected, and reloaded every page. When the lower limit leaves agents holding every
  session, the newest agents end (`agentsOver`), and their tabs say there's no session to
  spare. An agent's own session refused counts too, read from its stderr once it has all come
  in.
- **Every command runs in a process group of its own** (`src/host/process.ts`). Past its time
  the group gets TERM, then KILL 2 s later. Once the command exits, its pipes get 2 s more and
  no longer: a daemon it started (`attach --create-background`, `web --daemonize`) keeps them
  open.
- **One ssh master per host** (`src/host/ssh-master.ts`, `ssh -M -N`), which every other ssh
  for that host goes through. It is ready once `-O check` answers. If it exits when nobody
  stopped it, the host's connection is lost. What it last wrote on stderr is kept, for
  `explainSSHFailure` and for a refused forward.
- **A run on the master never connects by itself.** When the master is gone, or sshd won't
  open one more session on its connection, ssh quietly logs in again and runs the command over
  a connection of its own (TESTING.md). So every run on the master gets
  `ProxyCommand=/usr/bin/false`: it fails instead, with nothing run. A refused session is read
  from stderr ("Session open refused by peer"): no status, and `sessionRefused`.
- **Shell channels** (`src/host/channel.ts`) keep a shell open on the host, so a small command
  costs one round trip instead of a new ssh session.
  - One request is written at a time, and the next only once the answer is in. When a channel
    dies or a request runs past its time, only the request written can have run; the ones
    queued behind it never left this Mac.
  - A lost request is sent again (`sendAgain`) unless it may have run and isn't safe to run
    twice: reads and polls are, a paste, a new tab or a kill aren't. Those fail with "Lost the
    connection to gpu; it may have run." 0.2 wrote every request at once and ran everything
    pending again, so a paste or a new tab could happen twice.
  - A request that runs past its time closes its channel, which can't be trusted to stay in
    step.
- **A host** (`src/host/host.ts`, one per entry) talks to the store only through `HostDeps`
  (the profile, the environment, its cookie jar, fetch, a free port, the clock, the log,
  install.log and the relay's fetch) and
  `HostEvents` (changed, listed, config changed, reload the pages), so tests run it against This
  Mac and the Docker hosts with stand-ins for the store.
  - The connect flow: the master (not on This Mac), the probe, then zellij's part
    (`ZellijHolder.connect`): the web server, the tunnel, signing in, then the sessions are
    listed, and only then is the host ready. A list that
    fails fails the connect. Pages load again only after that, once the host is ready, and the
    views of sessions that no longer run go first: loaded on a new server, zellij would start
    them again.
  - **The web server's environment** (`src/core/web-process.ts`, `assets/host/web-process.sh`).
    zellij finds sessions by its socket folder (`ZELLIJ_SOCKET_DIR`, else `XDG_RUNTIME_DIR` or
    `TMPDIR`), and keeps tokens and its cache under `XDG_DATA_HOME` and `XDG_CACHE_HOME`. A
    web server keeps the ones it started with, and a command over ssh can get others (a login
    shell that sets `XDG_RUNTIME_DIR`, a server someone started by hand). Then the app listed
    other sessions than the pages showed, and its tokens didn't sign in.
    - So `ensureWebServer` finds the process listening on the web port and prints those five
      variables as it has them: on Linux from `/proc` (`net/tcp`, the fds, `environ`), busybox
      included; on macOS with `lsof` and `ps eww`. Nothing else is copied.
    - Every zellij command for the connection then starts with them, exported or unset
      (`runZellij`): lists, tokens, sessions, the agent poll, the pane verbs and watches, the
      hidden client, Open in Terminal, and revoking the token at the end.
    - Each also starts with `kill -0` of the server's pid. When the server has gone, the
      command ends with 125 without running, and the host connects again. The web check in
      the poll asks the same.
    - A server without the app's config, or of another zellij version, is stopped in its own
      environment, and only while it is still the process that was read, then started again
      there with the app's config. A server that went away is started again with the
      environment it had, so its sessions stay where they were.
    - This is 0.2's fix (its `fix/zellij-socket-environment`), with `ZELLIJ_SOCKET_DIR`, which
      zellij reads (0.2's first try copied `ZELLIJ_SOCK_DIR`), and with `/proc` in place of
      `ps -u` and `ps -p`, which busybox's ps hasn't.
  - Signing in: a login token made on the host and kept in memory, exchanged at
    `/command/login` for the `session_token` cookie, which goes into the host's jar
    (HttpOnly, SameSite=Strict, Path=/). The token is made again when there is none, or when the
    login answers 401 (revoked elsewhere). The old one, named in the entry, is revoked first.
  - Pages load again when a connect changes the tunnel's port or the cookie
    (`pagesNeedReload`). 0.2 looked at the port only, so This Mac's pages kept a cookie that no
    longer worked after it reconnected.
  - The tunnel's port is tried again once with another: something else can take it between
    looking and binding. 0.2 failed.
  - A host that refuses forwarding still answers `-O forward`; the login then gets no answer,
    and the master's stderr says "administratively prohibited". Then the host's message says to
    set `AllowTcpForwarding yes`.
  - The poll counts lists and web checks apart: two of either missed in a row reconnect, and
    after a web check misses the next poll asks again. 0.2 kept one count, and the polls between
    web checks reset it, so a web server that stopped while zellij still listed was never
    noticed.
  - A host whose sshd allows fewer than 10 sessions refuses one: that request fails with "the
    host allows no more ssh sessions", the host's limit is lowered to what was open, and the
    next requests wait for a free session. Channels hold their sessions while idle, so on such
    a host they leave one for everything else, and an idle one closes when a run needs its
    session.
  - On an ssh host, the dev and test profiles run zellij with a socket folder of their own,
    `/tmp/zm-dev<n>-<uid>` or `/tmp/zm-test-<uid>`: every script there starts with
    `hostZellijEnvironment`. The standard profile uses zellij's own, as 0.2 does.
- **Sessions and agents** (`ZellijHolder` behind `Host`, with the decisions in `src/core/host-sessions.ts`):
  - A folder typed by the user is made canonical by the host's own `cd && pwd`, and a session
    for it starts with the app's config. Quitting and deleting list the sessions again.
  - The agent poll asks `list-panes --json --all` and `list-tabs --json --state`: sessions with
    an agent every 2 s, the others every 10. It runs only on zellij 0.46 or newer, and never
    stops. 0.2 asked any zellij and stopped for good after three answers it couldn't read.
  - Marking an agent seen (`mark-pane-seen`) takes its pane back to idle in zellij; the pane's
    own `seen` stays false (TESTING.md).
  - **The hidden client** (`src/host/hidden-client.ts`): zellij makes a new tab or runs the share
    plugin only for a session with a client attached, so when none is, `zellij attach` (over
    ssh, `ssh -tt`) runs in a node-pty of the app's terminal size for as long as that takes.
    It is never written to, and what it draws is thrown away. On an ssh host it is one of the
    connection's sessions. With a socket folder of the profile's own it goes through `sh -c`,
    since ssh hands it to the user's login shell, which may be fish.
  - **A new tab** (`Host.newAgentTab`, `newEditorTab`; `newTabScript`, `newShellPane`): the
    panes are listed before and after `new-tab`, and its shell is the pane in a tab of the name
    that wasn't there before (listed again for a few seconds while it isn't yet). 0.2 took the
    newest tab of the name, which is an older one when the new tab isn't listed yet. A tab for
    a session being shown (menus, ⌘T, Open in Editor) first waits for its terminal to attach:
    a tab the hidden client opens isn't the one a terminal attaching after it shows.
  - **Open in Editor** (`Host.newEditorTab`, decisions in `src/core/editor-tab.ts`): built as
    an agent tab is (a new tab, through the hidden client when none is attached, then its
    shell pane typed into), named after the file and in its folder. The host's editor is asked
    once on connect, after `tools` (`Host.editor`, `refreshEditor`; a shell that printed no
    answer leaves it unknown), and shows in the menus ("Open in nvim"). The store picks the
    session by 0.2's Edit rule and shows it first. A path with a control character is refused:
    the shell's line editor would act on it.
  - "Open in Terminal" types `attachCommand`'s line; the `.command` file is written in the
    profile's temp folder (`src/host/attach-terminal.ts`).
- **Files** (`Host`, scripts in `src/core/viewer.ts`): what a path is (`stat`), the start of a
  file, a folder's entries, and a file an HTML page loads. That one must be inside the page's
  folder once links are followed, and not hidden. Reads go in an ssh session of their own, so a
  big file doesn't hold up a channel; on This Mac they read the file directly.
  - **Hover previews** (`src/app/hover-preview.ts`, decisions in `src/core/hover-preview.ts`):
    0.2's `HostRuntime.preview`, from the terminal's own host. A text file's lines come from
    `linesScript` (`readLines`), a folder's entries from `listFolder`, and a picture's bytes,
    within `path-preview.ts`' limits, from `readFile`. A file that may hold secrets is never
    read. Pictures are made small on this Mac by `Platform.thumbnail`: QuickLook
    (`nativeImage.createThumbnailFromPath`) draws a copy in the profile's temp folder, and JXA
    reads its pixels or pages (`src/app/pictures.ts`); 0.2 used ImageIO and PDFKit. The
    picture is at most 0.2's 720 pixels (a PDF's page 560×720), whatever the screen's scale,
    and a small one isn't made bigger. Bytes the Mac can't read as a picture, and a locked or
    empty PDF, give a note, not QuickLook's icon.
  - **Paths on screen** (`src/core/paths-on-screen.ts`): the page sends the words of some rows;
    a relative one is tried in the panes at its spot, the session's folder, then the other
    panes' folders (six at most), all in one round trip, and no more than 600 paths. An OSC 8
    link's token is checked only at the path its URI names.
- **Transfers** (`src/host/transfers.ts`): a paste is one tar stream of the items, staged as
  links in the profile's temp folder, into `placeScript` on the host, which prints where each
  landed; a fetch is `cat` for a file or `tar` for a folder back. A `TransferJob` streams one
  process into a file or another process, with backpressure and progress at most every
  100 ms, and its cancel ends both. On an ssh host a transfer is one of the connection's
  sessions; on This Mac a fetch is a copy.
  - An item that is gone fails before anything is sent; 0.2 sent a link to nothing.
  - **A host's files on this Mac** (`src/app/mac-files.ts`, `store.macFiles`): 0.2's MacFiles.
    Open on This Mac, Copy “name” (the file on the clipboard as Finder's Copy puts it, a
    picture's data too) and Download. An ssh host's file comes to the cache first
    (`<caches>/files/<host>/<key>/<name>`, up to 200 MB, kept a week, keyed by path, size and
    time; folders each time), under a hidden name until whole, so a fetch cut short is never
    taken for the file; 0.2 fetched to the name itself. A second ask while one comes waits for
    it, and copies older than a week go before the first use in a run, so neither takes away
    a copy in use. Too big: a download is offered (the
    question `download`). A download goes to the profile's Downloads folder (a test's own in
    the test profile) under a free name, written hidden beside it and renamed, then bounces
    Downloads in the Dock. Show in Finder is This Mac's only.
  - **Copy as Plain Text** (`src/app/copy-text.ts`, decisions in `src/core/copy-text.ts`): the
    file's size is asked of its host first, so a file too big is never read; then its bytes,
    one over the limit so a file that grew meanwhile is refused rather than cut short. Bytes
    with a NUL are said instead of copied.
- **Installs** (`src/host/installs.ts`, decisions in `src/core/installs.ts`) run over an ssh
  connection of their own, so a reconnect meanwhile doesn't cut them off. zellij: the host
  downloads the release itself; when it can't (exit 7), this Mac gets it into the relay folder
  in the profile's caches (`src/host/relay.ts`, through the fetch it is given: Electron's
  `net.fetch` in the app, for the system proxy), checks the zellij in it against the release's
  SHA-256, and sends the archive, which the host checks again. An agent runs its vendor's
  installer. Every run's output goes to install.log.
- **Logs** (`src/core/logs.ts`, `src/host/logs.ts`): web.log, commands.log and install.log in the
  profile's Logs folder, in 0.2's formats, each started again when it passes 1 MB.
- **Which tab a session shows** (`src/core/tabs.ts`), for which agents count as looked at. When
  the app switches a session's terminal to a tab itself, that tab counts at once, and a poll
  that began before the switch, or while it waits for the terminal, isn't taken for that
  session. 0.2 kept this in HostRuntime.

## hold *(M7 step 5: the binary and its protocol; the app ships it, writes it on hosts, starts sessions in it, writes to their panes over one link a host and shows them in its own page where `TESSERA_HOLDER=hold` switches it on)*

`hold/` is a Go module of its own, standard library only (the PTYs through `syscall`), built
by `scripts/hold.sh` into one static binary per platform (about 3 MB). It keeps a host's
terminal sessions running while the app is away, and replays their recent output into a
fresh xterm.js when the app comes back. It keeps no screen: the app's terminal is the only
emulator. The protocol's own text is at the top of `hold/main.go` and `hold/link.go`.

- **One server per session, holding its panes.** `hold new -d DIR -n NAME … -- CMD` starts a
  server in a session of its own (it outlives the ssh that ran it) with the session's name,
  its folder, and a first pane.
  - **Sockets:** in DIR, named by the start of the SHA-256 of the session's name. Every
    command changes to DIR before it binds or dials, since a socket's path has 104 bytes on
    macOS. A second `new` with a live session's name is refused; a socket nobody listens on
    is replaced. The check, the remove and the bind are one step under `flock` on the folder
    itself (no lock file), and `hold list`'s cleanup takes the same lock, so of several `new`
    for one name at once exactly one starts. Where a folder can't be locked (NFS on Linux
    locks only through a descriptor open for writing), they run unlocked.
    A kill refuses new panes, and ends one that was starting when it came. A server never removes its socket by path after
    it has stopped listening.
  - **A pane** is a program on its own PTY, with an id (from 1, never used again; an open
    that fails uses one), its size (1 to 65535 each way; anything else is not taken), and its
    history: the output and the sizes in the order they happened, up to a budget (4 MB unless
    given; 1 KB to 64 MB). The budget counts what a replay takes on the wire, each read's
    frame header included, and sizes with no output between them are one step. Its
    environment gets `TERM`, `TESSERA_SESSION` and `TESSERA_PANE`. The program is started
    outside the server's lock, so a folder that hangs holds up only that pane.
  - **The layout** is one blob per session, at most 64 KB, that hold doesn't read: the app's
    tabs and splits. It has a revision, and a write is taken only at the revision the writer
    read; otherwise it is refused and the writer is sent what is there. Two Macs may write.
  - **No resurrect.** A session ends when its panes have all ended and been seen, or it is
    killed (`hold kill`: SIGHUP to each program's group, SIGKILL two seconds later).
- **Frames:** a type byte, a big-endian uint32 length, the payload. A lowercase type is about
  one pane, and its payload starts with the pane's id.
  - A client says hello with the protocol version and whether it is a **driver** or an
    **observer**, and is sent the session's state (`S`) and the layout (`L`). An observer only
    watches: its input, resizes and changes are refused.
  - It attaches to each pane it wants (`a`, with its size) and gets the pane's size where the
    history starts, the modes there, the history, and `l`; then the live output (`o`) and
    sizes (`z`). The replay and the place among the live clients are taken under one lock, so
    nothing is lost or comes twice.
  - A driver opens panes (`N` → `n` to every client), closes them (`c`), writes input (`i`),
    resizes (`r`), sets the layout and gives the colours (`C`). `N` carries a tag and a place,
    which the pane keeps in its JSON (in `S`, `n` and the list) and hold never reads: the
    place says where the opener put the pane, for a Mac that hears of the pane before the
    layout that has it.
  - Any client may ask what each running pane has in front (`F`): its terminal's foreground
    process group (`TIOCGPGRP` on the PTY), and that group's leader's name and current folder
    (Linux: `/proc`; macOS: `proc_pidinfo`). Asked when wanted and never kept, since a program
    changes folder without telling hold; a group whose leader has gone has neither, and a
    pane whose program has exited isn't in it. The groups are read under the session's lock;
    the names and folders by one goroutine after it, in the order asked, since on macOS a
    folder's path may be asked of a file system that hangs (64 waiting: refused, busy).
  - What is refused is said: `E` for the session, `e` for a pane, with what and why. A frame
    hold doesn't know is refused ("unknown"), not dropped, so a client that speaks past it
    hears so.
- **One driver per pane.** The newest driver to attach is the pane's driver: only its input
  and resizes are taken, and its terminal answers the program's queries. The one before is
  told (`d`), and can take the pane back. While a pane has no driver, hold answers DA1, DSR 5,
  OSC 10, 11 and 12 (with the colours a driver last gave) and OSC 7501's `?` itself; not
  DSR 6 (BACKLOG.md).
- **What each pane's program says of itself** (M7 step 7, `hold/attention.go`): hold keeps it
  for the app's agents, and decides nothing (`facts`, in the pane's JSON as `attention`, and in
  `s` to every client when it changes, at most every 200 ms a pane, the latest). Times are ms
  since 1970 on the host's clock.
  - `reports`: the OSC 7501 reports (`state=working:app=codex:msg=<base64>`), read and checked
    as zellij 0.46.1 reads them, so a program says the same to either; one zellij would refuse
    is passed over. The last of each id, at most 8, the oldest going first; `clear` takes an id
    and those under it, or all. A report the same as its id's last keeps that one's time, so a
    repeat isn't news.
  - `title` (OSC 0 or 2, at most 256 bytes); `notice`, the last OSC 9 (not ConEmu's), 777
    `notify` or 99 (kitty's, its chunks joined); `bell`, when a BEL last rang outside a string.
  - `front`: the name of the program in front, read when the terminal's foreground group
    differs from the last (one `TIOCGPGRP` at each read of output). A working or blocked report
    goes when the group that sent it is no longer in front, or the program ends (`ended`), so
    an agent killed before its `clear` leaves no "working" behind.
  - `seen`: when a driver last said it looked at the pane (`m`; an observer is refused).
  - hold reads at most 4,096 bytes of an OSC, zellij's limit; a longer one is passed over.
  - Protocol 3 still: a server of this step with an older app says `s`, which the app passes
    over; an older server refuses `m`, so the app sends it only for a pane whose JSON has
    `attention`. Such a session has no agents until it is started again, so `devDataVersion`
    went to 2: the dev app ends version 1's sessions and starts without them.
- **A standby driver** (`a` with `standby`, the app's headless terminal) drives a pane only
  while nothing else does, and never sets its size or forces a redraw. When a pane's driver
  goes, hold gives the pane to its oldest standby client (`d`), so a terminal still answers
  the program while the app is connected, whatever its windows show.
- **An ended pane is kept,** with its output and exit status (`x`), until a driver says it
  has seen it (`k`) or the session is killed: the app may be away when a program ends.
- **Keepalive.** The server pings each client every 10 s and drops one that hasn't sent a
  frame within 20 s of its ping being written, so a connection that died without closing
  stops being a pane's driver. A ping waiting behind a long replay on a slow link doesn't
  count against a client that is still taking bytes; one that takes nothing for 20 s goes.
  The 20 s run from when the ping enters the socket, so what sits beyond it (ssh, TCP) has to
  arrive within them: on a link of tens of KB/s a live client can still be dropped. Commit 4's
  acknowledgements from the page bound that.
- **Nothing a client or a program does can stall the server.** Output goes to each client
  through a queue with its own writer; one a whole queue behind (16 MB and the budgets of its
  panes) is cut off and can attach again. Input goes to each pane through a queue (1 MB) with
  its own writer; when it is full the input is refused (`e`: input, full).
- **A cut replay.** Past the budget the history starts mid-stream. The start moves on to where
  a fresh terminal can begin (not inside an escape sequence, a string or a character, with C1
  controls read as xterm.js reads them), and the modes in effect there are sent first:
  alternate screen, cursor keys and keypad, mouse, bracketed paste, focus, wrap, cursor
  shown, insert mode, and the character sets, as soft and full resets leave them. A sequence
  longer than the whole budget (sixel, a big OSC 52) empties the history, and nothing is kept
  until it has ended. A full-screen program whose first drawing was cut is made to draw again
  by a change of size and back, the second when the program has drawn (but not within 50 ms,
  when output may be from before the first) or after 500 ms.
- **`hold list -d DIR`** prints one JSON line per session: `name`, `folder`, `created`,
  `protocol`, `build`, `pid`, `socket`, `layoutRev`, `clients`, and `panes` (each `id`,
  `command`, `folder`, `pid`, `cols`, `rows`, `ended`, `status`, `tag` and `place` where its
  `N` gave them, `attention`, and counters). It asks every
  server at once, each with 5 s to answer, so one that is stuck costs 5 s, not 5 s each. A
  socket whose server is there but didn't answer is a line too: `{"socket":…,"answering":false}`,
  so the app can tell slow from gone. It removes only sockets nobody listens on.
- **`hold link -d DIR`** is one relay for a host, so the app needs one ssh session there, not
  one per pane. On its stdin and stdout every frame has a channel number before it. The
  client attaches a session to a channel of its choosing (`+` on channel 0, with the name)
  and detaches it (`-`); from then on that channel's frames are the session's, both ways. The
  link says when a channel is attached (`+`) and when it is free again and why (`-`:
  detached, no session, ended, or not attached for a `-` it had no session for). A client's
  `-` that crosses the link's "ended" gets a second `-`, "not attached", which may arrive
  after the client has used the channel again: the client passes over "not attached". It reads nothing of a session's frames but their length: the
  app answers the pings, so a link whose app has gone silent doesn't keep it looking attached.
- **`hold version`** and the link's first frame give the build id and the protocol version.
  The build id is a hash of hold's sources, the Go version and the build's flags and
  settings (`-trimpath -buildvcs=false`, `-s -w -buildid=`, `GOAMD64=v1`, `GOARM64=v8.0`, no
  cgo, `GOEXPERIMENT`); `out/hold/manifest.json` has it with each binary's size and sha256. The same id means
  the same bytes, from any checkout. `out/hold` is replaced whole, and only by a build in
  which every target succeeded.
- **In the app and on hosts:** the packaged app carries `out/hold` as `Contents/Resources/hold`
  ("The build"); how a host gets its binary, and what `HoldHolder` does with it, is under
  "Hosts". Signing the app signs the two macOS binaries again, so their bytes differ from
  the manifest's size and sha256 (the Linux ones keep them); what the app checks on a host
  is the length of the file it sends and the build id the binary says.

## The app's own terminal page *(M7 step 5, commit 4b: one hold pane in xterm.js 6.0; step 6, commit 4: tabs and splits; commit 5: the prefix and its modes)*

A hold session has no web server to draw it. Its view loads `panes.html`, a page of the app's
own (`src/renderer/panes.ts`, with `src/preload/panes.ts`): a tab bar, and an xterm.js 6.0 for
each pane of the session, with the unicode11 addon; the shown tab's are drawn, with the webgl
addon too, and the others are kept hidden. The page's decisions are
`src/core/pane-page.ts` and `src/core/page-panes.ts`, so they are checked with no xterm.js.

- **What the page shows** (`pageView`, `src/core/page-panes.ts`), from the layout and the
  app's focus that main sends it:
  - **The bar**, a line of the UI's font at the top: each tab by its name, or its place while
    it has none, the shown one marked. A click shows that tab (`tab` with its place). Its line
    is kept, empty, before the layout comes, so the page says one size as it opens, not a
    second when the bar appears.
  - **The shown tab's panes**, each an xterm.js in a box placed at its rect (`rects`) times
    the cell's size, on a stage inside the area's margin; a zoomed pane has the area alone.
    Each terminal is the size of its cells, but never under 10×3 (`termSize`), as its program
    is told: on a page too small for the layout a pane is cut rather than given two columns.
    The area's cells are measured as the fit addon did (less its margin and the 14 pixels
    xterm.js keeps for its scrollbar, which lies over the text), with the focused pane's cell,
    and said to main as the page's size.
  - **A line between two panes** wherever they touch, one pixel in a band of seven that
    drags; the lines beside the focused pane are marked. Dragging one moves the border by the
    whole cells it went, when let go (`lineDrag`: the pane on the side it moves from grows, as
    tmux's resize does), and leaves the focus where it was. It goes only as far as leaves the
    panes beside it 10×3 (`lineRange`, `dragCells`); Esc, a cancelled pointer, or a layout
    that comes meanwhile lets it go unmoved, and the lines are drawn again from the layout.
  - **A click in a pane** focuses it (`focusPane`). The bar, the lines and the margin take no
    focus from the key input, so the keys stay with the page.
  - Until the layout comes, the page shows the one pane main feeds it, over the whole area,
    and its bar is empty.
  - **The other tabs' panes**, and a zoomed tab's others, keep their terminals, fed, at
    hold's size, with `display: none` (xterm.js draws nothing it can't see) and no WebGL, so a
    tab shown is drawn at once rather than replayed. Shown, a box gets WebGL and the page's
    font (a font step is measured only where it is drawn), and fits its cells if it drives
    its pane (`PaneView.setHidden`); hidden, it keeps the size it has. A pane's WebGL context
    goes as soon as its box is hidden or goes (`WEBGL_lose_context`), rather than to the
    collector, since a page keeps 16. Only a box no longer in the session is let go.
- **The page's calls are the focused pane's:** keys and pastes (`window.term` is its
  terminal), the cursor for the input method, the resize hold, ⌘C (its selection, else any
  pane's), and the font size, for all of them.

- **The same view** (`src/main/terminals.ts`). `TerminalView` is `page` (zellij's) or `panes`;
  which one is decided when the view is made, since the preload is the view's for good. Kept
  from zellij's view: one `WebContentsView` per open session in the host's partition, hidden
  views live, the bounds and the smallest size a page is loaded at, focus, the resize hold,
  View ▸ Bigger and Smaller, Day and Night, ⌘V and files dropped from Finder (the same
  preload code, `file-drops.ts`), and links to the browser or the viewer.
  - Not used: `src/shims`, the cookie, the port, and zellij's navigation rules. The page
    loads only when the app loads it and never leaves (`panesNavigation`, and `will-navigate`
    is always refused). A host connecting again reloads nothing: the feed attaches again.
    A page whose process died is loaded again with a new feed, and the replay brings the
    screen back.
  - Its policy is `default-src 'none'` with its own scripts, and inline styles let in, since
    xterm.js writes its styles into `<style>` elements.
- **From main to the page:** `SessionEvent`s, in order (`panes:event`): the layout and the
  app's focus, each pane's `PaneEvent`s by its id, why nothing is fed yet, and the session's
  end. **From the page:** `PageSaid` (`panes:say`): `ready` and `resize` with the cells the
  area holds; by pane, `typed` (with `answer` for what the terminal says by itself), `drawn`,
  `modes` (bracketed paste, application cursor keys), `endShown` with the replay's number and
  `close`; `intent` (`PageIntent`, `pageIntent`), with whether a key or the pointer did it;
  and `used`, what the page did by itself, only to be counted (the usage counts, below). Main
  checks each (`pageSaid`), and takes a sender only from its own view.
- **The page is the pane's driver, in the order the output is parsed.** xterm.js parses a
  write later, so every event but output is applied from the callback of an empty write
  (`term.write('', …)`) and lands between the same bytes it came between (`PaneView.apply`):
  - `replay`: the terminal is reset, and the line under it cleared.
  - `size`: during a replay, and while another terminal has the pane, the terminal takes
    hold's size. Live and the pane's own, it keeps the size its view holds and passes over
    hold's echo of it, which may be older than a resize made since.
  - `live`: the replay is over; the pane's own terminal takes its view's size, which the feed
    sends hold if the pane's differs. `redraw` is only noted: hold makes the program draw
    again by itself, and what it draws is live output like any other.
  - **What a program asks is answered only live, and only by the pane's own terminal**
    (`PaneView.answers`). Parser hooks stop xterm.js's answer otherwise: device attributes,
    status and cursor reports, mode requests, the window reports, the colours (OSC 4, 10, 11,
    12 with `?`), DECRQSS and XTVERSION. A replay holds every question the program ever
    asked; answered again they would be typed into it. The page answers OSC 7501's `?` as
    zellij does (`statusQueryAnswer`, step 7), which xterm.js doesn't know, ended as the
    question was, with BEL or ST. xterm.js's handler isn't told which, so `StatusEnds`
    (`src/core/pane-mirror.ts`) reads the same bytes beside it, as its parser does, and keeps
    each such question's ending until the handler asks for it.
  - **What goes to the program** is told apart at its source. Keys and pastes pass through
    xterm.js inside a call the page makes, so they are the person's and go on even during a
    replay (the feed keeps them until it ends). What xterm.js sends by itself (an answer, a
    mouse or focus report) is dropped during a replay.
- **The page says what it has drawn:** the bytes of each write, from its callback, added up
  and sent every 64 KB or 30 ms. The feed does the rest ("A terminal that falls behind").
- **Keys.** The preload's key input is zellij's page's (`installKeyInput`): text from
  EditContext, every other key from its keydown. For this page it sends the key press, not
  its bytes, and the page writes them (`paneKeyBytes`) for what the program asked:
  - zellij's page sent every key in kitty's form and zellij wrote each program its own. Now a
    program that asked for nothing gets what terminals have always written (Shift+Return is
    Return, Ctrl+C is 0x03, Esc is ESC), and arrows follow the cursor-key mode.
  - xterm.js 6.0 keeps no kitty keyboard flags, so the page does (`KittyKeys`: `CSI > u`,
    `< u`, `= u`, `? u`, a stack for each screen). Only the first level, "disambiguate", is
    taken and reported; with it a key goes as `keyBytes` has it (`CSI 13;2u` for
    Shift+Return), which is what Claude Code and neovim ask for. hold's parser keeps the
    same flags and stacks (`hold/vt.go`), and a replay whose start was cut puts them back
    with the other modes, each screen's on its screen: the alternate screen's also when the
    program has left it, by going in and out again, as they wait there for its way back. A
    full reset (`ESC c`) clears them in both.
  - ⌥ is Meta and ⌘←, ⌘→, ⌘⌫ are the line edits, as before. The ⌘ keys are the window's.
- **The page's own keys** (`PageKeys`, `src/core/page-keys.ts`): step 2's prefix, moved from
  zellij's `config.kdl` into the page. Every key press, text and paste goes through it before
  the program's keys; most of its keys come as text, since `%` is a different key on the next
  keyboard.
  - **⌃Space, then one key**, and back to typing by itself: c, n, p and 1–9 for tabs, % and "
    to split, the arrows and h j k l to focus, o, z, { and }, ! to break the pane out. Each is
    a `PageIntent`, as a click is. ⌃Space twice writes NUL to the program; a held one is one
    press (its repeats are dropped). Anything else (another key, an input method's word, a
    paste, Return, Esc) leaves and isn't written, so a stray ⌃Space costs one key, and no key
    closes anything. The key input losing focus (another window, another view) leaves it too.
  - **Pastes are keys here too:** ⌘V, and main's paste (`pageCalls.paste`: a test's
    pasteboard, a dropped file's path), go through the prefix and its modes before the
    program.
  - **The mode** is said at the bar's right while it isn't typing: "⌃Space", "Rename",
    "Scroll", "Resize", even before the layout comes. A mode (rename, scroll, resize) starts
    only once the layout is known, and keeps the tab or pane it began on: when the focus
    leaves it (a click, another Mac, a pane ending) the mode ends, its draft or steps dropped,
    and a pane scrolled goes back down. Rename and resize name that tab or pane in the intent,
    and main finds it in the layout it writes, wherever its focus is by then.
  - **"," renames the shown tab** in the bar: the name starts empty, as zellij's did; typing
    and pasting add to it (a paste's lines become spaces), Backspace takes a character off,
    Return or ⌃C keeps it, Esc leaves the old one. The key element moves to the end of the
    draft in the bar while it does, so an input method's candidates show there.
  - **"[" is scroll mode:** the arrows, the page keys, Home and End, j k g G move the focused
    pane's view, and nothing is typed. Esc, q, Return or ⌃C leave it at the bottom; so do `e`
    and `c`, which then ask main (`scrollback`, `src/core/scrollback.ts`) for what zellij's
    scroll mode did. Both read main's headless terminal for the pane, its 10,000 lines,
    whatever the page shows:
    - **`e`, the scrollback in an editor:** the main screen's lines (the shell's history under
      a full-screen program, not its screen; a line longer than the pane in one piece) are
      written to a file of its own in the host's temporary folder (`mktemp`, readable by the
      person only), and a pane split from the focused one runs the editor on it, zoomed over
      the tab and focused (`placedOver`), or beside it, unfocused, if the person has gone on
      to another pane by the time it opens. The editor is `$VISUAL`, else `$EDITOR`, else vi,
      taken as a command line as git takes it, in the session's shell run as a login shell,
      interactive (`zsh -l -i -c`), since its rc and profile files are where people set them;
      a shell not of sh's kind (fish) gives sh, with hold's environment. An sh of its own
      around that shell removes the file when it ends (`command rm`, past an `rm` alias such
      as `rmtrash`; also after an rc file's `exec` of another shell), and the pane goes with it
      if it ended with 0; the focus is back on the pane it came from (`close`). The sh runs
      the shell in the background with the terminal as its input and waits for it, so that
      the pane closed (hold's SIGHUP to the pane's process, while the interactive shell has
      the editor in a group of its own) ends the wait and runs the trap before hold's
      SIGKILL. The page is answered once hold has opened the pane or refused it; refused, or
      with no pane in a minute (a timer of the open's own), the file goes at once and a note
      says why; when hold stops answering or the session's channel closes first, the pane
      may yet run, so the note says so and the file is left to its trap. Written half (the
      write cut off), the file goes too. A new pane runs the session's shell, never an
      editor's pane's command (`sessionShell`). This file and the pane are the only things
      on the host this makes.
    - **`c`, the last command's output:** where the shell marks its prompts (OSC 133: A, B,
      C and D, as iTerm2's, kitty's and fish's write them), the headless terminal keeps the
      last 256 marks on the main screen as markers that follow the scrollback (marks on the
      alternate screen aren't kept; a full reset forgets them; a replay brings them back,
      being the output). Each is kept as the row its line starts on and how far into the
      line it is (`placeAt`), so it is in the same place after the pane is resized and its
      lines flow again. The output of the last command that has ended (C to D, or to the
      next prompt) is copied (`lastOutput`, `rangeText`: wrapped rows joined, less the cell a
      wide character didn't fit in, trailing spaces and newlines off), through the platform's
      pasteboard, and a note says so. A shell that has marked nothing gets a note saying so;
      one whose marks are gone (cleared, scrolled off) gets another.
    - **"/", the search** *(commit 6c)*: the query is typed in the bar, where the key
      element moves (Backspace, a paste on one line); Return looks for it with
      `@xterm/addon-search`, up from the bottom of the scrollback (any selection is dropped
      first, since the addon goes on from one). Every match is marked (the first 1000), the
      one found is selected, outlined and scrolled to, and the bar says where it is: "Scroll
      /needle · 2 of 3", "· no match", "· 5 of 1000+" past the marks, or only how many
      ("· 3 matches") when the match shown isn't among those counted, the scrollback having
      moved since. `n` goes on up from the match shown and `N` back down, wrapping at the
      ends, as after vim's `?`. The case counts only when the query has a capital
      (`findOptions`). Esc, Return with nothing typed, or Backspace with nothing left goes
      back to scroll mode with the search before; ⌃C leaves scroll mode. While a search is
      on, output has the addon look again 200 ms after it stops, so the marks follow and the
      selection is its match again; Day or Night makes the search again on the match shown,
      in the new colours. Leaving scroll mode, whichever way (the focus leaving the pane, or
      the session going, too), lets the addon go, with its marks and the selection. The
      page's own scrollback is searched, not main's headless terminal: what the pane has
      drawn since it was attached, and its replay.
  - **"r" is resize mode:** the arrows and h j k l move the focused pane's border that way, a
    cell at a time, on the page only (`previewResize`: a step the layout refuses is dropped
    as it is made). The boxes and lines move; each terminal keeps the size its program has
    (`Box.size`, the layout's, against `Box.rect`, where it is drawn). Esc or Return writes
    them once, as one layout (`resizes`, at most 256 steps after merging), so hold and the
    other Macs see one change; the page draws that layout until the layout comes back, or a
    second if it doesn't (a refusal says nothing).
  - **A refused move is said** over the focused pane, as a note (`refusedIntent`: "This tab
    has one pane.", "No room for that here.", …); one the person can do nothing about (no
    page yet) is only logged. The ⌘ moves' alert takes its reason from the same function.
- **A program's copy** *(ISOLATION.md's part B)*: OSC 52 (neovim's yank over ssh, tmux's copy)
  reaches the Mac's clipboard as from zellij's page, through the same message to main
  (`{ copy }`).
  - **Any pane writes it:** a program in any pane of a session the app has a page for sets
    the clipboard, whether its tab or its session is shown or not, with no question asked.
    zellij's page did the same; kitty and Ghostty allow writes by default too.
  - **None reads it:** a read (`?`) is refused and answered with nothing.
  - **At most 1 MB** of text at once (`copyLimit`); more is dropped whole.
  - `osc52Copy` (`src/core/osc52.ts`) decides: any selection is the one clipboard, padding
    may be left off, and bad base64 or nothing copies nothing. Never during a replay, which
    holds every copy the program ever made. Only the page does it: a pane no page holds
    copies nothing (BACKLOG.md).
- **Looks:** `terminalLook`'s font, size and colours, Night's or Day's as
  `prefers-color-scheme` says, followed live; Unicode 11 widths; 50,000 lines kept above the
  screen. WebGL draws; when its context is lost the addon is let go and xterm.js draws with
  the DOM. ⌘C copies the selection.
- **Links and paths on screen** *(step 6, commit 6)* (`src/renderer/pane-links.ts`, the
  rules in `src/core/screen-targets.ts`): as zellij's page has them from its shim. Each row
  gives one list of targets (OSC 8 links, then words that look like paths), and the
  underline, a click, the right-click menu and Open File take theirs from it. A row's words
  go to main naming their pane, and a relative one is tried in that pane's folder first
  (`PaneSpot.pane`, `foldersAt`), wherever the page draws it. Plain web addresses are
  underlined too. A click opens what is under it, files in the viewer and links in the
  browser, 250 ms later unless it was a double-click's first (`clickOpens`); ⇧-click at
  once; ⌘-click at once and never the program's. A right-click or ⌃-click on a file gives
  the app's menu for it; on anything else, and on a word that turns out not to be a file, it
  is the program's. xterm.js's own activation of a link does nothing, so nothing opens
  twice. The shim keeps its own copy of the rules until step 9 takes it: `test/shims`
  checks that both find the same targets, and open the same links, on the same rows.
- **Hover previews and the link hint** *(step 6, commit 6b)* (`src/renderer/pane-preview.ts`,
  when in `src/core/hover-rest.ts`, the card's place in `cardPlace`): as zellij's page has
  them. A file the pointer rests on shows what it holds (main's `preview`, as zellij's page
  asks it) in a card under its row, or over it where there is no room, as View ▸ Hover
  Previews says: after 500 ms still (3 px of moving don't count), and not within 600 ms of a
  key, a click or a scroll, nor over a selection; only while ⌥ is held; or never. ⌥ shows
  one at once. Moving off the word, a key, a click or a scroll hides it, and so does the
  word changing under it. A pane hidden (another tab shown) or let go takes its card and its
  link's hint with it, and ⌥ shows nothing of it: its terminal no longer draws, so the
  page is told (`PagePreviews.gone`). Main sets the mode with the script it runs on zellij's pages
  (`modeScript`); the page starts from the bridge's. A card from main is checked before it
  is drawn (`previewCardOf`), a picture only as main's PNG. A web address or an OSC 8 link
  shows what a click opens by the pointer (`linkHint`). The shim keeps its own copy of the
  timing until step 9; nothing compares the two.
- **Size.** The page measures only once it is laid out (after `load`), and never says a size
  under 10 columns or 3 rows: a pane attached at a page's first, unlaid-out measure (2×1)
  has its shell redraw for it. The margin is the area's padding, which the measure takes
  off.
- **A pane that ends.** Its last output stays, and a line under its terminal says "Ended." or
  "Ended with status 3.", and that Return closes it. The terminal shrinks to leave the line
  room rather than be covered. Main keeps the ends (`PageEnds`, `src/core/pane-page.ts`):
  - **The session's only pane:** one that ended with 0 is let go at once by the session's
    channel, as below. One that ended otherwise is let go once its end is on screen in the
    view being shown: the page says what it has drawn and then `endShown`, and main tells the
    feed (`seen`), which tells hold (`k`) when the output up to the end is drawn. Either way
    hold lets the pane go, the session ends with it, and the row becomes a folder to start in
    again. The view stays until Return, which drops it (`Store.terminalEnded`). Resume does
    the second for a hold session whose program ended otherwise while the app was away: it
    opens the view, which shows the end and lets it go. The page is never told a layout with
    no pane left (`layoutTold`), so the end stays on it.
  - Once another pane comes (an agent's tab, another Mac's split), an ended pane that was the
    only one is one among others: Return lets it go, not the view.
  - **A pane among others** that ended with 0 has gone already (the session's channel closes
    it). One that ended otherwise stays with its status until Return in it, which lets it go
    (`seen`); the layout then closes it, and its neighbour takes its space. When it is the one
    pane left, it is the session's end, as above.
  - Quit and Delete work as before.
- **No link.** While the host isn't connected, hold isn't checked yet or isn't answering, or
  the link is down, the line says why (`holdWaiting`), over whatever the terminal last
  showed. When the link is back the pane is replayed. While the pane lives the line lies
  over the terminal's foot and takes no room (`PaneView.stripOver`): a line that came and
  went at each reconnect would resize the program twice. A refusal (`refused`) is said the
  same way, for 5 s.
- **Which page a view has** is decided when it is made, from the session's holder, and a
  name not listed yet gets the page new sessions have. A view whose session is then listed
  by the other holder is let go and made again (`wrongPage`, in `TerminalPool.placed`).

## The app's headless terminals *(M7 step 5, commit 5)*

zellij kept every pane's screen on the host, and the app read it there (`dump-screen`). hold
keeps bytes, not screens, so the app keeps a terminal for every hold pane itself: an
`@xterm/headless` 6.0 terminal in main (`src/host/pane-mirror.ts`), with
`mirrorScrollback` (10,000) lines above its screen, zellij's default. Its decisions are
`src/core/pane-mirror.ts`.
- **One for every pane listed,** shown or not, made at each list (`HoldSession.panes`) while
  the connection is up, for a new tab's pane at once, and for a pane read or watched before
  the list has it. It goes with its pane or session, and with the connection (`away`); the
  next connection's list makes it again. Its feed is a `PaneFeed` with `standby`: flow
  control and replays as a page's. One whose feed gave up while the list still has its pane
  (a server that kept dropping it) isn't made again by the list until the next connect.
- **hold's protocol 2,** now 3. A server of protocol 1 would take the standby attach for a driver's
  and take the pane from the page, so the attach's new meaning is a new protocol. Protocol 3
  (step 6, commit 2) keeps `N`'s place, answers `F` and refuses a frame it doesn't know,
  where 2 dropped it. A session
  an older `bin/hold` started keeps its server, which says its protocol in the list.
- **The window** (`src/core/hold-window.ts`, ISOLATION.md). The app speaks hold's protocols
  from `oldestSpoken` to `holdProtocol`: the last release's and its own, so a session started
  before an upgrade is still shown, typed in and reported after it. Today both are 3, and
  nothing for an older protocol is written: the release that raises P keeps P − 1 (the client
  goes by the protocol the server's hello gives). A server outside the window
  (`serverStanding`) is listed with "older Tessera" or "newer Tessera" on its row: the app
  keeps no terminal for it and opens no channel to it (`notSpoken`), opening, reading or
  writing it says "Started by an older Tessera. End it, then start it again." (or "a newer"),
  and it can be ended: Kill and Delete run the app's own `hold kill`, which sends the server the
  one frame `K` and waits for it to go, so every protocol has to keep `K` as it is. Its page
  is refused at the hello.
  `test/fixtures/hold-p<k>/` holds a session recorded from hold at each protocol in the window,
  which the app's side is run against (`hold-window.test.ts`).
- **Exactly one terminal answers.** It attaches as a standby (`toHold.standby`), so hold makes
  it the pane's driver only while no page drives the pane, and gives the pane back to it when
  the page lets go. It answers only while it drives, and only past a replay (`MirrorView`,
  kept in the order xterm.js parses the output, as the page's `PaneView`): DSR 6 and what
  xterm.js answers itself, kitty's `CSI ? u` (`KittyKeys`), OSC 10, 11 and 12 with the
  app's colours (`colourAnswer`), which xterm.js answers only where it draws, and OSC 7501's
  `?` (`statusQueryAnswer`, step 7), ended as it was asked (`StatusEnds`). It never sets
  the pane's size, never takes the pane to answer, and a paused one takes nothing.
- **Not as planned:** the plan had the page's terminal or a headless one for a pane, not
  both. Here the headless terminal stays attached under a page, so nothing switches in the
  app, and hold decides who answers. The cost: a shown pane's output comes over the link
  twice (BACKLOG.md).
- **`screen`** (`tessera read`) is the headless terminal's (`screenDump`): a line a row, of
  the screen or (`full`) the scrollback too, written spaces at the ends trimmed; with `ansi`,
  each run after the SGR that draws it and a reset at the end of a line that set any. It
  waits for the replay to have been parsed, at most as long as a verb waits.
- **`watch`** reads the screen at most every `watchEveryMs` (250) while it changes, and says
  it when it differs from the last; at once when it starts. It ends `paneGone` or
  `sessionGone` (as the list says once the terminal has gone, `goneEnd`), `lost` with the
  connection, with the link (no screen comes while it is down, and `wait --quiet` would take
  that for quiet), or when the terminal gave up with its pane still listed, or `stopped`. One
  isn't begun while the link is down.
- **The verbs' modes** come from it: `keys` writes arrows as application cursor mode has
  them and, for a program that asked for kitty's first level, what the old forms can't tell
  apart as CSI u (`namedKeyBytes` with `kitty`, the same bytes the page writes); `send`
  brackets a paste when the program asked. With no live headless terminal, the page's modes.
- **The verbs write through it** when no page shows the pane, or the page is behind: it takes
  the pane, and keeps it to answer the program, where a channel of the verb's own left the
  pane with no driver.
- **A page that falls behind** lets its channel go, and the new one doesn't take the pane
  until a key is typed there: meanwhile hold gives the pane to the headless terminal, which
  answers the program.
- `@xterm/addon-serialize` is not used: what it gives is a stream to replay, with cursor
  moves, not lines. It stays for step 6, where a page could start from a headless
  terminal's screen.

## A hold session's tabs and panes *(M7 step 6: commit 1, the layout; commit 2, hold's places and `F`; commit 3, the holder keeps them)*

hold keeps a layout blob for each session; the app writes it (`src/core/pane-layout.ts`).
- **The layout is the session's; focus is each app's.** It has a version and lists tabs, each
  an id, a name ('' until named: the bar shows its place), a tree of splits whose leaves are
  hold's pane ids, each part's share, and a zoomed pane; and the last focus, as a hint for a
  page that first opens the session. Which tab and pane a window shows (`Focus`) is the
  app's own, as zellij kept a focus per client.
- **Read with care** (`readLayout`): nothing written yet; a newer form (shown flat, never
  written over); this form, checked (ids, each pane once, shares between 10⁻⁶ and 10⁶,
  nesting at most 32 deep; a split of one part is that part; a zoom or focus on a pane not
  there, or a zoom of a tab's only pane, is none; names cut to 64 characters without control
  characters); or broken, made again from the panes. `writeLayout` gives nothing over hold's
  64 KB, nor a layout of no tabs.
- **What is written is what is read.** A split's shares are kept at a mean of 1 to six places
  (`normal`) whenever they change, so none drifts out of range; no intent nests splits deeper
  than 32, or makes a tab id past 2³²−1, or keeps a zoom on a tab of one pane. A Vitest case
  runs 600 intents and reads each result back.
- **Intents** are pure functions of the layout and the app's focus (`Change`): a new tab,
  a split right or down, close, focus by direction or to the next pane, move a pane back or
  on, break a pane into its own tab, zoom, resize a border by cells as tmux does (the side
  asked, so the pane grows, else the other side), rename, a tab by its place, the next or
  previous tab. An unchanged layout is the same object, so nothing is written for it. A
  split or a resize that would leave a pane under 10×3 (`usablePane`) and smaller than it was
  is refused: a Mac whose page is smaller than the writer's may still make a small pane
  bigger. A closed pane's focus goes to the pane nearest it in the part that took its space.
- **Geometry** is the tree's: each pane's cells tile the tab (`rects`, the remainders to the
  largest fractions), and the pane next to one is the one that touches it on that side and
  shares most of its length.
- **`reconcile`** fits a layout to hold's panes: one gone goes (its space to the part before
  it), one new goes where its place says (`PanePlace`: beside a pane, right or down, or a
  tab of its own), else in a tab of its own, in the order of the ids. Every Mac does the
  same, so one that hears of another's new pane before its layout shows what the other will
  write; with no layout written, it starts from a tab for each pane placed nowhere else. A
  place that would nest too deep is a tab of its own. `reconcile` doesn't check sizes: on a
  page too small for a layout, `rects` gives panes under 10×3, even of no cells, and the page
  decides what to draw (commit 4).
- **A pane's place travels with it.** The app's `N` carries the place (`toHold.open`), hold
  keeps it in the pane's JSON, and `HoldPane.place` reads it back (`readPlace`; null for one
  it can't use), so `reconcile` has it whether the pane arrives in `n` or a later list.
- **What a pane has in front** comes from `F` (`toHold.foreground`, read by `foregrounds`):
  for a new pane's folder and a tab's name (commits 3 and 4), and step 7's agents.
- **A channel of the app's own for each session** (`SessionChannel`, `src/host/hold-sessions.ts`),
  made as the list finds the session (or a page, or `newTab` on a session just started) and
  opened again with each link: a driver that attaches no pane. It hears the panes (`S`, `n`,
  `x`, `g`) and the layout (`L`) into a `SessionLayout` (`src/core/session-layout.ts`), which
  reconciles them and keeps the app's focus: its own once set, else the layout's hint, else
  the first tab. The focus outlives the channel (`KeptFocus`): the connection made again, or
  a channel hold let go, starts the next one from it, so nobody is moved to another tab.
  One closed before hold said the session is tried three times in a row
  (`sessionChannelTries`), then not again until the next connect; one closed with
  'no session' tells the pages the session has gone.
- **Writes are a compare-and-swap on the revision.** Every change to the layout is an
  intent (`LayoutIntent`, a pure function of the layout), so a write hold refuses as stale
  is made again on the layout that comes after the refusal; one that no longer applies is
  dropped and logged. Reconciling alone writes nothing: a layout no app wrote stays unwritten
  until someone changes it. A pane this app opened is written where its place put it
  (`placed`) when the session's channel hears of it, so a Mac reading the layout later finds
  it there. A layout in a newer form than this app's (`layoutNotOurs`) is shown and never
  written.
- **A pane whose program ended with 0** is closed at once (`k`) by the session's channel,
  as zellij and tmux close a shell's pane on `exit`; also one that ended so while no app was
  looking, found as the app connects, the session's last included: its session ends, as
  tmux's does with its last shell. One that ended otherwise stays with its status until its
  end has been on screen, as in step 5; commit 4, which shows every pane of a tab, keeps it
  until Return where the session has other panes.
- **The page's intents** (`PageIntent`: the layout's intents, a split, close) are applied by
  the holder to the layout and focus the page shows (`intentDo`). A split opens a pane
  through `N` with its place beside the focused one, running the session's first pane's
  program in the folder `F` says the focused pane's program is in now, at the page's size,
  then writes it and focuses it. A split too small is refused and logged (commit 4 shows it).
  On a newer app's layout nothing is written, but a pane this app opened is still focused.
  From the page (commit 4): `focusPane` (a click) moves the app's focus alone; `resize` with
  a pane (a dragged line) resizes that pane's border and leaves the focus. A pane opened in a
  tab of its own (`newTab`) takes the tab's name (`placed`).
- **A page is fed every pane of the session** (`PageSession`, `pageStep`), each on a
  `PaneFeed` of its own: the shown tab's at their rects' size (`termSize`), first; the others
  once those are live, since each attach replays up to the pane's 4 MB, as standbys (`hide`),
  which set no size and drive a pane only while nobody does. When the link comes back every
  feed attaches again at once, those that aren't standbys first. A pane in a tab shown takes
  its pane, at its size (`show`); hidden again, it keeps the pane at the size it has and
  takes it no more. Only a pane gone from the session stops its feed; with no session's
  channel to be had, all but the one the page shows do, as in step 5. The page typed, clicked or dragged in, or
  given a ⌘ move, drives every pane it shows (`take`), so with two Macs on a session each
  pane takes the size of the one used last. A split's program starts at its size in the tab
  (`intentDo`'s `open` carries it), so its first prompt is drawn once.
- **The verbs on a session's tabs** come from the session's channel: `shownTabs`,
  `willShow`, `focus` and `focusPane` from the app's focus; `paneSpots` (the shown tab's
  panes in the page's cells, `pageSpots`) and `focusedPane` (what runs in
  front, `focusedFromForeground`) from `F` (`ForegroundAsks`, `src/core/foreground-asks.ts`).
  What `F` said is used for 3 s (`frontKeptMs`) by the spots, while it has the pane asked
  about and no pane has opened, ended or gone since; a split's folder and `focusedPane` (a
  file dropped) ask again each time, since the person may have changed folder a moment ago.
  An answer is waited for 2 s; answers, and hold's refusals while 64 wait ("busy"), are
  taken in the order asked. `terminalMove` (the ⌘ moves) is the page's intent for hold
  (`moveIntent`), on the session's page; a refusal (too small, no page yet) is said as a
  zellij move's failure is (`moveFailed`).

## A hold session's agents *(M7 step 7)*

zellij's agents come from its attention (`list-panes --json --all`, every 2 s). hold's come
from what each pane's program says of itself, as hold keeps it ("hold"), read as zellij reads
the same, so an agent is one row, with the same notices, in a session of either kind.
- **`PaneFacts`** (`src/core/hold-frames.ts`): `HoldPane.attention`, read from the pane's JSON
  in `S` and `n` (null from a server older than step 7), and from `s` (`factsOf`). The
  session's channel keeps them in `SessionLayout.panes`; an `s` tells the holder
  (`SessionLayoutOut.facts`) and updates no page.
- **`paneAttention`** (`src/core/hold-agents.ts`) resolves them as zellij's `AttentionTracker`
  does: each source a candidate; those of the past (a done or error report, a notice, the
  bell, an exit other than 0) hidden once the pane was seen after them; the most urgent of the
  rest (needs you, failed, done, working), the first of equals. The reports' candidate is the
  report of no id, raised by a part under it that is blocked or failed (`decidingReport`).
  With none, the latest report's state, as no news. It gives what `parsePanes` gives for
  zellij: `state`, `message` (the report's `msg`, else zellij's text for it; a notice's body or
  title; none for the bell, so the app says what it waits for), `kind`, `seen`, `changedAt`
  and `attentionNews`.
- **`holdAgents`**: an `AgentPane` for each pane in the app's layout whose program is an agent:
  by its latest report's `app`, else its command, its title (`agentInTitle`), or the program in
  front (Claude Code's title names its task, not itself). Its tab is the layout's (id, place,
  name); `focused` is the app's focus; the topic is its title's, then `labeled`.
- **`HoldHolder.agents`** are made again whenever a session's channel hears of its panes, its
  layout, a pane's facts or a new focus, and whenever a page opens or closes or the list
  changes: each running session's from its channel once that has said the session and the
  layout; one whose channel hasn't (the link down) keeps what it had. `agentsChanged` when they
  differ (`sameAgents`); else, for a change of what is on screen (the focus, a page), the poll
  with nothing new (`agentsPolled`), so the store clears what is now shown, as after zellij's
  poll. An `s` that changes nothing tells nothing: Claude Code turns its title's glyph ten
  times a second.
- **Seen.** `markSeen` and `focus` send `m` on the session's channel, to a server that keeps
  facts; hold notes when, and every Mac's app reads it. A needs-you from a notice or the bell
  is answered by being looked at (`AgentPane.seenAnswers`): `Attention` asks the holder to mark
  it seen when it is on screen or clicked, as it does a finish. zellij's have no
  `seenAnswers`: its terminal's view clears them, and its `mark-pane-seen` would also hide a
  blocked agent's ask.
- **Claude Code asks first.** It sends `OSC 7501 ; ?` before a DA1 and reports only to a
  terminal that answers in time. zellij answers; so do hold while no terminal drives the pane,
  and the app's terminals while they drive (`statusQueryAnswer`). Each ends its answer as the
  question ended, with BEL or ST.
- **Not yet:** zellij's other sources (output not yet seen, a pane gone quiet, a command's end
  from OSC 133), a report's `progress`, OSC 7's folder (BACKLOG.md). A session an older hold
  started has no agents until it is started again.

## The app's state *(M2: the rules are in `src/core`, the store in `src/app`)*

- **`state.json`** (`src/core/state-file.ts`), in the data folder (Profiles, "Data versions"):
  the hosts and each one's remembered folders, read with zod and written as plain JSON, two
  spaces deep, `hosts` then `folders`. Its form is 1.0's own: a change that an older build
  couldn't read raises the data version, and the guard says so.
  - A file 1.0 can't read is renamed aside ("state <date> unreadable.json") and the app says
    so.
  - It is written whole: a new file renamed over the old, one write after another.
  - 0.2's `state.json` is never read: the owner adds the hosts again.
- **Attention** (`src/core/attention.ts`): 0.2's bookkeeping of what is news, told what is on
  screen and the time. A poll's answer goes in; out come the notifications to post and take
  back, and the panes zellij should mark seen (once per state). The badge, the state shown, and
  since when, are asked of it. A notification's key is its id, so a newer one replaces it, and
  it carries the pane to jump to.
- **The store's rules** (`src/core/store-rules.ts`): the sidebar's rows and order,
  RecentSessions, the restore at launch, following a switch, neighbours, the Host menu's host,
  the palette's `host:` prefix, which file to open, going to an agent (its tab marked before
  the selection changes), ⌘T's agent and why one can't start, the settings' keys and ranges,
  and the setup prompt's file and messages.
- **The store** (`src/app/store.ts`): 0.2's AppModel. It holds the hosts (a `Host` each, in
  the saved order), the selection and history, the sessions being quit, refused or shared, the
  alert, the install waiting for an OK, the question up (one at a time: a newer one counts as
  No for a paste or download waiting on the older), the transfers, and the view settings, and
  carries out the intents of `src/core/api.ts`. Removing a host takes its questions with it. Whatever shows it subscribes to snapshots (at most one a
  tick). The settings keep the names 0.2 gave them (`settingsDefaults`).
  - Electron's pieces come in as `Platform` (`src/app/platform.ts`): each host's cookie jar,
    the terminal views (drop, reload, the look), notifications and the badge, beep,
    opening a file (Edit Shell Setup Prompt falls back to TextEdit, as 0.2's did), showing one in Finder, the clipboard (text, and a file as Finder copies
    it), a preview's picture, the Dock's downloads, the settings, the clock, fetch, a free
    port, and whether the app is in front with a window shown. The terminals' events come back as methods:
    `terminalSwitched`, `terminalEnded`, `terminalRefused`, `mayReload` (a page reloading
    itself, allowed only while its session runs), `focusChanged`, `woke` and `networkChanged`
    (each host is checked, and a failed one tries again).
  - Add Host's check of a new entry comes with its sheet in M3.
  - **The viewer** (`src/app/viewer.ts`, `store.viewer`): 0.2's FileViewer without its views.
    It holds the tabs (`viewer-tabs.ts`) and what each shows (`viewer-doc.ts`), reads through
    the tab's `Host` (`fileInfo`, `readFile`, `readFileWithin`, `listFolder`), and looks at the
    doc on screen every 2 s while the viewer is shown: a file is read again when its size or
    time changed, a folder when its list did. A read that ends after its tab went or moved on
    changes nothing. Open File, `:open`, a click on a path or a file link in a terminal and
    the path menu's Open all come to `viewer.open`. A link in a doc opens what it names on
    the doc's host; a folder's rows browse (a folder in place, a file beside the folder, which
    is kept). A removed host's tabs go. The width isn't saved, as in 0.2.
    - ⌥⌘→ ⌥⌘← (`viewer.step`), View's Next and Previous File in Folder, `:next-file` and
      `:previous-file` show the next or previous file of the shown file's folder, as Quick
      Look does; the name's menu in the bar picks one (`viewer.goTo`). They browse in the
      preview tab and never change a kept tab: from the preview tab the tab moves, from a kept
      one the file opens in the preview tab (made if there is none), and a file a kept tab
      shows is selected there. The folder is listed through the tab's host (`listFolder`), and
      the listing is kept 3 s, so a held key over ssh lists it once; one that failed isn't
      kept, and says so (the alert: "Couldn't list ~/x on server."), with nothing moved. With
      no file on screen (the viewer hidden, no tab, a folder, or a path not yet read, which may
      be a folder whatever its name) a step beeps, as at either end. A file reached from its
      folder's listing is one from the start. A held key's repeat waits until the last step's
      file has loaded, and one that would do nothing does nothing: no beep, no listing of a
      folder that just failed, no note; a press beeps or says so once. Steps pressed while a
      slow host lists the folder each go one on from where the last left the viewer. The
      decisions are `viewer-folder.ts`' and `moveTo`'s.
  - **Favourites and the order you set** are settings, `FavoriteSessions` and `SessionOrder`,
    "host-uuid\tname" lines as `RecentSessions` is, not `state.json`. A deleted session, a forgotten
    folder and a removed host leave both lists. ⌘1–9, ⌘↑↓, the palette and `tessera`'s rows
    follow the sidebar's order (`src/core/sidebar.ts`): favourites, then each host's rows in
    the order dragged, then those never placed, in 0.2's order. Moving a favourite leaves the
    ones not shown now (a host offline) where they were.
  - **Dragging** in the sidebar is plain HTML drag and drop. A row's drag carries only a type
    of its own, with no data: a terminal's page takes only files, and a drag without the type
    (a file from Finder) isn't taken for a row. The drag's state is set just after dragstart,
    since Favourites coming up then moves the row; the first mouse move after a drag clears
    it, as dragend doesn't come when the row went meanwhile. What a drop does is `dropIntents` (`src/core/sidebar.ts`): within
    Favourites `moveFavourite`, into it `favourite` at the place, within a host `moveSession`,
    a favourite back into its host's list `favourite` off and then `moveSession`, a host among
    the hosts `moveHost`; elsewhere nothing, and the drop is refused. The place is the row whose
    middle the pointer is above (`insertionIndex`).
- **The transfers panel and pastes** (`src/core/transfer-list.ts`): the list is told the time
  and says when it next changes (shown after 400 ms; gone 6 s after finishing, 15 s after
  failing; a quiet one nobody saw goes without a word). Also where a paste goes and what it,
  a copy or a download says, and sizes as `ByteCountFormatter` writes them.

## What is done, and how, counted *(asked 2026-12-07)*

The app counts how often each action is done, and how: by a key, a menu, the palette, a click
or a notification. Nothing shows the counts yet, and they never leave this Mac.

- **An action's id** (`src/core/usage.ts`) is made only from its intent's kind and its fixed
  choices: a direction, a place from 1 to 9, an agent's command, a mode. So `usage.json` never
  holds a host, a session, a folder, a path or anything typed: `terminalMove.split.right`,
  `neighbour.next`, `fontStep.+1`, `newAgentTab.codex`, `file.copyPath`. A page's intent is
  checked again as the id is made: a choice it doesn't know leaves the bare kind, and a kind it
  doesn't know is nothing.
  - One action has one id however it is done. The palette's command has its menu item's
    (`runId`; `palette.test.ts` checks every pair). The hold page's own moves have the
    Terminal menu's (`pageActionId`, checked against `moveIntent`). A sheet has what it is
    for: New Session… is `newSession`, as `:new ~/x` is.
  - Opening the palette (`palette.goTo`, `palette.commands`, `palette.newAgentTab`,
    `palette.shortcuts`) and what is then chosen in it are two actions.
- **How** (`Via`: `key`, `menu`, `context`, `mouse`, `palette`, `notification`) is said by
  the caller. The store counts an intent only when it comes with one (`dispatch(intent, via)`),
  so its own intents, the ones it runs for another, and `tessera`'s count nothing.
  - main's keys (`appKey`): `key`. A key held down counts once: Electron marks the repeats
    (`isAutoRepeat`).
  - The menu bar: `menu`, or `key` when Electron says its key equivalent did it
    (`triggeredByAccelerator`). A context menu's items: `context` (`menuVia`). A key
    equivalent held down counts each repeat macOS sends: the event in the menu's click doesn't
    say which is one. An item clicked from code (`MenuItem.click()`, the e2e) has no event,
    and counts as `menu`.
  - The window's and the corner's pages: `mouse`. The overlay's, a session or agent chosen in
    the palette: `palette` (`pageVia`). A palette command counts once as `palette`, in
    `runCommand`, not again as the intent it runs. A refused one doesn't count.
  - One act is one count. A favourite dragged back to its host's list sends two intents
    (`dropIntents`): the page sends the second with `counted` false (`AppBridge.send`).
  - A notification clicked: `notification`.
  - The hold page says how with each intent (`via` in `PageSaid`): its keys `key`; a click on a
    pane or a tab, and a line dragged (once, when let go), `mouse`. What the page does by itself
    reaches main only to be counted (`used`): scroll mode begun (`pane.scroll`) and a search
    made (`pane.search`, `pageKeyUses`). Scroll mode's `e` and `c` count as
    `pane.scrollback.edit` and `.copy`. Rename and resize count when written (`tab.rename`,
    `pane.resize`): left with Esc they did nothing.
  - The conversation page says whether Stop and Approve Once or Deny came from a key or a
    button. Start Again and a queued prompt's buttons are `mouse`. Copy (`conversation.copy`,
    `conversation.copyCode`), Branch and Edit and resend (`conversation.branch`,
    `conversation.edit`), Open in Viewer on a preview (`conversation.openPreview`) and a
    picture opened (`conversation.openPicture`) count once done, by the gesture main allowed them on: a click
    `mouse`, a Return or Space `key` (`conversationIds`). What the page does by itself reaches
    main only to be counted (`used`, `conversationUses`): ⌘F (`conversation.find`), a match
    gone to (`conversation.findMatch.next`, `.previous`: ⌘G, Return in the field, or its
    arrows; only when there is a match), Jump to the End (`conversation.jumpToEnd`), a turn
    key that moved (`conversation.turn.previous`, `.next`) and a block's Preview and Code
    (`conversation.showPreview`, `.showCode`). Its ⌥⌘→ ⌥⌘← (`fileStep`) are
    `key`, held down once, as main's keys are: main knows a repeat from the key it saw.
  - Links and paths followed by a click in a terminal, the viewer and a conversation, and the
    menu bar's own actions (Paste, Close Window, About), are counted where main does them.
- **Counted when asked, not when done.** An intent counts as the store takes it, before it
  knows how it ends: a delete that fails, Remove Host… answered Cancel, and a sheet put away
  all count. Where main can tell at once that nothing happened, it doesn't count: a hold
  page's move with no session yet or refused (`intent`), a link that goes nowhere or isn't
  allowed (`openLink`, `followAgentLink`), a queued prompt already gone or Send Now refused
  (`pageQueued`), a conversation's Copy, Branch or Edit refused or failed (no gesture, nothing
  to copy, `pageBranch`, `pageEdit`), and a palette command with a problem.
  - Two count only once done (`countedWhenDone`), in `dispatch`, by any way: a step through
    the viewer's folder (`viewerStep.next`, `.previous`) that moved, not one that beeped at
    either end, found its folder unlistable or was a held key's while the last file loaded;
    and a pick from the name's menu (`viewerSibling`, never which file) that changed the tab,
    not the file already shown. A palette command for a step leaves its count to `dispatch`.
- **Not counted:**
  - Electron's role items (Copy, Cut, Undo, Select All, Quit, Hide, Minimize, Full Screen):
    Electron gives them no click to count in.
  - Keys and clicks in zellij's own page: its prefix keys and its tab bar are zellij's.
  - What is typed in a terminal or a conversation's composer, and the prompts sent.
  - Answers to questions, an alert or overlay put away, a divider dragged, ⌘ held for the
    hints, Return on a pane that has ended.
  - The sheets' own buttons (Create, Add Host, Open): the sheet counted when it came up.
- **`usage.json`** is in the profile's data folder: `{ "version": 1, "counts": { id: { via:
  n } } }`, with the ids sorted.
  - `Usage` (`src/app/usage.ts`) reads it at start. It writes it whole (`.part`, then renamed),
    2 s after a change and at quit; quitting begins that first, before the hosts are waited
    for. Once quitting has begun, each change is written at once: main stops waiting for the
    hosts after `quitWaitMs`, and a write begun then may still be cut short.
  - A `.part` there at start is from a write cut short (one app runs per profile), and is
    removed.
  - A file of another version or shape is kept aside ("usage <date> unreadable.json") and
    counting starts again. One read only in part (a count that isn't one, an action that
    isn't an object, a key beside `version` and `counts`) is kept aside too ("usage <date>
    partly read.json"), and counting goes on from the part read. One that can't be read at
    all is left alone, and not written that run. A way of doing things this build doesn't
    know is kept as it is.
  - It isn't in `state.json`, nor in the settings.
  - It is data a later run reads back. So it goes with the data version of
    [ISOLATION.md](ISOLATION.md), part A, when that is built: into `data-v<D>/`, and into the
    schema digest. A change to the ids or the form that an older build can't read raises D.

## The window *(M3: the decisions are in `src/core`; main and the renderer carry them out)*

Main and the renderer only carry these out. Each is a module with Vitest cases, worked out
from a snapshot (`src/core/api.ts`), so the same answer reaches the menus, the overlays and the
tests:
- **`layout.ts`:** every view's bounds from the window's size and the settings: the 32 pt
  strip, the sidebar (200…420, or hidden), the terminal, the viewer beside it (the terminal
  keeps 320, the viewer 300) or filling the window, the overlay, and the transfer panel's
  corner. A terminal with less room than a few cells is hidden, never shrunk: zellij takes a
  tiny page as its size.
- **`menus.ts`:** the menu bar and every context menu as data: id, title, Electron accelerator,
  enabled, checked, and what a click does (an intent, a main action such as Paste, or an
  Electron role). ⌃⇥ is shown but caught before the menu, as in 0.2. A file's or folder's name
  in a title goes through `menuName`: a control character or a mark that turns text round
  shows as �, and a name past 60 characters loses its middle (the intent keeps the real
  name). Every label goes to Electron through `menuLabel`, which doubles "&": Chromium reads
  it as Windows' mark for an item's key, on macOS too. The name's menu (`folderMenu`) has
  checkboxes, not radio items: Electron ticks a radio group's first item when none is
  checked, as when the shown file is no longer listed.
- **`palette.ts`:** 0.2's Palette.swift: the commands as data (the store runs them through the
  `run` query), the Go to, Command and Keys modes, the scoring, ⇥ completion and its ghost,
  folder completion after `:new`, what Return does, and the texts. New: `:edit` (`:e`, as in
  vim) opens a file in the host's editor; `:open` keeps the viewer. `:fill` and `:favourite`.
  `:next-file` and `:previous-file` (`:prev-file`) step the viewer through its file's folder,
  and say so when no file is shown.
  - What the menus do, the commands do too, and a case walks the menus to keep it so: every
    item with an intent has its command, or is listed with why it has none (`palette.test.ts`).
    The Terminal menu's moves (`:next-tab`, `:previous-tab`, `:tab 3`, `:shell`, `:split right`,
    `:focus left`) come back as a `move`, which the store makes once the palette has gone: a
    move under the palette is refused, as the terminal isn't in sight. A conversation has a
    command for each agent (`:codex-chat`, `:agy-chat`), beside `:chat`. The Host menu's
    (`:install`, `:full-access`, `:setup-prompt copy` or `edit`, `:remove-host`) act on the
    host the Host menu does, and ask first where the menu does.
  - "?" (⌘/, Help ▸ Keyboard Shortcuts) lists the shortcuts by group (`shortcutGroups`:
    sessions, agents and conversations, a conversation's box, the terminal's tabs and panes,
    the ⌃Space prefix, files and the viewer, the window, the palette), each group named over
    its first row (`groupHeading`). A group's name finds the whole group (`? terminal`), by
    the start of its words, not fuzzily.
  - Left out: Go to's own (⌘K, ⇧⌘P, New Agent Tab…), Session by Place (⌘1–9 and Go to), New
    Session on a host (`:new name:~/x`), Open and Show an agent (Go to), one agent's Dismiss
    (`:seen` clears them all), and what main does itself rather than the store: Paste into
    Current Folder and Paste as Paths, Close Window, the window's and the app's own items.
- **`sheets.ts`:** Add Host's check of a new entry (the probe plus the host's own name; an
  entry whose home and hostname match another's gets a warning, since a program there could
  use both), New Session's folder field, and Open File's list of paths on screen.
- **`viewer-tabs.ts`:** VS Code's preview tab. Every open goes to the preview tab unless the
  file has a kept tab; a tab is kept by a double-click on its title, Keep Open, or browsing a
  folder in it. Closing shows the next tab; the last one hides the viewer. Filling the window
  ends when the viewer hides.
- **`viewer-folder.ts`:** the files beside the one on screen, for ⌥⌘→ ⌥⌘← and the name's menu.
  Their order is the viewer's for a folder (`sortedEntries`, here since: folders first, then by
  name as Finder sorts them), files only, hidden ones too as the folder's listing has them. A
  step stops at either end, never round; a file no longer listed steps from where it would
  be. A name picked from the menu must be a plain name in the tab's folder (`besidePath`). The
  menu holds 200 files at most: in a longer folder, those around the shown one, with how many
  are left out before and after. A press that can't step beeps, and its key's repeats do
  nothing (`cantGo`); a tab is a file once read, or when reached from its folder's listing
  (`tabFile`). `moveTo` (in `viewer-tabs.ts`): a step never changes a kept tab, so from one
  the file opens as `open` would (its kept tab, else the preview tab, made if there is none);
  the preview tab steps in its place, without its line, under a new id, as `open` gives it
  one: its page may have learned the old id, and runs until the next page loads. A kept tab
  that shows the file already is selected instead. It is only for looking: the viewer doesn't
  rename, move or delete.
- **`viewer-doc.ts`:** what a viewer tab shows and what its page may load (0.2's
  `FileViewer.Doc` and `ZMFileScheme`, as decisions).
  - A tab's files have the address `zmfile://<tab id>/<absolute path>`. The id is random, so
    an address names a tab, never a host. Only the tab on screen is answered: a tab's id can
    leave its page (a Markdown page's pictures send their origin), and a page on screen that
    learned it would otherwise get what that tab may load. So a page gets nothing of another
    tab or another host. 0.2 put the host's id there and served whichever host a page named.
  - `access()`: an HTML file (it runs its own scripts) gets itself and what is in its folder,
    which the host checks with links followed and hidden files left out (`readFileWithin`).
    Markdown, whose page's policy runs none of the file's scripts, gets files from anywhere on
    its host, as in 0.2. A picture or a PDF gets itself; code, a folder and a note get nothing.
    Markdown's files and a picture are sent with the policy `sandbox`, so one that is a page
    (opened in a frame, or in place) can't run a script that reads the host through that tab.
    A PDF isn't: Chromium's PDF viewer won't draw in a sandbox, and it is sent as a PDF only.
    A page the app wrote for a conversation's Open in Viewer is sent with the policy its
    preview has (`ownPolicy` in `src/app/viewer.ts`, `snippetPolicy`): it runs, loading nothing.
  - `docPage()`: the app's page for a doc (Markdown, code, a picture, a folder's rows as links,
    a file that isn't shown, one that couldn't be read, with Try Again). `docURL()`: an HTML
    page or a PDF is loaded as the file itself (`?v=N`), anything else as the app's page for it
    at the same address (`?page=N`), so links and pictures beside it resolve.
  - `navigation()`: a link to a file is followed by the viewer, a web or mail link goes to
    the browser, and only after a click or a key in the view; a page's own script sends the
    view nowhere. The page loading itself again is allowed. A file the viewer doesn't show
    has 0.2's Open on This Mac on its note (`?mac=1`). Main allows it only while that note is
    on screen, for its own file: a document (an HTML page's script, a Markdown link) can't
    open a file with its Mac app, which could run it outside the viewer's rules.
  - The limits (text 8 MB, a PDF or a page's file 80 MB), folders sorted folders first (in
    `viewer-folder.ts`, whose steps keep that order), types by extension, and whether an
    unknown file reads as text.
- **`editor-tab.ts`:** Open in Editor: a new tab named after the file, in its folder, given
  `$EDITOR [+N] 'path' && exit`. The editor is the host's `EDITOR`, else `VISUAL`, else `vi`,
  from a probe of its own (an interactive run of the sessions' shell), so 0.2's `tools` script
  stays byte for byte. `+N` only for editors that take it. The session is 0.2's Edit rule's.
- **`copy-text.ts`:** Copy as Plain Text: up to 8 MB (the viewer's text limit), no NUL, else
  a message. The app decodes it as the viewer decodes text (a byte that isn't UTF-8 becomes
  U+FFFD, and a BOM is left out).
- **`sidebar.ts`:** the rows' words and the order above.
- **`overlays.ts`:** when the overlay view shows (a palette, a sheet or a question is up) and
  when the corner does (a transfer has something to say), the question on top (an alert first,
  then an install's OK, then Remove Host, full access or a paste, with 0.2's words) and the
  corner's size from what its page measured.
- **`detail.ts`:** which of the detail's states the selection shows (0.2's Detail: the
  placeholder, quitting, the host's state, refused, the terminal, Start or Resume), and the
  window's title. Only the terminal state shows a terminal view.
- **`window-frame.ts`:** where the window opens (`openingFrame`): the saved frame while its top
  is on a screen's work area; else 1280×800 (or less) centred. Kept as `WindowFrame` in the
  settings.

**Main** (`src/main`):
- **`index.ts`:** the profile from the environment (`chooseProfile`: `TESSERA_PROFILE=test`
  with `TESSERA_TEST_ROOT` and `TESSERA_TEST_PORT`, else dev unpackaged and standard
  packaged). The standard profile runs only in a packaged build with its bundle id,
  `local.tessera` (read from its Info.plist), so neither an unpackaged run nor a test build
  meets the user's sessions. Until zellij goes it doesn't start while 0.2 runs, since both
  would run zellij's web server on port 8082 (`standardConflict`: a process whose executable
  is `ZellijManager`; only this user's processes; ps failing refuses too), nor while anything
  answers on its own `mac.sock`. The other way round isn't covered: 0.2 started while 1.0
  runs stops 1.0's web server (ISOLATION.md's clean-up has the owner quit 0.2 for good).
  A refusal shows a dialog in a packaged build, even before
  `ready`. A packaged build's `build-info.json` gives About and the "Written by" stamp 0.2's
  form, "Tessera 1.0.0 (build 412, 1a2b3c4)", with the profile after it when it isn't the
  standard one. The profile's folders become Chromium's userData, logs and temp, and the single-instance lock
  follows userData. Quitting waits for `store.shutdown()` (tokens revoked, tunnels closed) at
  most 4 s. Sleep and the network come to the store as 0.2 heard them: `resume`, and the
  network coming back (`net.isOnline`, looked at every 5 s, since Electron has no event).
- **`platform.ts`:** the store's `Platform`. Each host's cookies are its partition's
  (`hostPartition`). A notification's click shows the window and goes to its agent
  (`notificationClicked`). In the test profile the clipboard, notifications, the badge, beeps,
  opened and revealed files and the Dock's downloads are recorded instead
  (`tesseraTest.recorded`), and Copy “name” writes the test's own pasteboard
  (`zm-test-<port>`), through JXA (`src/app/pasteboard.ts`). An unsigned build's notification
  fails, which is logged.
- **Settings** (`src/app/file-settings.ts`, `src/core/settings-file.ts`): every profile's are
  `settings.json` in its data folder, read at the first use and written whole a moment after a
  change and at quit. `settingsKeys` names each key and its kind: a key not in it is refused,
  and a value of another kind in the file is dropped when read. A file that can't be read is
  set aside. Nothing is in UserDefaults, and 0.2's settings are never read.
- **`window.ts`:** the window (hidden title bar, at least 760×440) and its page. ⌘W and the
  red button only hide it. Views are placed from `layout()` on every resize and snapshot. Main
  keeps which view should have focus and gives it back when the window becomes key (step 0),
  and which view had it last, for a click in the sidebar. Focus goes back only to a view still
  on screen: switched to a session that isn't running, its terminal is hidden, and the
  window's page takes the keys instead. While the overlay is up it keeps focus: whatever else
  gets it (the window's page can, as the window becomes key) gives it back (`keepModal`). A view that
  wants it then (a terminal that loaded, one switched to from the palette) gets it when the
  overlay goes (`setModal`).
- **`ipc.ts`:** the app's pages (the window's, the overlay's and the corner's; one bundle, told
  which it is by `hello`) get numbered snapshots and send intents and requests
  (`src/core/app-page.ts`). They also ask the store questions with answers (`Query`: a palette
  command, a folder's folders, New Session, the paths on screen, Open File, Add Host's check),
  on an invoke channel; the store runs a palette command through `paletteRun` and, once it is
  done, takes the palette away (a sheet's action takes its sheet away). Main answers only its own pages, by `event.sender`: a terminal or
  viewer page has no preload that reaches these channels, and is never answered on them.
- **`terminals.ts`:** 0.2's TerminalPool. One `WebContentsView` per open session, in its host's
  partition, with the terminal preload; hidden views stay live and keep receiving. A hold
  session's view is the same with the app's own page in it ("The app's own terminal page");
  what follows is zellij's.
  - The view is made when the detail first shows that session's terminal. It loads only at a
    real size (`usableTerminal`) and only while its host is ready with a tunnel port, and is
    shown once its page has finished loading. A load that fails (no web server) stays hidden
    until the host connects again, as in 0.2. Every view keeps the terminal's last place, so a
    hidden one is never shrunk, and the viewer filling the window hides them all.
  - Navigation (`navigation()`): `will-navigate` keeps the view where it is when the web
    client's picker asks for another session (that one opens beside it) or the page tries to
    leave; cancelling there leaves the page as it was, where cancelling a request would put
    Chromium's error page in its place. Reloads, which `will-navigate` doesn't see, are decided
    in the partition's `onBeforeRequest`, which waits for `mayReload`. A crashed page reloads
    through the same check. Permission requests in a host's partition are refused.
  - Quit and Delete: the view's page is destroyed first (`drop`, at most 3 s; `close` only
    starts that), and the row stays "Quitting…" until zellij no longer lists the session as
    running (`ZellijHolder.untilEnded`, at most 5 s), which it does for a moment after `kill-session`
    returns. Otherwise the detail shows the terminal again, and its page connecting makes
    zellij's web server start the session again: CI caught that in about half the runs of
    Quit Session right after Turn On Sharing.
  - What the page sends (`terminalMessage`, `pathRequest`, `previewRequest`) is taken from the
    main frame of a view of the pool only, and tied to that view's host and session: a hover
    preview is always of the view's own host (`store.preview`), none while it isn't connected. Links go to the browser
    (logged with where they came from) or, for `file:`, to the viewer.
  - Retiring a view closes its page (`webContents.close()`), so it lets go of its session.
  - Live resizes of the window (`will-resize` to `resized`, with a safety timeout) and divider
    drags hold zellij's resizes, so it gets the final size once.
  - ⌘V (`pasteFromClipboard`) reads the pasteboard through `src/app/pasteboard.ts`: files or a
    picture go to the store's paste (0.2's TerminalPaste), text goes to the page's own paste.
    The test profile reads a pasteboard of its own (`Launch.pasteboard`) and pastes its text
    into the page, so a test never reads the person's clipboard.
  - Files dragged from Finder are taken by the preload, in its own world, before the page's
    handlers: it sends their paths (`webUtils.getPathForFile`) on a channel the page can't
    reach, and only for trusted events, so the page can't make up a drop.
  - `sharingGrid()`: Turn On Sharing's columns and rows, from the terminal's place and the cell
    size the page last reported.
- **`viewer.ts`:** the viewer's content, one `WebContentsView` under the overlays, in the
  partition `zm-viewer` with no preload, at the layout's `viewerContent`. It shows the doc on
  screen (`store.viewer.current()`) whenever that is another one or was read again; the same
  file read again keeps its scroll place, a new line jumps there.
  - `zmfile:` is registered before `ready` (standard, secure, fetch, stream) and handled in that
    partition only, by `store.viewer.serve()`. The app's pages get their policy as a header too,
    and everything `nosniff`, so a file is only ever the type its name says. What isn't
    allowed, or isn't there, is a 404.
  - `will-navigate` and `window.open` go through `navigation()`. A click or a key counts for
    a second (`input-event`), and not the click that opened the page. Permission requests are
    refused. A right-click on a link to a file (a folder's row) shows the path's menu, for
    the tab's own host and session.
  - Filling the window: the terminals' views are hidden (`layout.terminal` is null), keeping
    their bounds; the viewer's view takes the keys, so Esc reaches `keys.ts`, and gives them
    back to the view that last had them (a click on Fill Window focuses the window's page,
    which isn't one).
  - One view for all tabs: showing another tab loads its doc again, as 0.2's view was made
    again. An HTML page runs only while its tab is the current one: with no tab left (closed,
    or its host removed) the view loads `about:blank`. Hidden, the page stays as it was.
  - A page that crashes is loaded again once; when the same load crashes again its tab says
    so (`store.viewer.crashed`), and Try Again reads it once more.
- **`overlays.ts`:** two views of the app's page above the terminals (which go in beneath
  them): the overlay, as big as the window, shown while `overlayShown`, and the corner, at the
  layout's corner, as big as the corner's page measured its rows. Each is hidden otherwise, so
  clicks reach what is under it. Both are transparent where they draw nothing.
- **`keys.ts`:** `before-input-event` on every page and view of the window runs `appKey`: ⌃⇥,
  ⌘=, Esc while the viewer fills the window, and ⌘ held alone for 450 ms, which shows the rows'
  ⌘1–9 hints until ⌘ comes up or the window loses focus. ⌥⌘[ ⌥⌘] (back and forward) by
  `code`, since ⌥ changes what `key` types and so what a menu's key equivalent would match.
  ⌘↓ ⌘↑ (the next and previous session) only from a terminal or the window's page, which has
  no text to edit: the window says which kind each page and view is (`eachContents`), and in
  the viewer, a conversation and the overlay they stay the cursor's. Their menu items are
  `shownOnly`. ⌥⌘→ ⌥⌘← (the viewer's next and previous file, by `code`) from the terminals, the
  window's page, the corner and the viewer, but not the overlay (the palette's and sheets'
  fields, over the viewer) or a conversation: main can't see whether the conversation's box has
  the keys, so it leaves them to the page, which asks for the step (`fileStep`) only when the
  box doesn't, and main takes that ask only for the key it saw go there (`fileStepTake`). View's
  items for them are `shownOnly` too, but Electron leaves accelerators unregistered only on
  Linux and Windows: on macOS a key a page doesn't take may still reach the item, so ⌥⌘→ in
  the composer or the palette's field may step the viewer (not checked by hand). ⌘] ⌘[ are the Session menu's own: the next and previous line under the selected
  session (`agentStep` in `src/core/sidebar.ts`), its agents' panes and its conversations in
  the sidebar's order, round from the end, from the line on screen (with agents split in one
  tab, the one last stepped to).
- **`terminal-moves.ts`** (M7 step 1): the terminal's tabs and panes on ⌘ keys, so zellij stays
  locked. `terminalMoveKey` in `appKey` takes ⇧⌘] ⇧⌘[, ⌃1–9 and ⌃⌘ arrows by `code` (⇧ and ⌥
  change what `key` types), and ⌥⌘T ⌘D ⇧⌘D by their letter, as the menu does (by `code` only
  where ⌥ changed it). Held down, a tab or pane isn't made per repeat: the repeat is dropped,
  since on macOS the menu's item would take it otherwise. The Terminal menu shows them
  (`shownOnly`). The store runs a move on the selected session only while it runs, didn't
  refuse the web client (the terminal there is someone else's) and is in sight (no overlay,
  the viewer not filling the window); a held key's repeat waits for the last move rather than
  piling up; with a conversation in front, the terminal comes back first (`moveSteps`). The
  host runs a session's moves in turn (`zellij action` once its terminal is attached,
  `moveScript`), and a new tab or pane starts in the session's folder. A move that changes the
  tab can't say which tab it shows, so none counts as shown until a poll asked after it says
  (`ShownTabs.willShowUnknown`).
- **⌃Space** (M7 step 2) is zellij's, in `config.kdl`: locked mode's ⌃Space goes to zellij's
  tmux mode, cleared of its defaults (so none of zellij's Ctrl and Alt chords is live there),
  where each key does one thing and goes back to locked; ⌃Space again writes NUL, which is
  ⌃Space to a program (one that asked for the kitty keyboard protocol gets NUL too, not
  `CSI 32;5u`). Every other key typed is bound to go back to locked, since zellij has no
  catch-all: a stray ⌃Space costs one key, and none of the keys closes anything (zellij's own
  tmux mode has x close the pane). A Ctrl or Alt chord it doesn't know waits for esc. Every way
  out of rename, scroll and resize, which it leads to, ends in locked too, also when ⌃⇧G led
  there (the test checks each against `zellij setup --dump-keybinds default`). The app takes no
  part: the page sends ⌃Space as `CSI 32;5u`, and zellij matches it.
- **Day and Night** (`appearance.ts`): the setting (`Appearance`, 1.0's own: follow macOS, Day
  or Night) is Electron's `nativeTheme.themeSource`, so every page sees `prefers-color-scheme`
  and draws itself. `velvet.css` and the viewer's `page.css` swap their variables in a
  `prefers-color-scheme: light` block; the terminal page's `bridge` gives xterm.js the look's
  Night or Day colours over the background and foreground zellij's web client sends (always
  the same two, whatever zellij's theme); `terminalExtras`' card and tip take the palette's.
  The bridge also repaints zellij's page behind the grid, which zellij's client paints only at
  boot. Main paints the window and each view with the page's background (`watchHue`), so a
  view coming up doesn't flash the other look. zellij paints its own bars and frames in its
  theme's colours (a pane's text uses xterm.js's), so each session's zellij is told as well:
  `config.kdl` names `theme_dark` (Dracula Velvet) and `theme_light` (Alucard Velvet) and pins
  neither, and zellij draws the dark one until told. The store runs `zellij action
  set-dark-theme` or `set-light-theme` (`themeScript`) on each session it has a terminal of
  (loaded, or moved to in zellij's session manager) once its host is ready and lists it running
  (a session resumed by its page, within a poll), and again on each change of look;
  `SessionThemes` and `themeState` decide which are due. The theme is the session's: a client
  that attaches later draws it too. One session's calls go in turn. A failed call is made
  again when the host next changes or lists, three times a look. A session that stops, or
  whose host goes, is told again once it is back, since it starts again in Night; one whose
  terminal goes is forgotten. One started with a config that pins `theme` (0.2's, or 1.0's
  before) refuses until its config file changes: zellij reloads it live, and the app writes it
  on every connect. A
  host whose zellij is older than the app's (0.46.1, where this was checked; zellij took
  `theme_dark` in 0.44.2) gets 0.2's `theme "dracula-velvet"` instead (`nightOnlyConfig`) and
  isn't told: its bars stay Night. The palettes are in `appearance.ts`; a test holds the CSS's
  colours of the same roles, the terminal's background and text and `config.kdl`'s to them,
  and the terminal's 16 ANSI colours to `config.kdl`'s.
- **`menu.ts`:** the menu bar and the context menus from `menus.ts`. The menu bar is built again
  only when its data changes, so a checkbox's click puts back the tick Electron flipped: Full
  Access asks first, and stays unticked until it is given. A click dispatches the item's intent or runs main's own action
  (About, Close Window, the three pastes: ⌘V into a terminal goes to the pool, anywhere else
  it is the page's paste). The window's page asks for a context menu by name (`ContextMenu`
  in `app-page.ts`); a path's menu comes from the pool, with the terminal's own host and
  session. The viewer's name menu (`showFolder`) waits for the store to list the tab's folder,
  and shows only if the viewer still shows that tab with nothing over it (`folderMenuShows`):
  a slow host's list doesn't come up over another file, a hidden viewer or the palette. In the test profile context menus are kept, not shown (`Menus.lastContext`), and a
  test clicks an item by id (`Menus.click`).
- The window's focus, hiding and minimizing reach the store (`focusChanged`), which counts
  again the clients of a refused session that is showing.

**The renderer** (`src/renderer`): React, reading snapshots and sending intents. Velvet's
colours are CSS variables (`velvet.css`), Night's and, under `prefers-color-scheme: light`,
Day's. The window's page draws the strip (room for the
window's buttons, a drag region whose double click zooms), the sidebar and its divider (a drag
holds the terminals' resizes, as 0.2's did), and the detail's states, at the same `layout()`
main places the views at. `Sidebar.tsx` draws the inbox, Favourites, and each host's section
with its sessions and agents, and the drags among them (a line where a drop lands; Favourites
comes up during a session's drag); `Detail.tsx` the host's panels (connecting, can't reach, zellij
missing with Install) and the refused panel (Turn On Sharing, the steps by hand, Copy, Try
Again). `OverlayPage.tsx` is the overlay's page: a dimmed window with the palette (0.2's
CommandPalette: the mode chip, the line with its ghost, the rows, the keys), New Session, Add
Host or Open File, and the question on top of any of them (Return answers its first button,
Esc the other). Their decisions are `palette.ts`', `sheets.ts`' and `overlays.ts`'; what needs a
host is a query. `CornerPage.tsx` is the corner's: the transfer rows, measured with a
`ResizeObserver` and sent to main as the corner's size. `Viewer.tsx` is the viewer's chrome,
at the layout's `viewer`: the tabs (the preview tab's name in italics; a double-click on it
keeps it, a right-click asks for its menu), the bar with the path and host, Reload, Fill Window
(also a double-click on the tab bar), ⋯ and Hide, and the divider, whose drag holds the
terminals' resizes. A file's name in the bar is a button (`folderMenu`, a request): main lists
its folder through the host, then shows its files as a menu under the name, the shown one
checked. The folder before the name gives way first when the bar is narrow. Filling the window it covers the sidebar, and leaves room for the window's
buttons. Edit is shown for a file, not a folder. `demo.html` is the same pages with
0.2's demo data and a fake backend that answers the queries (`src/renderer/demo`;
`?page=overlay` or `corner`), for tests and pictures with no app behind it.

## `tessera` *(M2; its verbs for conversations, M5 step 7)*

- **The command server** (`src/host/command-server.ts`): HTTP over unix sockets, one request a
  connection, in just enough HTTP for curl. One listener per caller: `sockets/mac.sock` for
  This Mac's `tessera`, and `sockets/hosts/<via>.sock` for each ssh host (folders 0700, sockets
  0600; a stale socket is taken over).
  - The store listens on mac.sock and every host's socket before any host connects, and writes
    This Mac's `bin/tessera` at start, even with no This Mac in the hosts. A host added later
    gets its listener when it is added; its forward waits for it.
  - A request must arrive whole within 15 s. At most 8 are answered at once per socket; more
    are turned away ("Too many tessera commands at once from here").
  - It notices a caller that leaves (Ctrl-C during `wait`). When a socket closes (the host is
    removed, or the app quits), requests under way are told and get 2 s to answer, so quitting
    never waits on a `wait`.
- **The forward.** Once a host is ready, its socket on the host (`sockets/<via>.sock`, readied
  with `prepareSocket`, since sshd won't bind over a stale one) is forwarded over the master to
  its socket on the Mac (`-O forward -R`). Every connect starts a new master, so there is no old
  forward to cancel. A failure is only logged in commands.log: the host works without it.
  Removing a host closes its Mac socket first, then its master, which ends the forward. sshd
  leaves the socket file behind, so the host removes it as it stops, at removal and at quit
  (AGENTS.md rule 5).
- **CLIRunner** (`src/app/cli-runner.ts`): 0.2's, with the scope. Problems are answered, not
  shown; only `go`, `open` and `--go` change what is on screen. `tessera context` now says
  which hosts this `tessera` reaches (`access`).
- **Where it was typed** (M7 step 7's second part). The script posts two pairs of names: zellij's
  (`ZELLIJ_SESSION_NAME`, `ZELLIJ_PANE_ID`) and hold's (`TESSERA_SESSION`, `TESSERA_PANE`), each
  empty outside its kind of pane. `ranIn` (`src/core/cli.ts`) picks one. A pair counts
  when its session runs now, in its own holder, on the caller's host (`Host.live`): a program
  keeps the names it started with, so a pair may name a session that has ended (a closed row)
  or one the other holder has since. hold's pair when it counts; else zellij's when that
  counts; else hold's when posted, so the answer names it. With both counting it is hold's:
  its names are Tessera's own, while zellij's may be those of a zellij the person started
  inside a hold pane. The pair's session is the place a command ran (`place`): `.`, `#N`, a
  target left out, and `tab` or `agent` with no `--in` go by it. Only `context` uses the
  pair's pane. Past that, a verb reaches a hold session as any other: the host gives the session's
  holder (`Host.holderOf`), and the "name a pane" hint counts from the holder's first pane
  (`firstPane`: 0 in zellij, 1 in hold).
- **commands.log** has a line per command, as 0.2 writes it (`commandNote`), naming the caller
  by its socket. When the request posted another via, that is added, quoted, since a program
  on a host can post anything.
- **Each host's `tessera` reaches only that host** unless the user gives it full access
  (`src/core/scope.ts`). This Mac's reaches every host.
  - The caller is known by the socket the request came in on (`callerFor`), never by what it
    says. A socket that is no host's is refused, and so is one two hosts' ids would share (a
    hand-edited `state.json`).
  - Every argument is checked before anything runs (`checkScope`), and lists (`sessions`,
    `agents`, `seen` with no target) cover only the hosts the caller may see. A `wait` checks
    again every half second, and a `watch` before each screen, so taking full access away or
    removing the host ends them.
  - Every ssh Tessera runs has `ForwardAgent=no`: with `ForwardAgent yes` in the user's ssh
    config, a program in a pane could use this Mac's keys to reach other machines.
  - A host's caller is given only its own host and sessions, so a match, an "any of" list or an
    absolute path never involves another host, and `open` and `new` never fall back to one.
  - A `word:` in front that isn't the caller's own host is refused with the same words whether
    or not such a host exists ("Not allowed from gpu. Give it full access in Tessera to reach
    other hosts."). A line and column (`notes.md:12`) isn't a host.
  - `namedBy` lists every argument of every command that names a session, pane or file, and the
    switch over commands is exhaustive, so a new command can't skip the check.
- **Pane verbs on the pty itself** (`src/core/pane-keys.ts`, `pane-watch.ts`, `ZellijHolder.keys`,
  `typeText`, `writeBytes`, `watch`), each on zellij's own actions with the pane's id, so they
  work with no client attached:
  - `keys`: named keys through `send-keys`, checked against what zellij 0.46.1 takes. zellij
    writes them as a legacy program reads them, also to a kitty one (BACKLOG.md).
  - `type`: characters through `write-chars`, not pasted, no Return.
  - `write`: bytes through `write`, in pieces of 4096. The script posts stdin as a form field
    like any other, and the server percent-decodes it a second time as bytes (`formBytes`),
    since the text decoding would mangle what isn't UTF-8.
  - `read --full --ansi`: `dump-screen` with the same flags.
  - `watch`: a loop on the host (`watchScript`) polls `dump-screen` every 0.5 s and sends a
    screen only when it changed, framed as `ZMS <bytes>`. It runs in an ssh session of its own
    (a process of its own on This Mac) and counts in the host's session budget, at most 3 a
    host. It ends when the pane goes (zellij then writes no file at all; an empty screen is an
    empty file) or the session does. It writes `ZMT` each round, so over ssh it learns within
    half a second that its watch was stopped: a command with no tty is told only when a write
    fails. zellij's `subscribe` pushes changes only while a client is drawing (TESTING.md).
  - `wait --quiet N` and `--match TEXT` read the same loop and count against the same 3. TEXT
    is plain text, and a line already on screen counts.
- **Conversations** (M5 step 7). An agent tab's id is its session's with `@codex-N` or `@agy-N`
  (`gpu:~/a@codex-1`: `targetID`, `splitTabId`; the number is the session's, shared by both
  agents), unless a session's own folder is named so:
  then the id is that session's, as `sessions` prints it (`resolveTarget`). A conversation
  needs its host, not its session, so all of these work while the session isn't running.
  - `agents` lists them after their session's panes (`--json` too, `agent: "codex"` or
    `"agy"`), and `--waiting` those asking.
  - `read` prints one as Markdown (`conversationMarkdown`), each question waiting with its KEY, or
    `--json`; `--lines`, `--full` and `--ansi` are for panes, and `--json` for conversations.
  - `send` sends a prompt, or puts it in the tab's queue while a turn runs, as the composer
    does; `--now` doesn't wait (`sendNow`: Codex steers, and a turn it can't steer refuses
    the prompt, which isn't queued; Antigravity's turn is stopped and it goes after); `-` reads stdin; `--no-enter` is for panes; nothing to send is refused; `wait` waits until its turn ends or it needs the
    person, counting from its history once that is in, so an old turn brought back isn't one
    that just ended. On a conversation that is over (its agy went and can't open it again)
    `wait` fails at once with what the tab says, and when it times out it names the state
    `agents` gives the tab; `go` shows it in place of the terminal; `seen` marks it looked at.
  - `approve ID KEY` and `deny ID KEY` answer a question by its key, so an answer never
    reaches one asked since ("That question isn't waiting any more."). From a host's
    `tessera` only with full access (`answerNeedsFull` in `checkScope`): an agent there
    answering its own questions would make them no question at all. `interrupt ID` stops its
    turn.
  - `new --agent codex FOLDER` adds a conversation to the folder's row, on a host that is
    connected, starts no session, and prints its id (`--go` shows it).
  - A pane's verbs (`keys`, `type`, `write`, `watch`) refuse one ("is a conversation, not a
    pane"), and `quit`, `delete` and `tab --in` take only a session.
- **Streamed answers** (`watch`). A request is checked, and its watch started, before anything
  streams, so a problem is answered as any other: on stderr, exit 1, 2 or 124. Then:
  - The answer is a 200 with no length. Its body starts with `ZMSTREAM`, each line of it starts
    with `|`, so no screen can pass for the end, and it ends with `ZMEND <status> <message>`.
    `ZMTICK` comes every second, only when nothing waits to be sent.
  - The script runs `curl -N` into a `stream` function that prints the lines as they come and
    exits with the end's status. No end means the connection broke: exit 1. It needs nothing
    newer than the curl and sh it used before (no `pipefail`).
  - Ctrl-C ends curl, and the server sees the caller go. Only a write can find that a pipe's
    reader has gone, and a tick can't be printed, so `watch … | head -1` ends at the pane's next
    change; curl then notices at the next tick. The help says so, and points to `wait --match`.
  - commands.log writes the line as the stream ends: `→ 200, then exit 0: <message>`.

## The build *(M4)*

`scripts/build.sh` builds, installs and rolls back as 0.2's `build.sh` did, with 1.0's own
bundle id and keep folder. It installs to `/Applications/Tessera.app`, which is where 0.2 is:
the first install moves 0.2 to the keep folder, and a rollback then brings it back.
- **Build:** `electron-vite build`, then electron-builder (`electron-builder.json`, `--mac
  --dir`): bundle id `local.tessera`, executable Tessera, 0.2's icon, Electron from
  `node_modules` (no download, no rebuild), node-pty unpacked from the asar. The version (from
  `VERSION`, which `package.json` follows), the build number (commits on the branch) and the
  commit (with `-dirty`) go into the Info.plist (`CFBundleShortVersionString`,
  `CFBundleVersion`, `TesseraCommit`) and `Contents/Resources/build-info.json`. They reach
  electron-builder in a config written for the build (`scripts/builder-config.mjs`, to
  `out/electron-builder.json`), not as `-c.x=y`, whose parser takes 1.10 for 1.1. It signs
  last, ad hoc (no hardened runtime, so its default entitlements do nothing). An afterPack hook
  takes out Electron's `default_app.asar` before it signs. `dist/Tessera.app`.
  - **hold** (M7 step 5): after `electron-vite build`, `scripts/hold.sh` builds hold's four
    binaries and their manifest into `out/hold` (it needs Go, and downloads nothing), and
    `extraResources` puts the folder in `Contents/Resources/hold`, before signing, so the
    app's signature covers them. An app without them would look whole, so `build.sh` stops
    with why: before anything is built when there is no `go`, before electron-builder when
    `out/hold/manifest.json` isn't there, and before installing any app (one given by
    `TESSERA_BUILT` too) whose Resources have no manifest.
- **`--install`:** copies the new app in beside the installed one (`Tessera.app.new`), quits the
  installed app (by the bundle id it has, which is 0.2's the first time; only when its process runs; ended after 10 s, then
  waited for), moves it to
  `~/Library/Application Support/Tessera/Previous/Tessera.app`, moves the new one into
  place, and opens it again if it was running. The app kept before goes only once the new one
  is in place. A step that fails puts back what it moved and opens the app again; what it
  couldn't put back (`swap.app`, `old.app` in the keep folder) is named, and the next run
  stops until it is dealt with. **`--rollback`** swaps the two, the same way. Any other
  argument is refused.
- **For the tests:** `TESSERA_BUNDLE_ID` and `TESSERA_DIST` build with another bundle id
  elsewhere (`npm run e2e:packaged`: `local.tessera.test` in `dist/test`);
  `TESSERA_APPLICATIONS`, `TESSERA_KEEP` and `TESSERA_BUILT` install a stand-in into
  temporary folders (`TESSERA_APPLICATIONS` and `TESSERA_KEEP` go together). Only an app
  whose Info.plist says `local.tessera` is installed in `/Applications`, and a build
  with another `TESSERA_BUNDLE_ID` is refused there too.

`scripts/release.sh`, as 0.2's: from a clean `main` with the version's CHANGELOG section, the
four suites that run on a Mac, `build.sh --install`, and the tag.

## Agent tabs *(M5)*

A conversation with Codex or agy that the app draws itself, in a tab of its own beside a
session's panes ([M5-PLAN.md](M5-PLAN.md)).
- **The conversation** (`src/core/conversation.ts`) is the same for both agents: turns of items
  (the user's message, the agent's text, reasoning, a command and its output, a file change, a
  tool call, the plan, a note), each turn's state (running, done, interrupted, failed, cut off),
  and the questions waiting on the user, each with the answers to send for Approve (once) and
  Deny. Events change it: a turn started or ended, an item started or completed, text streamed
  onto an item, a question asked or resolved, the agent's record after a resume, a turn
  dropped from the record (`rolledBack`: it and the turns after it, with what waited on them),
  and the connection dropped (the running turn cut off, what waited lost, with a note saying
  so).
  - Only a turn's start (or a note) makes a turn; anything else for a turn the app doesn't have
    is dropped, so a late event can't bring back a turn left out for the limits. A turn that
    ends done settles what never said it finished; one that ends otherwise fails it.
  - A question's key is its JSON-RPC id in the connection's own scope (`a1b2c3-n0`): app-server
    numbers its requests from 0 each time it starts, so an answer meant for one connection's
    question never reaches another's.
  - Limits, counted: 2,000 items and 16 MB of text in all (the oldest items go, a turn with its
    last one, never the newest item), and 4 MB an item (past it, the start goes down to 3 MB,
    so streaming onto a long item doesn't copy it each time).
  - Pictures (`Picture`): a prompt's images, and a tool's (an image it looked at or made, a
    tool's image content), as a file on the host, data, or a web address
    (`conversation-pictures.ts`; Codex's `localImage` and `image` inputs, `imageView`,
    `imageGeneration` by its saved file else its data, an MCP tool's `image` content, a dynamic
    tool's `inputImage`). Data counts in the 16 MB as text; past 4 MB of base64 (about 3 MB of
    image) only its size is kept, and 20 pictures an item. A prompt's images were `[image]` in
    its text before. agy's are not read yet (BACKLOG.md).
  - The app's own notes (a connection lost, a request it couldn't answer) are marked as its, with
    ids from a count that never goes down; the agent's notes (Codex's "compacted") are its items.
- **A resume** merges the agent's record with what the app saw by turn id, since Codex's item
  ids change between a live turn and its record.
  - A turn the app saw keeps its items (the record has no commands) and takes the record's
    state; one the app saw running that the record calls interrupted was cut off, and one the
    record calls running still runs. A turn the app has nothing of the agent's in takes the
    record's items, before the app's notes.
  - The record is taken from after the last turn the app left out whole for the limits, so
    those stay out. Turns the record lacks keep their place.
- **A reload** (`reloaded`, `reloadTurns`) is agy's way: the agent replays a session's history,
  and that takes the place of what the app had. A replay has no turn ids to match by and
  doesn't say how a turn ended, so every turn in it reads as done.
  - Only how the last turn ended, and what the app said in it, is the app's to keep. The
    record's last turn takes the app's last turn's state, its error and the app's notes if it
    opens with the same prompt; when the record doesn't have that turn and it didn't end done
    (cut off, stopped, failed), it stays after the record as the app saw it. So a turn cut off
    by a drop still says so, and offers its prompt again.
  - An empty record (an agent that loads a session and replays nothing) takes nothing's
    place: what the app saw stays, with nothing left running.
  - The app's notes in earlier turns, and how those ended, go with what the app had.
- **Codex** (`codex-events.ts`): app-server's v2 notifications, its requests that wait on the
  user, and a thread's turns.
  - The requests: a command (with the host it asks to reach, when it does), a file change (with
    the folder it asks to write in), more access (each thing asked: network, each path to read
    or write). Approve is `accept`, or the network and file access asked for, for this turn
    only; Deny is `decline`, or none.
  - Every other request (tool calls, questions, MCP elicitations, sign-in, the v1 approvals) is
    answered with an error, and the tab says so. `initialize` asks for no experimental methods
    and no attestation.
  - An error Codex will try again is a note; one it won't ends the turn, which carries it.
  - A command's `commandActions`, when every one reads a file, lists a folder or searches,
    are kept as its `looks` (M6), at most 50, each name held to 500 characters: a read by its
    path, a listing by its path and a search by its query (none, no name). One `unknown`, or
    none, and it is a command only.
  - The turn's whole diff (`turn/diff/updated`, git's form, sent again whole with each change
    in the turn) is one item of the turn's, `diff-<turn>`, split by file each time
    (`splitDiff`: a hunk's lines taken by its counts, so a removed line reading "--- a/x"
    stays in it, but never past a "diff --git" line; git's quoted names unquoted). It isn't
    drawn in its place, only at the turn's end. It goes to the page with each change, as the
    item it replaces, and counts in the conversation's limit beside the file changes, so a
    turn's changes count about twice there.
- **agy** (`acp-events.ts`): the Agent Client Protocol, version 1, built against
  agentclientprotocol.com and a stand-in, not yet a real agy. ACP gives no turn ids and no
  message ids the app can count on, so the app makes them, and what that takes is kept per
  session (`AcpSession`): the turn updates belong to, the message being written, the tool calls
  as known so far, whether it is being stopped or held for a stopped prompt's answer, and the
  permissions waiting on the user.
  Every decision is a function over that session here, with its cases in Vitest: what a
  prompt, an update, a request, Stop, the prompt's answer and a closed tab each change, show
  and answer (`acpSend`, `acpUpdate`, `acpRequest`, `acpCancel`, `acpUnstopped`, `acpPromptAnswered`,
  `acpTurnEnd`, `acpForget`, `acpLoad`, `acpLoadFailed`, `acpNewId`, `acpFailure`). The client only keeps the sessions, sends
  what they say and runs the clocks.
  - A turn is a `session/prompt` until its answer. The prompt starts it with the user's words
    in it; said back by the agent in the turn, they are dropped (only a replay brings them).
    `stopReason` ends it: `cancelled` is stopped; `end_turn` done; `max_tokens`,
    `max_turn_requests` and `refusal` done with a note saying which; an error answer failed,
    with its message, or with where to sign in when that is why (`-32000`, the same for a new
    session and a load).
  - A prompt while a turn runs is refused (`acpSend`), with `busy`: ACP has no way to add to a
    turn. The store's queue keeps it (Agent tabs, below), shown, and through a drop.
  - `session/update`s: chunks of one kind (the user's, the agent's, its thoughts) join into one
    message until another kind of update comes, or the chunk's `messageId` changes; then the
    message is done. A tool call is a file change when its content has diffs, a command when
    its kind is `execute` (what its `rawInput.command` says, else its title), else a tool with
    its title, the places it names and its input. A tool of kind `read`, `search` or `fetch`
    only looks (M6), as the agent says (one that changes a file says so with its diffs and is
    a file change): a read named by its first place, without a line, else its title; a search
    by its input's `query` or `pattern`, else its title; a fetch by its input's `url`, which
    says where it went, else its title (a leading "Read", "Search" or "Fetch" taken off a
    title). An update gives only what changed, so each
    call's title, kind, input and places are kept as merged so far (200 at once, each held to
    a length, forgotten at the next prompt). Its text and diffs are not kept there: they are
    its item's, under the conversation's limits, and an update without content leaves them as
    the item has them. A tool call's item id is the agent's id under `tool:`, so it can never
    be an id the app makes (a prompt's, a message's, a plan's, a note's). A `plan` replaces
    the turn's plan. Other updates (modes, commands, usage) are passed over.
  - A diff's old and new text become one hunk (`acpDiff`): from the first line that differs to
    the last, with three around. One pass over each text, whatever an agent sends; not the
    smallest diff.
  - What isn't text (an image, audio, a resource) is named, never shown. Ids and titles are
    held to a length; an item's text to the model's limits.
  - Between turns only a tool call's late update is taken, into the turn that ended last and
    never left running; anything else, and everything before the first turn, is dropped.
  - `session/request_permission`: the tool call it names is shown as its item (an agent may
    say it only there), and the question is the command, the files or the tool. Approve is the
    agent's `allow_once` option and Deny its `reject_once`; the "always" options are never
    sent. With no `reject_once`, Deny answers `cancelled`. With no `allow_once` it is denied at
    once, with a note: the app has no way to allow it for this once only.
  - A permission is answered `cancelled` at once, and never shown, when nobody can be asked:
    no turn runs, a history is loading, the turn is being stopped (Stop was asked and the
    prompt isn't answered yet), 20 questions wait already, or its session is one this
    connection had and let go (its tab closed, or its load was abandoned; the last 500 are
    remembered). One for a session the connection never had, or that can't be read, gets an
    invalid-params error.
  - Every permission still waiting is answered `cancelled` when its turn is stopped, when the
    prompt is answered (the agent may be holding the request open), and when its tab closes.
  - Any other request (`fs/*`, `terminal/*`) gets method-not-found, said in the tab while a
    turn runs.
  - While `session/load` replays, each of the user's messages starts a turn (`r1`, `r2`, …),
    done when the next one comes or the replay ends.
  - `initialize` says the app reads and writes no files and runs no terminals for the agent
    (it works on its own host): `fs/*`, `terminal/*` and any other request get an error
    answer, and the tab says so. An agent that answers another protocol version is refused.
- **Starting the agent** (`agent-launch.ts`, `Host.startAgent`): a host's agent tabs share one
  process per agent (`codex app-server`, `agy acp`; the link for the host keeps it to one), on
  This Mac with `/bin/sh -c` and on an ssh host through the master, where it holds a session
  while it runs.
  - The program is the one a pane's shell would run: the interactive shell is asked for
    `command -v` (so a PATH set only in `.zshrc` counts), then the folders installers use,
    Codex.app's own, and nvm's newest node. Its folder goes first on PATH, since an
    npm-installed agent is a node script that needs its node beside it.
  - The shell is asked in the background, its answer kept in a temporary file, and ended after
    10 s with what it runs (`pkill -P`): an rc file that waits, or leaves something holding its
    output, would otherwise keep the tab from starting and hold an ssh session. The launch
    ended meanwhile (a tab closed) ends them too, and removes the file: an interactive shell
    ignores TERM. 0.2's scripts that ask the shell (the proxy, the tools) have no such limit
    (BACKLOG.md).
  - The script prints a marker line before it `exec`s the program, and the connection drops
    every line before it, so nothing a shell prints reaches the JSON. With no program it prints
    another marker and exits 127, and the tab says where to install it.
  - Only `command -v` comes from the interactive shell: the program gets the app's environment
    (This Mac) or the ssh session's, not variables set in `.zshrc`.
- **JSON-RPC** (`src/host/json-rpc.ts`): one message a line on the child's stdio; requests and
  their answers (with a time limit each), notifications, and requests from the other side. A
  line past 16 MB ends the connection; whatever waits fails when it ends. An answer that comes
  after its request gave up is logged. A handler that throws loses that message only.
- **The Codex client** (`src/host/codex-client.ts`): `initialize` (the version from its user
  agent), threads started and resumed, a prompt as `turn/start` or, during a turn,
  `turn/steer`, `turn/interrupt`, and answers to the questions by their keys, each once. A
  request it can't answer gets an error answer at once and a note in the tab.
  - Its `history` (`ThreadHistory`) reads a thread's record (`thread/read` with its turns),
    copies a thread (`thread/fork`) and drops a thread's last turns (`thread/rollback`), each
    giving the turns Codex then has. Codex's Thread schema says its turns are filled in on
    fork and rollback (and on a read that asks for them); the client takes the answer's
    turns, and reads them only when they aren't there. `thread/fork` sends no folder: the
    copy's is the one Codex kept for the thread. agy's client has none (`history` null): ACP
    has no way to copy a session or drop its last turns.
  - When the process goes, the connection ends once all of it has arrived (the child's
    `close`), so what waited fails, and the owner hears, with why: its exit, the last line of
    its stderr, or that there's no codex. Its output ends before the exit says why; something
    it started may keep the output open, so that waits 2 s at most.
  - Whatever ends the connection (a start past 60 s, a line too long, closing a tab) ends the
    process's whole group, even once codex has exited: a codex that crashes leaves the commands
    and servers it ran there. On an ssh host that ends the ssh client, which gives back its
    session. It doesn't reconnect by itself.
  - Its last line on stderr goes in the reason only when written in the 5 s before the end.
  - What waits on the user goes when its turn ends, whether or not Codex said so for each.
- **The agy client** (`src/host/acp-client.ts`), over the same connection and process
  (`agent-process.ts`: the marker, the hello, why it ended; shared with Codex's client):
  `session/new` in the tab's folder with no MCP servers (the agent has its own), `session/load`
  when `agentCapabilities.loadSession` says it can, `session/prompt` with no time limit (its
  answer is the turn's end), and answers to permissions by their keys, each once.
  - Stop is `session/cancel`; the turn ends when the agent answers its prompt. If it hasn't
    in 30 s (`acpStopMs`), the tab shows the turn as stopped, with a note that the agent
    didn't say so, and the session is held (`AcpSession.held`): the agent may still be at
    the old prompt, and ACP has no turn ids to tell its work from a next turn's. Until that
    prompt's answer comes, prompts are refused in plain words (and wait in the queue), updates are dropped and
    permissions cancelled; then the session is free, and its tab is told (no longer stuck).
    Meanwhile the tab offers Start Again (`stuck`: 'held').
  - While a session loads, its updates are gathered into the turns `session/load` returns, not
    passed on as news. A load that times out (120 s) leaves the connection be, for the other
    tabs on it; that session is abandoned for the rest of the connection (updates dropped,
    permissions cancelled, never loaded on it again, so a slow replay can't mix with a second
    load's). Its tab says it didn't open in time and takes no prompt; the link starts no
    program for it, and loads it again when the program next starts, or on Start Again
    (`stuck`: 'slow').
  - A new session whose id is one the client or the link already has, or isn't an id the app
    can keep, is refused: two tabs would share one conversation.
  - A tab closed drops its session's state (`closeThread`): its turn is cancelled and what it
    asked answered.
- **JSON-RPC** (`json-rpc.ts`): a request whose id is neither a string nor a whole number is
  answered with an invalid-request error (under its number, else with no id), not taken for a
  notification and left waiting.
- **The link** (`src/host/agent-link.ts`, `src/core/agent-link.ts`): one class for both agents,
  the client chosen by kind (`agent-client.ts`): one program a host for each agent, carrying
  the threads (agy: sessions) of every tab of that agent there, and each thread's conversation
  as the app has it. Its messages name the agent ("Antigravity stopped: …").
  - It starts the program when a tab needs it, opens each thread on it again (Codex:
    `thread/resume`, merged; agy: `session/load` in the tab's folder, reloaded), and
    ends it with the last tab. A tab closed while others stay, or one starts, has its running
    turn interrupted; a question from a thread no tab has is denied (and logged), so no turn
    hangs on it. With no tab and none starting, the link is off: no program, no retry waiting.
  - When the program goes, each running turn is cut off and what waited is lost (the tab says
    so). It starts again at once, then after 1 s, doubling to 30 s while it keeps going within
    a minute of starting. Not on its own when codex isn't installed (a prompt tries again), nor
    while the host is down: the host listing again starts it.
  - A start can be overtaken (the last tab closed, the host removed): each stop moves a
    generation on, and a start from before ends what it made and says nothing. A new tab's
    start isn't overtaken by another tab closing.
  - A prompt during a turn (Send Now, `send --now`) is `turn/steer`; if Codex turns it down because the turn has just
    ended, it is sent again as `turn/start`, but not when Codex didn't answer or went.
  - An agy that can't load a session leaves it over once the program has gone (or the app has
    restarted): the tab says Antigravity can't open the conversation again, a prompt for it is
    refused with the same words, and the program isn't kept, or started again, for such tabs
    alone. The link knows from the program that went (`AgentClient.lost`), so its tabs are
    over at once, and none is started only to learn it. A new conversation starts it as usual.
  - Start Again (M6, `restart`): where the program isn't started again on its own and another
    would help (`stuck`): it wasn't installed when last started, or, on agy, a session is
    held for a stopped prompt or its load timed out. The tab's note says why
    (`stuckNote`) and offers it. It ends the program, each running turn cut off as when it
    goes, and starts a new one that opens every tab again. Not for an agy that can't load
    sessions (a new program would end them, not free them), nor while a start is under way.
    With other tabs on that program (not ones that are over) the page asks first, saying how
    many and that their running turns are cut off (`startAgainOffer`); not for a program that
    wasn't found, as none runs. The ask is the page's: main restarts only for the tab it shows,
    and only while that tab is stuck. A start the restart overtakes tells what waited on it
    that the agent was started again. Each open that fails tells its tab, even when its note
    is there already, so a second load that times out shows Start Again again.
  - A start tells the host whether it found the program (`agentFound`), so its menus offer an
    agent installed by hand without waiting for the host's next check.
  - A branch (`branchThread`, Codex only): Codex's record of the thread read, and the turns
    after the one chosen counted in it (`turnsAfter`), not in what the app keeps, which may
    have left old turns out; the thread copied, and that many turns dropped from the copy.
    The copy must have the record's turns, and after the drop those up to the one chosen
    (`sameTurns`: by id where the copy keeps the record's ids, else by their prompts):
    otherwise a turn came, or was edited, meanwhile and the wrong ones would go, so no branch
    is made (the copy stays in Codex, BACKLOG.md). Its conversation is the copy's record with
    what the app saw of those turns, matched by turn id as a resume is
    (`branchConversation`). Not while a turn runs. It counts as a start, so the program isn't
    ended under it.
  - An edit's drop (`dropLastTurn`, Codex only): the turn must be the last both in Codex's
    record and in the tab, and none running; Codex drops it (`thread/rollback`, one turn),
    then the tab. It says whether that was the thread's only turn. The tab changes only on
    what Codex says. When the drop fails, the record is read again and the tab follows it, as
    Codex may have dropped the turn and the answer been lost. Unread (the program gone), the
    tab keeps the turn and says "Couldn’t tell whether the turn was dropped" (`unsure`): the
    rollback may never have reached Codex. Either way the thread is marked, and read against
    the record at the next contact: its resume on the next program, or the next prompt.
  - Whenever Codex's record is read (a branch, an edit, a marked thread's check) and the tab
    ends with turns it lacks, the tab follows it (`lateDropped`): a rollback answered late, or
    not at all, can't leave a turn shown that Codex dropped, nor "no record of that turn" for
    good. Only where what is left ends as the record does, and not while a turn runs; a turn
    the app made for its notes stays.
  - Neither drops a turn holding more than one prompt (one added as it ran) or none
    (`evenCut`): Codex's rollback may count prompts, not turns, and then its record and what
    the model remembers would part. Until that is tried with a real Codex, such a cut is
    refused (docs/TESTING.md).
  - What the program last wrote on stderr, if within 5 s of its end (`lastWords`: the last 8
    lines that say something, at most 2,000 characters), is in the link's down state and shown
    under the tab's note as host text, its hidden marks shown (`visibleControls`).
- **As text** (`conversation-text.ts`): Markdown for `tessera read`, and JSON for `--json`.
  - The Markdown says who said what, each command with its exit and the last 200 lines of its
    output, diffs, how each turn ended, and what waits: all of it (a command in full), with how
    to answer it by the tab's id and the question's key.
  - Only the app writes at the start of a line. What the user or the agent wrote is quoted, and
    anything with Markdown of its own fenced, so no text from a conversation passes for the
    app's. Every line break CommonMark knows (a lone CR too) and the Unicode separators become
    one before the quoting, and a space in code.
  - The JSON is the exact record, with each question's key and without the answers the app
    keeps.
- **The tabs** (`src/app/conversations.ts`, `src/core/agent-tabs.ts`): kept in
  `agent-tabs.json` in the data folder (host, session, kind, number, thread, title,
  folder), never in `state.json` or the settings. One link a host and agent, made
  when a tab needs it.
  - At launch each tab kept is opened on its host's link, and tabs of hosts that are gone are
    dropped. A file 1.0 can't read (another version, another shape) is kept aside under a dated
    name, with an alert, as `state.json` is; one it can't open, or can't put aside, isn't
    written that run.
  - A new tab's agent works in the session's folder (the host's home for a session not named
    after one); its first prompt that goes is its title. It is shown when it has started,
    unless the person went to another session meanwhile. Numbers count up in each session and
    are never given again there, even after the session is deleted.
  - Branch (`branch`): a new tab in the same session for the branch the link made, its title
    the conversation's marked once ("Branch · Fix it", `branchTitle`), shown unless the person
    went to another session meanwhile. Edit (`editLast`): the last turn dropped, then the new
    text goes; as the thread's only prompt it names the tab again, a branch still marked as
    one (`editedTitle`). Neither for agy, nor while a turn runs or a prompt is on its way
    (`rewindRefused`).
  - While a branch is made, or the last turn dropped for an edit, the tab's queue holds
    (`rewinding`): prompts wait, and no other branch or edit starts, so the turns counted
    don't change. The tab isn't working meanwhile, so its end is no news. Once it is over a
    prompt sent meanwhile goes, as it would have; the edit's own prompt goes first.
  - Closing a tab lets its thread go (Codex keeps it). A session deleted, or forgotten while it
    isn't running, takes its tabs; so does one that has no row when its host lists (ended and
    deleted outside the app), since its tabs would have nowhere to show. A host removed takes
    its tabs and ends its link.
  - The sidebar is told of a tab when its row would change (its title, state, or last line
    while it isn't working), not on every word it streams; the view (step 5) on every change.
- **Tabs and attention:** each tab is an agent pane to attention (`tabPane`), with the pane id
  `-number`, so the badge, ⌘J, notifications and Mark All Seen work for tabs as for panes.
  - The store gives attention each host's panes and tabs together, and keeps the tabs it last
    told it of, so a tab's change is news as a pane's is: needing you, finished after work,
    failed. A tab joins attention once its history is in (Codex's record, or started here),
    so nothing it did before the app started is news; and only while its session has a row.
    Quitting, the tabs leave it, so nothing posts on the way out.
  - While a prompt of the tab's queue is on its way (from the end of one turn until the
    agent's next is seen) the tab is working (`queuedState`), so a turn that ends with more
    queued isn't finished news, and `tessera wait` waits for the queue too.
  - A tab is on screen when its session is selected and the tab is shown in place of the
    terminal (`shownTab`); the panes in the terminal aren't on screen then.
  - Nothing about a tab goes to zellij: it isn't marked seen there, and going to one (⌘J, a
    notification) shows it rather than focusing a pane. Going to a pane brings the terminal
    back in front of a tab.
- **The conversation's view** (`src/main/conversation-view.ts`, `src/preload/conversation.ts`,
  `src/renderer/ConversationPage.tsx`, `conversation.html`): one view at the detail's place,
  shown when the selected session shows one of its tabs (the detail's `agentTab` state, which
  needs the host, not the session running). Unlike a terminal it has no smallest size.
  - The page is the app's own but has no privileges: a partition of its own with every
    permission refused, no navigating away, no new windows, and a preload that passes only the
    conversation and its queue in and thirteen asks out (send, interrupt, answer, a queued
    prompt's Edit, Remove or Send Now, follow a link, Start Again, copy, branch, edit the last
    prompt, Open in Viewer on a preview, open a picture, ⌥⌘→ ⌥⌘← pressed out of the composer
    for the viewer's next or previous file, and what it did by itself, only to be counted). Main checks
    each ask (`parseFromPage`) and acts only for the tab it shows (`askAllowed`): one page
    draws every host's agents in turn, so one agent's text can't prompt or approve on another
    host's tab. A prompt sent as the tab changed goes back to its composer. Its policy is
    `default-src 'none'` (and `base-uri`, `form-action` none), with only its own scripts and
    styles, images from the app's own address for a picture (`zmimage:`) and data (an SVG's
    preview), and frames from a preview's (`zmpreview:`); behind it the partition refuses every
    request but the page's own files, or its dev server's, a preview's address only as a frame
    and a picture's only as an image, and any other frame (`pageRequestAllowed`). Under `npm run dev` only, Vite's server loosens the
    policy for its inline styles and its reload socket (`devPolicy` in
    `electron.vite.config.ts`, which fails if that policy is reworded). A link is followed only
    within a second of a click (its press or release) or a key in
    the page, while the view isn't covered, and at most one each 500 ms (`linkAllowed`); a web
    address only up to 2,048 characters, with no name before its host and nothing in it that
    reads one way and goes another. Copy, Branch, Edit, Open in Viewer and a picture's click
    only within a second of a gesture
    while the view isn't covered, each gesture for one of them (`gestureStep`, which main only
    feeds): a click's release, Return pressed, or Space let go, as a button fires on them. A
    page acting for itself can't fill the clipboard or branch over and over. Main can't see
    where the focus is: a Return or a Space, typed ones included, allows one action. An edit refused
    so goes back to the composer. The page names what to copy (the turn, the item, the block
    of code by its place), not the text: main copies from its own conversation
    (`copiedText`). The viewer's step is taken only for the ⌥⌘→ or ⌥⌘← main saw go to the
    page (`before-input-event`), the same way, within a second, while the view isn't covered,
    one step a key (`fileStepTake`): a page asking by itself steps nothing. A page that
    crashes, or fails to load, is loaded again, after a wait that grows if it keeps happening.
  - Under the viewer filling the window it is hidden and keeps its tab (`viewerFills`); it
    doesn't take the keys while covered, and takes them back when the fill ends.
  - A prompt that didn't go (Codex gone, the tab closed) is put back in the composer, before
    what is there (`withUnsent`); the store says why.
  - The agent's Markdown (`conversation-markdown.ts`): raw HTML is shown as text, an image of
    a file drawn as a picture (below), one of a web address or data as its words and address
    (never loaded), and a link kept only to a web page, mail or a file
    (`x.ts:12` and `x.ts:12-20` are a file and its line; `http:80` is no file). A table's
    alignment is a class, since the policy refuses style attributes. A message being written is
    drawn as the blocks that have ended, each once (`settledParts`: where markdown-it starts a
    top-level block after a blank line, reading only finished lines, so never inside a fence or
    a list), so they stay selectable, and only the rest again with each word. Until the message
    ends, a reference link whose definition is in another part shows as text, or goes where a
    second definition of its name says. (A definition is a block of its own only from
    markdown-it 15, which the parts rely on: a test says so.) Each block of code is drawn with
    a Copy button of the app's (the agent's own HTML is text, so it can't make one), numbered
    in the order drawn, which is the order `codeBlocks` finds them in.
    Formulas are drawn as in the viewer (`markdown-math.ts`, under "zellij's page inside
    Electron"), with no style attributes, so the policy stays as it is: the few of Temml's
    styles that change how a formula reads (an array's rules and gaps, `\boxed`,
    `\boldsymbol`, an accent's size) become classes (`styleClasses`), and the rest go, with
    colours and ids. A formula of its own is a block, so the parts never end inside one; one
    not closed yet shows as code, as a fence does, and so does one cut by a list item's end
    (lines after it can't change it). A message's formulas share one budget, spent by its
    settled parts in order (`AgentDrawing`): each part is drawn once, as the whole would draw
    it. The thinking, plans, prompts and questions
    are plain text, with no formulas.
    A click asks main, which sends a web page or mail to the browser and opens a file in the
    viewer on the tab's host (a relative path in the tab's folder, `path:line` and `#L12`
    kept). Past 200,000 characters a text is shown as it is.
  - The conversation is sent whole when a tab is shown or the page loads, then as patches
    (`conversation-patch.ts`), at most one a frame: the turns and items that changed, and text
    that only grew as what was added. They are numbered; a page that misses one asks for the
    whole again. Never in the store's snapshots.
  - Commands, file changes, tools and thinking are folded, drawn only when opened; a diff past
    2,000 lines asks before drawing the rest. A cut-off turn offers its prompt again.
  - Reads and searches together (M6, `look-runs.ts`): a run of items that only look (a
    command with `looks`, an agy tool call of kind read, search or fetch), with the thinking
    between them, is one row: "Read parse.ts", or "Read 4 files, 2 searches, 1 listing", a
    file named the same way twice counted once. Names are on one line, held to 80 characters,
    their controls and bidi marks shown (`visibleControls`): the line stands for the commands
    until the run is opened. It opens to each item's own row. One declined is a row of its
    own; one failed stays in the run, which says how many (a search that finds nothing fails
    as a command). Thinking after a run's last look isn't in it, and goes into it when another
    look comes, so a Thinking row opened there closes into the run. `tessera read` prints them
    one by one, as before. A change in an item's looks sends the page the item whole
    (`conversation-patch.ts`).
  - What a turn changed (M6, `turn-changes.ts`): once a turn has ended (stopped and cut off
    too), a row at its end, "2 files changed +4 −1", which opens to the files, each to its
    diffs. Codex's turn diff when it has one: its paths are relative to the repository, which
    is the folder that the most of them, put after it, make one of the turn's own file
    changes' whole paths (`repoRoot`; with no file changes, a path is taken in the tab's
    folder). Otherwise the file changes that went (not declined or failed). Either way by
    path: a file changed twice is one row with both diffs, deleted if deleted last, moved to
    where it went last.
    - The counts are a line diff of each hunk's two sides (Myers, `editCounts`): agy's hunk
      runs from the first change to the last, so its marks count unchanged lines between. A
      hunk only added to or only taken from is its marks. Past 5,000 lines a side, 2,000
      edits, or the turn's work (`turnWork`, lines times edits, about 100 ms), marks are
      counted. Lines split at "\n" only, so a line whose "\r" changed counts. A file added or
      deleted whole with no hunk (Codex's) is its lines. A file's edits in a turn are summed,
      so a line changed and changed back counts twice; Codex's turn diff counts it as it ends
      up. A diff cut for size counts what is kept, and the row says how much was left out.
    - A file's name is a link to where it is now (`fileHref`, each part escaped, the line read
      before the name is decoded so "#" and ":12" in a name are the name's), asked of main as
      one in the text is; a deleted file's isn't. Worked out in the page, again only when the
      turn changes. `tessera read` ends the turn with the same line.
  - The approval bar is outside the Markdown, one question at a time (with how many more
    wait): what it asks as plain text, the command in full before the buttons (the bar scrolls
    as a whole and starts at its top for each question; the body has no scroll of its own to
    hide the end in, and a tab is 2 columns), its length when that is more than its first line,
    its folder and host. Controls,
    bidi marks, zero widths, spaces other than the plain one and the like are shown as
    `⟨U+202E⟩` (`visibleControls`), and runs of blank lines or spaces are said
    (`⟨11 blank lines⟩`). Approve Once and Deny, which wait 600 ms after a question comes, so a
    click meant for the last one doesn't answer it; nothing for the session. They wait again
    when the page comes back into view or gets the keys (the viewer's fill ending, another
    app), from that moment: an answer is refused until then, though the buttons are drawn
    waiting a moment later. ⌘Return in the composer is Approve Once (M6, `approvesOnce`):
    only with nothing typed in it, so a prompt being written is never taken for a yes; only
    once the buttons are armed (the page keeps that, by the question's key); and not as a key
    held down, which would answer each question as it comes. Deny stays a click. With words
    typed, ⌘Return does nothing.
  - The composer: Return sends, ⇧Return is a new line, an input method's Return stays its own;
    Esc or ⌘. stops the turn. Each tab keeps its draft while another is shown.
  - Copy (`conversation-actions.ts`): under each agent message, its Markdown; on each block of
    code, the code. Main copies (above); the button says Copied for 1.5 s.
  - Code and Preview (`conversation-preview.ts`, `src/renderer/previews.ts`): a fence of `html`
    (or `htm`) or `svg`, up to 1 MB, has a switch over it once it has ended (a settled part, or
    the message over), Code first; while it is written it is code. Which blocks show their
    preview is the message's state in the page, by the block's place, so the message drawn
    again (ending) keeps it. Copy still copies the source.
    - An SVG is drawn by the page as an `<img>` of a data address (`svgImage`): none of its
      scripts runs and it loads nothing.
    - HTML runs in a frame in the message, 360 px high, `sandbox="allow-scripts"` only, from
      `zmpreview://preview/?tab&turn&item&block` (`previewURL`). Main serves it from its own
      conversation, only for the tab it shows and only a block of HTML (`servedPreview`), with
      `previewPolicy` as a header: the same sandbox (an origin of its own: no cookies,
      storage, or reach into the page, the app or its preload), its own inline scripts and
      styles, images, fonts and media only from data, no fetch, socket, frame, worker, form or
      base. Not `srcdoc`, which would take the page's own policy, nor `allow-same-origin`. The
      partition refuses its requests anyway, and the sandbox its navigating the app. WebRTC is
      the one way out no policy covers (a STUN server over UDP, a TURN server over TCP, found
      by the e2e): the view sends no UDP but through a proxy (`webRTCPolicy`), and the
      partition's proxy goes nowhere, this Mac's own addresses included (`pageProxy`; in
      `npm run dev`, not for the dev server). A preconnect from the frame makes no connection.
      Not covered: a name looked up in DNS (a TURN server's name, which WebRTC resolves before
      it uses the proxy, and perhaps a `<link rel="dns-prefetch">`) says that name to the
      resolver and what it asks; the e2e's probe has an address, not a name, so it can't hear
      one (BACKLOG.md).
    - Open in Viewer (by the block's place, as Copy) writes the block to
      `<caches>/previews/<uuid>/preview.html` (an SVG in a page that draws it as an image, since
      the viewer shows an `.svg` as code; `snippetFile`) and opens it in the viewer on This Mac,
      where Fill Window gives it the window. The viewer serves that file with `previewPolicy`
      in place of its own rules (`ownPolicy`, `snippetPolicy`), so it runs there as in its
      frame; its view sends no UDP of WebRTC's either, but its partition has no proxy, since
      other HTML files there load from the web (BACKLOG.md). It goes nowhere, clicked or not:
      not to the browser, not to another file (`navigation`'s `fromMessage`). Its script can
      wait for any click, and a file it followed would replace its tab while it still runs; so
      main knows such a page by the address the view has loaded (`showsMessagePage`), not by
      its tab. Each in a folder of its own, since a page in the viewer may load its folder's
      files; the folder is emptied when the app first writes one. Without This Mac in the
      sidebar it says so.
  - Pictures (`conversation-pictures.ts`, `src/app/conversation-files.ts`): a row of
    thumbnails in the turn, where an image was attached (above the prompt), looked at or made
    (under its tool's row, which is never folded into a run of reads), 120 px high. An agent's
    Markdown image of a file in the tab's folder is drawn in place, 180 px high at most (one
    elsewhere, `~/…` included, stays its words: a message, which anyone may have written, makes
    the app read no other file of the host, such as a folder macOS asks about or a network
    mount). It is read as an HTML page's files are (`readFileWithin`): a symlink in the folder
    that leads out of it, or a hidden file, isn't read. A tab whose folder is home allows home; one of a web address stays its words, as loading it would tell
    that server the conversation is open. A web picture, or data too large to keep, is its name.
    - The page loads each from `zmimage://picture/?tab&turn&item&n` (an item's own nth) or
      `&src` (the Markdown image's address as drawn), with `loading="lazy"`, so only as it
      comes into view. It names a place, never a path: main finds the picture in its own
      conversation (`pictureSource`), an address only if it is one of that message's images,
      and serves only the tab it shows. A file is read through the tab's host as the viewer
      reads files (ssh too), only when named as an image and up to 20 MB, and drawn only if
      its bytes are an image (`pictureType`: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG); kept by
      host, path, size and time up to 64 MB, two reads at once made once. Data is checked the
      same way. Served with the policy `sandbox`, as the viewer serves an image. One that can't
      be shown (gone, not an image) is its name, "Couldn't show" and its path on hover; a
      Markdown image, `[image: its words]`.
    - A click opens it in the viewer: a file on the tab's host, as a link to it would; data
      written to `<caches>/previews` first (an SVG in a page, as above). `tessera read` gives a
      line for each picture, a file by its path.
  - Branch and Edit (`conversation-actions.ts`, Codex only; agy shows neither): offered only
    while no turn runs and no prompt is on its way (`rewindOffers`). Branch on each turn of the
    agent's (not a turn the app made for its notes) asks first, saying only the conversation
    goes back and the files stay as they are (`branchNote`). Edit on the last turn's prompt
    puts it in a box in its place, saying it replaces
    the prompt, drops its answer, and leaves the files (`editNote`); Return sends, Esc leaves
    it. Not for a prompt cut short to fit, which isn't what was sent, nor where the turn's
    first items were left out for the limits (what is left may be a prompt added later).
    Where `evenCut` refuses, the button is shown dimmed, its tooltip saying why. A box left
    open while the edit can't go keeps what is written, Send waiting with the reason
    (`editHeld`: a turn running, a prompt on its way, or why Edit isn't offered). Once its
    turn isn't the last (`tessera send` started one) it closes, and what was written, if
    changed, goes to the composer. A Branch or an edit holds the tab's queue until it is made,
    has failed or has thrown.
  - Find (⌘F, `conversation-find.ts`): a field over the turns. The page reads its own text,
    what is drawn (a folded command's output isn't; buttons and the edit box aren't searched),
    and marks the matches with the CSS Custom Highlight API, which changes no node and needs
    nothing the policy refuses. Case counts only with a capital in the query, as scroll
    mode's search; a match may run across a word in bold, not from one block into the next;
    at most 1,000. A formula is read as drawn (`$x^2$` as "x2"), not as its TeX. A new search
    starts at the first match in view. Return and ⌘G go to the next, ⇧Return and ⇧⌘G the
    previous, round from the last to the first; Esc closes it (not Stop) and gives the
    composer the keys. Marked again 100 ms after the conversation changes.
  - Jump to the End, a button over the turns while they aren't at their end. ⌥⌘↑ and ⌥⌘↓ go
    to the turn above or below, and past the last to the end (`turnJump`). None of the page's
    keys is in a menu, main's keys or a terminal's (a test says so); the palette's "?" lists
    them.
  - The plan in view (M6, `plan-line.ts`): the last turn's plan is a line over the questions,
    queue and composer. It is the newest plan with steps, else the newest with words: each
    agent updates its plan in place (`plan-<turn>`), so where a plan sits says nothing of
    when it changed. While the turn runs it reads "Plan · 2 of 5 · Fix it" (the step in
    progress, else the first still to do); once the turn has ended, stopped or not, "Plan · 2
    of 5 done", with no step shown as in progress. A plan with no steps shows its first line,
    without Markdown's marks, once that line is whole. None when the last turn has no plan.
    - It opens to the steps, and stays open or shut while that tab is shown, through the plan
      changing or going for a moment. Opened or shut with the turns at their end, they stay
      at their end. Its steps take at most 180 px, and 72 px while a question waits.
    - The page works it out from the conversation it has; main sends nothing more. It is drawn
      again only when its words or steps change, and reads no more than a plan's first 2,000
      characters for its first line.
  - The queue (M6, `prompt-queue.ts`; the store keeps each tab's, in memory only): a prompt
    sent while a turn runs, or while one of the queue is on its way, waits there
    (`promptWaits`), shown above the composer: each row its text (the first 1,000
    characters), Edit (taken out, back into the composer before its text) and Remove; Send
    Now on the first. The page gets it as its own message, after the conversation and when it
    changes (`queueView` keeps one object until then). At most 50.
    - It waits on the running turn; when that ends done, the first goes (`queueStep`).
      Stopped, failed or cut off (a drop too), it holds, and the line over it says why, for
      the person to send or clear; a prompt sent then goes at once, and the queue goes on when
      its turn ends done. A prompt the agent was busy for (`busy`: agy still at a stopped
      prompt) waits there too, held, with the agent's words.
    - Send Now: Codex takes it into the running turn (`turn/steer`), or starts one. A running
      Antigravity turn is stopped first (`afterStop`); the prompt goes when the turn's stop is
      over, or stays first, held, when agy is still at it (`acpUnstopped`). One that doesn't
      go is put back first, saying why; a Codex turn that can't be steered (a review) keeps it
      until the turn is done. Edit or Remove on the one a stop was asked for leaves the queue
      to hold after the stop, rather than send the next.
    - One the agent may have taken (Codex didn't answer, or went: `unsure`) holds the queue
      until the person sends it again or takes it out: sent again on its own, it would run
      twice.
    - A prompt is on its way from its send until the agent's turn for it is seen (Codex may
      answer `turn/start` before it says the turn began); a program that goes ends the wait.
- **In the sidebar, menus and palette** (step 6): in the app's words a tab is a
  "conversation" (New Codex Conversation, New Antigravity Conversation, Close Conversation,
  `:chat`, `:close`), since "New Codex Tab" already names a zellij tab running Codex's TUI.
  The agent is "Antigravity" wherever the app names it, as for its panes (`agentTitles`);
  `agy` is its command: `--agent agy`, `:chat agy`, ids ending in `@agy-N`. `:chat` asks
  which agent, as `:agent` does, and takes the name too (`:chat antigravity`), as
  `tessera new --agent` does.
  - New Antigravity Conversation is left out of the menus on a host known, when it last
    connected, to have no agy, where it could only fail (`conversationOffered`); `:chat agy`
    and `tessera new --agent agy` still try, and say where to install it. That is the
    launch's own finding, kept apart (`HostRow.launches`): the host's check runs 0.2's
    `tools` script unchanged and then the lookup `agentLaunch` uses (its folders and nvm, one
    text for both: `agentTools`, `parseAgentTools`). It hides the item only when it reported
    no agy; a check that printed nothing, or not that line, hides nothing. `tools` and all
    that reads it (New Agent Tab, Install Agent, `agentProblem`, the Host menu) are as 0.2
    has them, for Codex too. With no session selected the Session menu shows both, dimmed.
  - The snapshot lists a session's tabs among its agents (`SessionRow.agents`, after its
    panes, with pane id `-number`, no zellij tab name, its agent's "Codex conversation" or
    "Antigravity conversation" as its title (`tabLineTitle`) so it isn't read as the agent's
    own pane, and its first prompt as its label),
    so the sidebar's lines and summary, Waiting on you, the session's tooltip and ⌘K list them
    as they do panes. `agentTabs` keeps what only a tab has (its link's note).
  - Under its session a tab's line, and the summary line, show a chat mark and its agent alone,
    "Codex · Fix it" (`lineName`, M6), so the title has the room beside its state; the mark
    says it isn't the agent's own pane. The line's tooltip starts with the full words and
    title (`lineHelp`), and its accessible name is what it shows, then "conversation"
    (`lineLabel`); Waiting on you, the session's tooltip and ⌘K keep "Codex conversation".
    When the line is short, its state word gives way first (the glyph says the same).
  - A session that isn't running lists its tabs still (`sessionAgents`): a tab needs the host,
    not zellij. New Codex Conversation is offered in its menu too, while its host is ready.
  - A tab's line, its inbox row and ⌘K go to it as to a pane (`focusAgent`); one whose history
    is still loading, which attention isn't told of yet, is shown all the same. While a tab is
    shown no pane line reads as shown (`tabShown`). A click on the selected session's row
    showing a tab brings the terminal back (`sessionClick`; the second click of a double-click
    is left out), as do Show Terminal, `:terminal`, the session menu's Open and a new agent tab
    shown (`showTerminal`). A notification for a tab closed since goes to the session as it
    was. A shown tab counts only while it is there (`shownTab`): a session listed again by its
    name has none of its old tabs.

## Milestones after M0

Their plans are written when they're reached. The outline:
- **M1:** port ZMCore file by file, every zm-check case becoming a Vitest case. Scripts and `config.kdl` match 0.2's byte for byte.
- **M2:** port the host runtime and the store. Test them against this Mac (test profile) and Docker hosts (Debian with dash, Alpine with busybox).
- **M3:** the app at parity, driven end to end by Playwright.
  Also in M3, asked for on 2026-11-30 and 2026-12-01 (not in 0.2; each gets a CHANGELOG line):
  - **Sessions:** favourites, a section of their own at the top across hosts, and an order of
    your own by dragging. Both are settings ("The app's state").
  - **Files:** Copy as Plain Text, which copies the file's text as it is on disk; Open in
    $EDITOR, in a new tab of the session.
  - **The viewer:**
    - Its Edit opens $EDITOR in a new tab too, not in a floating pane as 0.2 does.
    - It can fill the window.
    - A file opened from the terminal replaces the preview tab, as in VS Code, until that tab is
      kept. 0.2 keeps one tab per file and never closes any.
  - **LazyVim, through the Shell Setup Prompt** (`assets/setup-prompt.md`), not an installer in
    the app. The prompt already installs neovim and sets `EDITOR=nvim` in the shell's rc files;
    the agent running it handles what a script does badly (an nvim config already there, hosts
    without internet, musl, old glibc, no git).
    - Over ssh, nvim's copies reach the Mac clipboard (OSC 52, which the page already passes
      on), and ⌘V pastes from it.
    - Decided: nvim's `p` doesn't read the Mac clipboard; it pastes what nvim copied last. No
      program on a host can read the Mac clipboard, since any program there could then read it.
    - In the prompt: item 7, neovim 0.11.2 or newer, the starter in `~/.config/nvim` (kept
      when it has `lazyvim.json`, so the prompt can run again; another config asked about, then
      moved aside with nvim's data, state and cache under the prompt's backup names), the
      plugins synced once (for an offline host, on the Mac with nvim's XDG folders in the
      temporary folder, and only `lazy/` copied over), the clipboard block in
      `lua/config/options.lua` over ssh only, written in a file and copied over, and
      `nvim --headless +qa` in the checks at the end. The block's copy remembers what it sent,
      and its paste gives that back, so `p`, `"+p` and `getreg('+')` all work without asking
      the terminal. The oracle's `fillSetupPrompt` cases with the built-in text are
      `fixedIn10`, and each field filled alone is checked against them instead; a template of
      the user's own is filled as 0.2 filled it.
- **M4:** the standard profile, reading 0.2's `state.json` and settings, with install and rollback. (Since the isolation work it reads nothing of 0.2's: ISOLATION.md.)
- **M5:** Codex through `codex app-server` and agy through `agy acp`, over stdio, through the host's ssh ([M5-PLAN.md](M5-PLAN.md)).
- **M6:** the conversations beside the agents' own apps: a queue for prompts sent while an agent works, a way back when one is stuck, the plan in view, a turn's changes at its end ([M6-PLAN.md](M6-PLAN.md)).
- **M7:** the terminal's tabs, panes and keys become Tessera's: ⌘ keys and a prefix on today's zellij sessions, then a holder interface, and a pane Tessera draws itself over a holder that can be swapped ([M7-PLAN.md](M7-PLAN.md)).
