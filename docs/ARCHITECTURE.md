# Architecture

How Tessera 1.0 is built. 0.2's behaviour, which 1.0 matches, is in
[0.2/ARCHITECTURE.md](0.2/ARCHITECTURE.md).

## Where the port stands

| Milestone | What | State |
|---|---|---|
| M0 | Scaffold, `npm run check`, two spikes (zellij isolation; zellij's page in Electron) | in progress |
| M1 | `src/core`: ZMCore and the app layer's decisions, with every zm-check case | not started |
| M2 | `src/host` and `src/app`: connections, polling, transfers, the store | not started |
| M3 | The Electron app at parity | not started |
| M4 | Switch: the standard profile, install and rollback, checks by hand | not started |
| M5 | Codex and agy GUI | not started |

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

## Profiles

A profile fixes everything that touches the outside world: the bundle id, the folders (userData, Chromium's own data, Logs, Caches, the config folder on the Mac and on hosts), the zellij socket folder, the web port, the `tessera` socket and the single-instance lock.

| Profile | Used by | Settings |
|---|---|---|
| `standard` | releases | 0.2's: `local.zellij-manager`, `ZellijManager` folders, `~/.config/zellij-manager`, port 8082, `mac.sock`, zellij's default socket folder |
| `dev` | `npm run dev` | `local.zellij-manager.dev`, `ZellijManager-dev` folders, `~/.config/zellij-manager-dev`, port 8182, its own zellij socket folder |
| test | tests | temp folders and free ports, per test |

Every command the app runs on this Mac gets `localEnvironment` (`src/core/environment.ts`):
- the install places are added to PATH;
- zellij's, Electron's, Vite's and npm's variables are left out;
- the profile's socket folder is set.

So a dev app started from inside a zellij pane can't act on that session.

## zellij's page inside Electron *(planned; M0 Spike B checks it)*

- **Views and partitions.** Each open session is a `WebContentsView` with `backgroundThrottling: false`, in an in-memory partition for its host.
  - Hosts can't share a partition: every host's web server is on 127.0.0.1 at its own port, and cookies ignore ports.
  - The login cookie is set with `cookies.set`: HttpOnly, SameSite=Strict, Path=/.
- **Shims.** The terminal preload runs each shim in the page's own world with `contextBridge.executeInMainWorld`, before zellij's `app.js`. zellij's CSP (`default-src 'self'`) would block a `<script>` tag.
  - A shim is a self-contained function; values come in as arguments.
  - `window.webkit.messageHandlers.*` is exposed with `exposeInMainWorld`, so the shims keep 0.2's calls.
- **Navigation.** Main-frame loads pass through the partition's `webRequest.onBeforeRequest`. Its callback can wait, so a reload of an ended session can be refused after asking the host, as 0.2 does.
- **Overlays.** Views draw above the window's page, so the palette, sheets and alerts go in a full-window overlay view. The transfer panel goes in a corner one.
- **The viewer** is a view of its own with its own partition and no preload, because HTML files run their own scripts there.

## Milestones after M0

Their plans are written when they're reached. The outline:
- **M1:** port ZMCore file by file, every zm-check case becoming a Vitest case. Scripts and `config.kdl` match 0.2's byte for byte.
- **M2:** port the host runtime and the store. Test them against this Mac (test profile) and Docker hosts (Debian with dash, Alpine with busybox).
- **M3:** the app at parity, driven end to end by Playwright.
- **M4:** the standard profile, reading 0.2's `state.json` and settings, with install and rollback.
- **M5:** Codex through `codex app-server` (its daemon, over ssh) and agy through `agy acp`.
