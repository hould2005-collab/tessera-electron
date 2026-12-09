# Picking up the work

For someone joining on their own Mac. Read [AGENTS.md](../AGENTS.md) first: its rules hold here.

## The two repositories

| Repository | What | State |
|---|---|---|
| [tessera-electron](https://github.com/hould2005-collab/tessera-electron) (this one) | Tessera 1.0: Electron and TypeScript | M3's last steps in pull requests into `feat/m3`; M4 on `feat/m4`, from step 10; M5 on `feat/m5`, from `feat/m4` |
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
- Go 1.22 or later, for `hold/` (`npm run check` vets and tests it, and `scripts/hold.sh`
  builds its binaries, which the app carries).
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
npm run check        # typecheck each folder, lint, Vitest, hold's go vet and go test
scripts/hold.sh      # hold's binaries in out/hold: test:host and check:hosts send them to their hosts
npm run test:host    # zellij on this Mac, in a test HOME and socket folder of its own
npm run e2e          # the built app in Playwright, test profile, against a throwaway zellij
npm run e2e:packaged # the packaged app, with a test bundle id, in the test profile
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
- The conversations' tests (M5) run stand-ins first on the test HOME's PATH:
  `test/support/fake-codex.mjs` as `codex` and `test/support/fake-acp.mjs` as `agy`. No real
  agent and no model is ever called, and nothing writes `~/.codex` or `~/.gemini`. Only M5's
  step 0 ran the real `codex app-server`, in a `CODEX_HOME` of its own, against a stand-in
  model on 127.0.0.1 (TESTING.md, "Checks before M5").
- No agent CLI installed on the Mac is found by a test: a folder on the tests' PATH that holds
  `codex`, `claude` or `agy` is replaced by links to the rest of it (`test/support/agent-free.ts`),
  and the test profile looks for agents only under its own HOME, never in `/opt/homebrew/bin`,
  `/usr/local/bin` or Codex.app (`HostSide.homeAgentsOnly`).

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
| 6 | The viewer, hover previews, MacFiles | done, with the preview tab and Fill Window |
| 7 | Attention: notifications, the badge, ⌘J, power and network | done; Notification Center, the Dock and real sleep not tried by hand |
| 8 | The Host menu: installs, the setup prompt, Full Access, Reconnect, Remove Host | done (Add Host's check came with step 5); an install from the menu not run by hand |
| 9 | Favourites and order, the preview tab and Fill Window, Copy as Plain Text, Open in Editor, LazyVim | done (the preview tab and Fill Window came with step 6); the drags by hand and LazyVim on a host not tried |
| 10 | The e2e suite, checks by hand, docs, then the merge | the e2e filled out (⌘1–9, a paste into a shell's folder, what Quit leaves), pictures of the real window, the demo's screens compared, the docs; not done: the checks by hand, and the e2e on a Docker host (no Docker where Electron runs: BACKLOG.md); the merge waits for the owner's OK |

Steps 4 to 9 were not looked at in the dev app (`npm run dev`) by hand. The checks by hand go
through computer use, which needs Accessibility and Screen Recording for the Claude app, and
this Mac hasn't given them. The e2e drives the real app on CI instead, `pictures.spec.ts` takes
pictures of the real window in its main states (`test-results/pictures`, and CI's
`window-pictures` artifact), and `screens.spec.ts` compares the demo's main screens with
pictures taken on a Mac. What only real keys and the real screen show is listed in TESTING.md's
"Not yet checked by hand", first under step 10.

Steps 6 to 10 are each on a branch of their own (`feat/m3-step6` … `feat/m3-step10`), each
from the one before. They go into `feat/m3` by pull request, in order, once CI passes on each.

Left for later steps on purpose:
- Keys typed between ⌘K and the palette drawing go nowhere: in [BACKLOG.md](../BACKLOG.md).

0.2's files for each step are under the Swift repository's `Sources/ZellijManager`, and its
behaviour is described in [0.2/ARCHITECTURE.md](0.2/ARCHITECTURE.md).

## Where M4 stands

The plan is [M4-PLAN.md](M4-PLAN.md). `feat/m4` starts from `feat/m3-step10`.

| Step | What | State |
|---|---|---|
| 1 | Settings in UserDefaults, as 0.2 keeps them; the window's first place from 0.2's | done |
| 2 | The standard profile, only in a packaged build with 0.2's bundle id; refusing to run beside 0.2 | done |
| 3 | `scripts/build.sh` (build, `--install`, `--rollback`), `release.sh`, the packaged e2e | done |
| 4 | [SWITCH.md](SWITCH.md), the owner's notes for the switch; the checks by hand listed | done; the checks by hand wait for the owner's Mac |

Nothing here runs as `local.zellij-manager` or installs into `/Applications`: the packaged e2e
builds with `local.zellij-manager.test` into `dist/test`, and build.sh's tests install stand-ins
into temporary folders. The switch itself is the owner's, on their Mac (SWITCH.md).

Since the isolation work's part A, settings are a file in the data folder (no UserDefaults),
and the profiles are `local.tessera`, `local.tessera.dev` and `local.tessera.test`
(AGENTS.md rule 7); SWITCH.md says 1.0 takes nothing of 0.2.

## Where M5 stands

The plan is [M5-PLAN.md](M5-PLAN.md): Codex and agy conversations the app draws itself, beside
a session's terminal. `feat/m5` starts from `feat/m4`, and takes `feat/m4`'s fixes by merging.

| Step | What | State |
|---|---|---|
| 0 | The checks it rests on, with the real Codex and a stand-in model | done |
| 1 | The conversation and Codex's events, in `src/core` | done |
| 2 | The Codex connection: JSON-RPC, the client, starting `codex app-server` on a host | done |
| 3 | One link a host, reconnecting | done |
| 4 | The tabs in the store, and attention | done |
| 5 | The conversation's view, page and preload | done |
| 6 | The sidebar, menus and palette | done |
| 7 | `tessera`'s verbs for conversations | done |
| 8 | agy, over ACP: its events, client and stand-in, one link for both agents | done |
| 9 | The docs, and the checks by hand listed | done; the checks by hand wait for a real model, a real agy and an ssh host |

What is left is in TESTING.md's "Not yet checked by hand" (from M5): a real Codex turn with a
model, a real Codex and a real agy on a host, an ssh connection dropped mid-turn, and the
conversation's page in the dev app (its pictures, with the fake and the demo, were looked at).
Keeping a turn running through a drop is the owner's decision (BACKLOG.md).

## Where the isolation work stands

Agreed with the owner on 2026-12-07: [ISOLATION.md](ISOLATION.md). The owner ends 0.2 and its
sessions by hand, and 1.0 starts clean under its own identity, with the rules there for every
version after it.

| Part | What | State |
|---|---|---|
| A | The identity, settings in a file for every profile, `data-v<D>` and its import, hold's window [P − 1, P], the guard and its samples, AGENTS.md rules 5, 7 and 11 | done (2026-12-08/09), reviewed; its review's open points are in BACKLOG.md |
| B | hold covers what the owner uses: `tessera` from a hold pane, `OSC 7501 ; ?` answered with its ending, OSC 52 copy, hold in the e2e and Docker checks, the packaged app's `panes.html` | done, reviewed; what a hold session still lacks is in BACKLOG.md |
| C | zellij goes (M7 step 9, before the release; step 8 is dropped) | not started; drawn up before it starts |

Also done in those days: a conversation's Code/Preview for HTML and SVG blocks and pictures as
thumbnails (reviewed for what an attacker could write into a message; the open points are in
BACKLOG.md), and the tests' PATH free of agent CLIs, the test profile looking for agents only
under its own HOME (`HostSide.homeAgentsOnly`). And `fix/zellij-ended-resume`, from GitHub: a
zellij session's page that stays painted after its last tab closes is dropped once a list shows
the session ended, so Resume Session works (`zellijEnded`).

Next, in order: part C; then keeping a Codex turn running through a dropped connection, through
hold (decided by the owner on 2026-12-08, BACKLOG.md); then files in tabs of each session.
Then the owner's clean-up of 0.2 (ISOLATION.md) and the first release. Don't install a standard
build before part C and the clean-up (BACKLOG.md, "Until zellij goes").

Where things are in code: `src/core/spaces.ts` (the one decision for each folder, server and
host folder), `src/core/data-folders.ts` and `src/host/data-start.ts` (the start),
`src/core/hold-window.ts`, `src/core/settings-file.ts` and `src/app/file-settings.ts`,
`test/core/versions.test.ts` (the guard) and `test/fixtures/` (the samples).

The dev profile moved to data version 3 with part A. Its first start takes the hosts of the
newest older dev version (2, under 0.2's names) and ends and removes everything older dev
versions left: their sessions on this Mac, and on each host as it connects; their settings,
open conversation tabs and recent folders don't come along.

On this Mac, `npm run check` can time out in cases that write a program and run it: macOS
assesses each new program on its first run (0.5–1.5 s here in December 2026), and they queue
when several suites run at once. Vitest's timeout is 20 s for it; run a failing file alone
before taking it for a fault.

Open: [#6](https://github.com/hould2005-collab/tessera-electron/pull/6), `check:agents`, the
opt-in check against the installed Codex, agy and Claude Code.

## Where to look

- [ARCHITECTURE.md](ARCHITECTURE.md): how 1.0 is built, part by part.
- [TESTING.md](TESTING.md): what each suite covers, and "Not yet checked by hand".
- [BACKLOG.md](../BACKLOG.md): problems found and not fixed.
- [CHANGELOG.md](../CHANGELOG.md): what someone using the app would notice.
