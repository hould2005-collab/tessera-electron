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
| `test/` | Vitest (`core`, `host`, `app`, `shims`, `scripts`; `thismac` in `test:host`), Playwright (`renderer`, `e2e`, `packaged`), Docker hosts (`hosts`), the agent CLIs installed here (`agents`, `check:agents`), 0.2's outputs to match (`oracle`). |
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
- The agent CLIs installed on this Mac: `npm run check:agents` runs Codex, agy and Claude Code
  against the app, with stand-in models, in a test HOME of their own. It is never in CI. Run it
  after one of them updates and before a release (docs/TESTING.md).
- Run the dev app: `npm run dev`. It uses the dev profile: its own zellij (in a home of its
  own), folders and port, named with the dev data version (rule 11).
  `TESSERA_HOLDER=hold npm run dev` starts new sessions in hold (dev and test profiles only;
  nothing shows them yet: M7 step 5).
- Which zellij a profile sees: `ZELLIJ_SOCKET_DIR=<its socket folder> zellij list-sessions`. The
  dev profile's, through its own home, `<n>` being `devDataVersion`:
  `ZELLIJ_SOCKET_DIR="${TMPDIR%/}/zm-dev<n>" ~/.config/zellij-manager-dev-<n>/bin/zellij list-sessions`.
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
5. Hosts: the app installs nothing on a host except these, in the profile's config folder (`~/.config/zellij-manager` for the standard profile, `~/.config/zellij-manager-dev-<n>` for dev):
   - `config.kdl` and `bin/tessera`, which it writes on every connect;
   - for dev only, `bin/zellij`, `bin/shell` and `zellij/` (zellij's own home), which it writes on every connect;
   - `bin/hold`, which it writes when the build id there differs from the app's;
   - a socket in `sockets/` while connected;
   - hold's sockets in `hold/`, which stay while its sessions run.

   `bin/hold` and `hold/` only where hold is switched on: `TESSERA_HOLDER=hold`, which the dev and test profiles read and the standard one never does (M7 step 5).

   Host behaviour changes by changing the app.
   - Host scripts are POSIX `sh`, because hosts may have dash.
   - Every value from the user or the host goes through `shq`.
   - The tests run `sh -n` and `dash -n` on them.
6. zellij is pinned to 0.46.1. The shims depend on its web client, so a new zellij means checking them again (docs/TESTING.md).
7. Profiles:
   - **standard** keeps 0.2's identity: bundle id `local.zellij-manager`, the `ZellijManager` folders, port 8082 and `mac.sock`. Settings, permissions and host configs depend on them. Only release builds use it.
   - **dev** and **test** have their own zellij socket folder, folders and ports. Development and tests use these, so they never touch the user's sessions, nor the Swift app's web server, `config.kdl` or `mac.sock`.
   - dev's zellij also has a home of its own, so its sessions, ended ones and tokens are never mixed with the user's.
8. Don't commit build products: `node_modules/`, `out/`, `dist/`, `test-results/`.
9. Try changes in the dev profile, not in the user's sessions.
   - Connect a real ssh host only with the user's OK.
   - Close what you open.
   - Say what you couldn't try.
10. Text in the app is plain and short. Comments say why, not what.
11. The dev profile's data carries a version, `devDataVersion` in `src/core/profile.ts`: its folders on this Mac and on hosts and its zellij socket folders are named with it. Raise it in the commit that makes the dev app unable to use what an older build left:
    - the format of state.json or the settings;
    - the files the app writes in the host folder, or what they mean;
    - hold's protocol, or what its server does: a session's server keeps the binary it started with, so a new build gets from an older one's servers only what they did then (step 7's agents came from no session that was already running);
    - anything else a build reads back from these folders.

    A dev app at a new version takes its hosts from the newest older one. It ends and removes what older versions left, on this Mac as it starts and on each host as it connects; never a newer version's, nor one whose app is running. A change that still reads the old data keeps the version.
