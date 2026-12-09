# Working on Tessera

Read this before changing anything. It holds for people and for coding agents alike.

Tessera is a macOS app that shows zellij sessions through zellij's web client. It runs them on this Mac and on ssh hosts.

This repository is Tessera 1.0, built with Electron and TypeScript. It replaces the Swift app (0.2: [tessera](https://github.com/hould2005-collab/tessera), cloned at `~/WorkSpace/tessera`), which stays in use until 1.0 does everything it does. Joining the work: [docs/HANDOFF.md](docs/HANDOFF.md).
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) says how 1.0 is built and how far the port has come.
- [docs/0.2/](docs/0.2/) holds 0.2's own architecture and testing notes. That is the behaviour 1.0 has to match. Read the part you are about to port.

## Layout

| Folder | What it holds |
|---|---|
| `src/core` | Pure logic: parsing zellij's and hold's output, the host scripts, the decisions. No Node, DOM or Electron. |
| `src/host` | Node only: processes, ssh, shell channels, the tunnel, polling, files, transfers. |
| `src/app` | Node only: the app's store. Electron's pieces come in as interfaces. |
| `src/main` | Electron: windows and views, menus and keys, notifications, Dock, pasteboard. |
| `src/preload` | The app UI's bridge, and the terminal preload that runs the shims in zellij's page. |
| `src/shims` | The JavaScript run in zellij's page. |
| `src/renderer` | React: sidebar, palette, sheets, viewer, transfer panel. |
| `hold/` | Go, standard library only: `hold`, which keeps terminal sessions running on a host and replays them to the app. Its own module and tests. The packaged app carries its binaries in Resources. |
| `assets/` | Texts kept as files: in `host/`, zellij's `config.kdl` and the fixed sh scripts; the setup prompt. `src/core` imports them with `?raw`. |
| `scripts/` | `build.sh` (build, install, roll back), `release.sh` and `hold.sh` (hold's binaries), with electron-builder's hooks. |
| `test/` | Vitest (`core`, `host`, `app`, `shims`, `scripts`; `thismac` in `test:host`), Playwright (`renderer`, `e2e`, `packaged`), Docker hosts (`hosts`), 0.2's outputs to match (`oracle`), a sample of each data version and of each of hold's protocols the app speaks (`fixtures`). |
| `docs/`, `BACKLOG.md`, `CHANGELOG.md`, `VERSION` | The documents. |

Each `src` folder has its own tsconfig, and `eslint.config.js` sets which folders may import which. That is how `src/core` stays free of Node and the DOM. Don't loosen a boundary to make an import work; move the code instead.

## Commands

- Check: `npm run check` (typecheck each folder, lint, Vitest, and hold's `go vet` and `go test`:
  `npm run check:hold`). It needs Go 1.22 or later, and downloads nothing.
- hold's binaries: `scripts/hold.sh` builds `out/hold/hold-{darwin,linux}-{arm64,amd64}` and
  `manifest.json` (the build id, the protocol version, each binary's size and sha256).
  `scripts/build.sh` runs it, so a build needs Go (1.22 or later) on the PATH: without it,
  or without `out/hold/manifest.json` after it, the build stops and says so rather than
  package an app with no hold. `npm run test:host` and
  `npm run check:hosts` need it run first, for the cases that switch hold on.
- The app in Playwright: `npm run e2e`. The packaged app, built with a test bundle id:
  `npm run e2e:packaged`.
- Build and install: `scripts/build.sh` (`--install`, `--rollback`); releases:
  `scripts/release.sh`. Installing is the owner's: it replaces the app they use.
- Hosts: `npm run test:host` (zellij on this Mac, in a test's own HOME and socket folder) and
  `npm run check:hosts` (Docker hosts through OrbStack, and shellcheck). Both are needed from
  M2 on, as well as `npm run check`.
- Run the dev app: `npm run dev`. It uses the dev profile: its own zellij (in a home of its
  own), folders and port; its data, its host folder and its zellij are named with the dev data
  version (rule 11).
  `TESSERA_HOLDER=hold npm run dev` starts new sessions in hold (dev and test profiles only;
  nothing shows them yet: M7 step 5).
- Which zellij a profile sees: `ZELLIJ_SOCKET_DIR=<its socket folder> zellij list-sessions`. The
  dev profile's, through its own home, `<n>` being `devDataVersion`:
  `ZELLIJ_SOCKET_DIR="${TMPDIR%/}/zm-dev<n>" ~/.config/tessera-dev-<n>/bin/zellij list-sessions`.
- CI (`.github/workflows/ci.yml`) runs `check`, `test:host`, `e2e` and `e2e:packaged` on a macOS runner, and
  `check:hosts` on Linux, where Docker is, on every push and pull request. Every job sets Go
  up from `hold/go.mod`, and those that run hosts or build the app run `scripts/hold.sh` first.

## Rules

1. `main` always builds and passes `npm run check`.
   - Work on a branch (`fix/…`, `feat/…`).
   - Several agents work on this repo. If another one may be using this checkout, work in your own `git worktree`.
   - Merge into `main` only when the check passes.
2. A change someone using the app would notice gets a line under `## Unreleased` in CHANGELOG.md, in the same commit.
3. Keep the documents true:
   - a part that now works differently: `docs/ARCHITECTURE.md`;
   - a problem found but not fixed: `BACKLOG.md`;
   - something checked only partly: "Not yet checked by hand" in `docs/TESTING.md`.
4. Put decisions in `src/core` as functions with Vitest cases, and keep `src/main` and `src/renderer` thin. 0.2's hand-found bugs were app-layer decisions that no check could reach.
5. Hosts: the app installs nothing on a host except these, in the profile's host root (`~/.config/tessera` for the standard profile, `~/.config/tessera-dev-<n>` for dev, `~/.config/tessera-test` for tests):
   - `config.kdl` and `bin/tessera`, which it writes on every connect;
   - for dev only, `bin/zellij`, `bin/shell` and `zellij/` (zellij's own home), which it writes on every connect;
   - `bin/hold`, which it writes when the build id there differs from the app's;
   - a socket in `sockets/` while connected;
   - hold's sockets in `hold/`, which stay while its sessions run.

   `bin/hold` and `hold/` only where hold is switched on: `TESSERA_HOLDER=hold`, which the dev and test profiles read and the standard one never does (M7 step 5). zellij's files (`config.kdl`, and dev's `bin/zellij`, `bin/shell` and `zellij/`) go when zellij does (M7 step 9).

   On a release's host root nothing carries a version: hold's sockets stay in `hold/` across releases, and the app speaks to the servers behind them by their protocol (rule 11).

   Host behaviour changes by changing the app.
   - Host scripts are POSIX `sh`, because hosts may have dash.
   - Every value from the user or the host goes through `shq`.
   - The tests run `sh -n` and `dash -n` on them.
6. zellij is pinned to 0.46.1. The shims depend on its web client, so a new zellij means checking them again (docs/TESTING.md).
7. Profiles. Each has an identity of its own, fixed once and never changed ([docs/ISOLATION.md](docs/ISOLATION.md)), and they never share a folder, a socket, a lock or a bundle id, so a dev app and a release run at once:

   | | standard (releases) | dev | test |
   |---|---|---|---|
   | Bundle id | `local.tessera` | `local.tessera.dev` | `local.tessera.test` |
   | This Mac's folders | `~/Library/{Application Support,Caches,Logs}/Tessera` | `…/Tessera-dev` | under the test's root |
   | Host root, This Mac included | `~/.config/tessera` | `~/.config/tessera-dev-<n>` | `~/.config/tessera-test` |

   - Nothing is 0.2's: 1.0 reads no file or setting 0.2 left. Settings are a file in the data folder, for every profile.
   - Until zellij goes (M7 step 9), the **standard** profile still runs zellij in zellij's own socket folder with its web server on port 8082, as 0.2 does, so it doesn't start while 0.2 runs. Only release builds use it.
   - **dev** and **test** have their own zellij socket folder and ports. Development and tests use these, so they never touch the user's sessions or data.
   - dev's zellij also has a home of its own, so its sessions, ended ones and tokens are never mixed with the user's.
8. Don't commit build products: `node_modules/`, `out/`, `dist/`, `test-results/`.
9. Try changes in the dev profile, not in the user's sessions.
   - Connect a real ssh host only with the user's OK.
   - Close what you open.
   - Say what you couldn't try.
10. Text in the app is plain and short. Comments say why, not what.
11. Everything a build touches outside itself is one of three kinds, each with its rule ([docs/ISOLATION.md](docs/ISOLATION.md)). `npm run check` holds the last two: a change to the data's form, or to the frame table in hold's comments (`hold/main.go`, `hold/link.go`), without a raise fails `test/core/versions.test.ts`, which says which number to raise and which sample to add. It reads the comments, not the frames: a frame changed in code alone isn't seen (BACKLOG), so keep the table true.
    - **Identity** (rule 7): never changed.
    - **Data**, what a later run reads back (state.json, settings.json, agent-tabs.json, usage.json, `Setup Prompt.md`): in `<support>/data-v<D>/`, `dataVersion` in `src/core/profile.ts`. Raise D in the commit after which a build can't read what the last release wrote, with a pure import step from the version before (`dataSteps` in `src/core/data-folders.ts`) and a sample of the new folder (`test/fixtures/data-v<D>/`). The older folder is never written again: it is the rolled-back build's. A change that still reads the old data keeps D. Caches are never imported.
    - **Runtime**, hold's session servers, which outlive the app: `holdProtocol`. The app speaks its own protocol P and, once a release has shipped it, P − 1 (`src/core/hold-window.ts`, the one place for what it does for an older server). A server outside the window is listed as started by an older or a newer Tessera and can be ended, not opened; the app never ends one because of its version. The commit that raises P records a session with the new server (`test/fixtures/hold-p<P>/`), and removes what spoke P − 2 and its sample.

    The **dev** profile pays for no compatibility: its data version, `devDataVersion`, names its data folder on this Mac, its host root and its zellij socket folders, so its runtime carries the version too. Raise it in the commit that makes the dev app unable to use what an older build left:
    - the format of state.json, the settings or the other data files;
    - the files the app writes in the host root, or what they mean;
    - hold's protocol, or what its server does: a session's server keeps the binary it started with, so a new build gets from an older one's servers only what they did then (step 7's agents came from no session that was already running);
    - anything else a build reads back from these folders.

    A dev app at a new version takes its hosts from the newest older one. It ends and removes what older versions left, on this Mac as it starts and on each host as it connects; never a newer version's, nor one whose app is running. The versions before 3 are found under the names they had (`ZellijManager-dev-<n>`, `~/.config/zellij-manager-dev-<n>`). A change that still reads the old data keeps the version.
