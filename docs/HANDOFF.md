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
| 4 | The sidebar, the detail's panels, the menu bar and context menus | committed as work in progress (below) |
| 5 | Overlays: the palette, the sheets, the alerts, the transfer panel | not started |
| 6 | The viewer, hover previews, MacFiles | not started |
| 7 | Attention: notifications, the badge, ⌘J, power and network | not started |
| 8 | The Host menu: installs, the setup prompt, Full Access, Reconnect, Remove Host, Add Host's check | not started |
| 9 | Favourites and order, the preview tab and Fill Window, Copy as Plain Text, Open in Editor, LazyVim | the decisions are in `src/core` (step 1); the rest not started |
| 10 | The e2e suite, checks by hand, docs, then the merge | not started |

What step 4 still needs:
- e2e tests in `test/e2e`: a context menu clicked by id (`tesseraTest.menus.click`), Install on
  a host without zellij, Turn On Sharing, Open in Terminal (its `.command` file is recorded),
  Copy with its "Copied".
- A look at it in the dev app.

0.2's files for each step are under the Swift repository's `Sources/ZellijManager`, and its
behaviour is described in [0.2/ARCHITECTURE.md](0.2/ARCHITECTURE.md).

## Where to look

- [ARCHITECTURE.md](ARCHITECTURE.md): how 1.0 is built, part by part.
- [TESTING.md](TESTING.md): what each suite covers, and "Not yet checked by hand".
- [BACKLOG.md](../BACKLOG.md): problems found and not fixed.
- [CHANGELOG.md](../CHANGELOG.md): what someone using the app would notice.
