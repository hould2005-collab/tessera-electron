# Picking up the work

For someone joining on their own Mac. Read [AGENTS.md](../AGENTS.md) first: its rules hold here.

## The two repositories

| Repository | What | State |
|---|---|---|
| [tessera-electron](https://github.com/hould2005-collab/tessera-electron) (this one) | Tessera 1.0: Electron and TypeScript | M3 in progress on `feat/m3` |
| [tessera](https://github.com/hould2005-collab/tessera) | Tessera 0.2: the Swift app, in daily use | Bug fixes only. 1.0 has to match what it does |

Clone them side by side, under the same folder:

```bash
git clone https://github.com/hould2005-collab/tessera.git
git clone https://github.com/hould2005-collab/tessera-electron.git
```

`test/oracle/generate.mjs` looks for the Swift repository at `~/WorkSpace/tessera`, or at
`TESSERA_SWIFT`. Only regenerating the oracle needs it; `test/oracle/cases.json` is committed.

## What your Mac needs

- macOS 14 or later.
- Node 22.12 or later, with npm.
- zellij **0.46.1** exactly, on PATH, or in `/opt/homebrew/bin`, `/usr/local/bin` or
  `~/.local/bin`. Homebrew installs whatever is newest, which the shims aren't checked against.
  Take `zellij-aarch64-apple-darwin.tar.gz` (or `x86_64` on an Intel Mac) from
  [zellij's v0.46.1 release](https://github.com/zellij-org/zellij/releases/tag/v0.46.1). Check
  it against the release's `.sha256sum`, then put `zellij` in `~/.local/bin`.
- For `npm run check:hosts`: OrbStack or Docker Desktop.
- For the Swift repository: Xcode or its command line tools, with Swift 6.

## Commands

```bash
npm ci
npm run check        # typecheck each folder, lint, Vitest
npm run test:host    # zellij on this Mac, in a test HOME and socket folder of its own
npm run e2e          # the built app in Playwright, test profile, against a throwaway zellij
npm run check:hosts  # Debian and Alpine hosts in Docker, and shellcheck
npm run dev          # the dev app: its own zellij, folders and port 8182
```

`npm run e2e` opens Electron windows, which take focus: don't type while it runs. One key test
retries ⌘ when the window loses focus to another app.

For the Swift app: `swift build -c release && .build/release/zm-check`.

## What the tests keep away from

The test and dev profiles never touch the zellij sessions you use yourself. Keep it that way
when you add tests:

- They use their own zellij socket folder (`ZELLIJ_SOCKET_DIR`), HOME, ports and folders. Port
  8082, `mac.sock` and the default socket folder are 0.2's and the standard profile's.
- They run `zellij web --stop` only with the test's own `ZELLIJ_SOCKET_DIR`, and kill only
  sessions they made.
- The test profile records the clipboard, notifications, the badge, beeps and opened files
  instead of using them, and reads a pasteboard of its own (`Launch.pasteboard`). A test never
  reads or writes your clipboard.
- The Docker tests use their own ssh config and key, never `~/.ssh`, and remove only
  containers labelled `tessera-test`.
- Downloads in tests: zellij's Linux builds, checked against `test/hosts/zellij.sha256`, and the
  Debian, Alpine and shellcheck images. Don't add the real agent installers to a test.

## How to work

- Branch from `feat/m3` (`feat/m3-…`, `fix/…`) and open pull requests into `feat/m3`. CI runs
  on every push and pull request (`.github/workflows/ci.yml`).
- `main` and `feat/m3` are protected on GitHub: a commit goes into them only once CI's three
  jobs have passed on it, so push it to your own branch first. Neither can be force-pushed or
  deleted.
- Each step of the plan is its own commit, with its docs in the same commit (AGENTS.md rule 3).
- `feat/m3` goes into `main` once, at the end of M3, with the owner's OK.
- The Swift app changes only for bugs found in daily use. When one is fixed there, port the fix
  here too.

## Where M3 stands

The plan is [M3-PLAN.md](M3-PLAN.md), as approved. Its "Order of work" numbers the steps.

| Step | What | State |
|---|---|---|
| 0 | Checks M3 rests on | done; results in [TESTING.md](TESTING.md) |
| 1 | `src/core`: layout, menus, palette, sheets, viewer tabs, sidebar order, editor tab, copy text | done |
| 2 | Main's shell, the app's pages, Velvet, the demo backend | done |
| 3 | Terminal views, keys, paste and drop | done |
| 4 | The sidebar, the detail's panels, the menu bar and context menus | done; not yet looked at in the app by hand |
| 5 | Overlays: the palette, the sheets, the alerts, the transfer panel; Add Host's check | done; looked at in the demo's pictures, not in the app by hand |
| 6 | The viewer, hover previews, MacFiles | the viewer done, with the preview tab and Fill Window; hover previews and MacFiles next |
| 7 | Attention: notifications, the badge, ⌘J, power and network | not started |
| 8 | The Host menu: installs, the setup prompt, Full Access, Reconnect, Remove Host | not started (Add Host's check came with step 5) |
| 9 | Favourites and order, the preview tab and Fill Window, Copy as Plain Text, Open in Editor, LazyVim | the decisions are in `src/core` (step 1); the preview tab and Fill Window came with step 6; the rest not started |
| 10 | The e2e suite, checks by hand, docs, then the merge | not started |

Steps 4 to 6 were not looked at in the dev app (`npm run dev`) by hand. The checks by hand go
through computer use, which needs Accessibility and Screen Recording for the Claude app, and
this Mac hasn't given them. The e2e drives the real app on CI, and step 5's and 6's pages were
looked at in the demo (`demo.html?page=overlay`, `?viewer=1`). Step 10 takes pictures of the
real window in its main states instead, and leaves what only real keys and the real screen
show (TESTING.md's "Not yet checked by hand") to the checks by hand.

Left for later steps on purpose:
- The ⋯ and path menus' Open on This Mac, Show in Finder, Copy, Download, Copy as Plain Text
  and Open in Editor do nothing until MacFiles (step 6's second part) and step 9.
- `:edit` answers "Opening files in your editor isn't built yet." until Open in Editor
  (step 9) replaces `problems.noEditor` in `src/core/palette.ts`.
- Keys typed between ⌘K and the palette drawing go nowhere: in [BACKLOG.md](../BACKLOG.md).

0.2's files for each step are under the Swift repository's `Sources/ZellijManager`, and its
behaviour is described in [0.2/ARCHITECTURE.md](0.2/ARCHITECTURE.md).

## Where to look

- [ARCHITECTURE.md](ARCHITECTURE.md): how 1.0 is built, part by part.
- [TESTING.md](TESTING.md): what each suite covers, and "Not yet checked by hand".
- [BACKLOG.md](../BACKLOG.md): problems found and not fixed.
- [CHANGELOG.md](../CHANGELOG.md): what someone using the app would notice.
