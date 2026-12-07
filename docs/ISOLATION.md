# Isolation and versions, from 1.0 on

*Agreed with the owner on 2026-12-07. Nothing here is built yet. The changes it lists to
AGENTS.md, ARCHITECTURE.md and M7-PLAN.md are made with the code.*

## Why

1.0 was to replace 0.2 in place. It kept 0.2's bundle id, folders, state.json form, settings
in UserDefaults, port and `mac.sock`, and zellij sessions were to keep working through the
switch and beside hold's (M7-PLAN, Constraints; steps 8 and 9). That compatibility serves one
switch, the owner's own. Its cost lasts for years.

So the owner backs 0.2 up, removes it and ends its sessions by hand (the last section). 1.0
starts clean, as the first version that has to look after what it leaves. This document is the
rule every version after it follows. The dev profile's data versions (AGENTS.md rule 11) were
the trial of it.

## Three kinds of thing, three rules

Everything a build of the app touches outside itself is one of these:

| Kind | What | Rule |
|---|---|---|
| Identity | bundle id, app name, root folders, profile names | fixed once, never changed |
| Data | what a later run reads back: state, settings, agent tabs, the setup prompt | a data version D, with folders of its own, imported one way |
| Runtime | what outlives the app: hold's session servers, and what the app keeps inside them | hold's protocol P: the app speaks its own and the one before |

Everything else is derived and needs no version: files written on every connect (`bin/tessera`,
the host's config), `bin/hold` (written when its build id differs), sockets that last one run
of the app, logs, caches.

The dev profile uses the same three, with one change: its runtime carries D too, and a new D
ends the old runtime instead of speaking to it. Dev never pays for compatibility. A release
pays only for runtime.

## Identity

Chosen once (2026-12-07), since nothing has to match 0.2 any more:

| | standard (releases) | dev | test |
|---|---|---|---|
| Bundle id | `local.tessera` | `local.tessera.dev` | `local.tessera.test` |
| This Mac's folders | `~/Library/{Application Support,Caches,Logs}/Tessera` | `…/Tessera-dev` | under the test's root |
| Host root, This Mac included | `~/.config/tessera` | `~/.config/tessera-dev-<D>` | `~/.config/tessera-test` |

- macOS keeps notification and other permissions by bundle id. The new id asks for them once,
  and never again.
- Profiles never share a folder, a socket, a lock or a bundle id, so a dev app and a release
  run at once. `localEnvironment` already leaves out `TESSERA_*`, so a dev app started in a
  release pane doesn't act on that session.
- Every socket path stays within its budget (`src/core/socket-paths.ts`, checked per profile).
- The only port a profile has today is zellij's web port. It goes with zellij.

## Data: a version D, imported one way

- Data a later run reads back lives in `<support>/data-v<D>/`: `state.json`, `settings.json`
  (settings move out of UserDefaults for every profile), `agent-tabs.json`, `Setup Prompt.md`.
- **D is raised** when a build can't read what the last release wrote. A change that still
  reads the old data keeps D.
- **Import.** A build whose `data-v<D>` isn't there imports the newest older one. It runs one
  pure function per step (`v1 → v2 → …`, in `src/core`) and writes the result as
  `data-v<D>`. The older folder is never written again.
- **Rollback.** The release before keeps its folder until the next D, so `build.sh --rollback`
  finds its data whole. What was changed in the newer version since the upgrade is not in it.
- **Upgrading again after a rollback.** The newer build finds that the older folder has
  changed since its import (each save stamps a count, and the import keeps the count it took).
  Then it imports again: what the owner used last wins. The `data-v<D>` it replaces is renamed
  aside ("data-v<D> <date> replaced") and not read.
- **Clean-up.** At start, folders older than the newest older one are removed. A newer one is
  never touched: it is a rolled-back build's future.
- **Caches** are never imported. A cache whose form doesn't match is emptied.
- **Dev** imports only the hosts (`seededState`) and removes every older version, as it does now.

## Runtime: hold's protocol P, the app's and the one before

hold's servers outlive the app by design. A server keeps the binary it started with, for weeks,
and an app update must not cut it off. Today the app keeps no terminal for a server of another
protocol (`holdSpeaks`), which is right for dev and wrong for a release.

- **On hosts nothing carries D.** hold's sockets stay in `<host root>/hold/` across releases.
- **Every server says its protocol and build** (hello, `hold list`). The app speaks its own P
  and P − 1, its window:
  - **P and P − 1:** used fully. A feature an older server lacks is found from what the
    server says, never guessed from the number. This is today's way: `m` goes only to a pane
    whose JSON has `attention`, and protocol 3 refuses a frame it doesn't know.
  - **P − 2 and older:** listed as "Started by an older Tessera". It can be ended, not opened.
  - **Above the app's P** (after a rollback): listed as "Started by a newer Tessera". It can be
    ended, not opened.
  - The app never ends a session on its own because of its version. That is only dev's rule.
- **The compatibility lives in the app** (`src/core`, beside `hold-frames.ts`), in one place,
  for P − 1. `hold link` relays frames by their length and reads nothing
  else. It is always the build of the app that connected (`bin/hold` is written on connect),
  so the link and the app always agree.
- **The window moves with P** (decided 2026-12-07). The change that raises P removes what
  spoke P − 2, and its sample. A session that lived through two raises loses only being
  opened: its programs run on until it is ended. Nothing has to be remembered or checked by
  hand.
- **Data the app keeps inside a server** follows the same rule with a version of its own. The
  layout blob already does (`layoutVersion`, `readLayout`): an older form is read, a newer one
  is shown flat and never written over. A pane's `tag` and `place` get the same.
- **Two Macs with different builds** connected to one host each write their own `bin/hold`.
  Each link matches its own app, and each app opens the servers in its own window. That is
  enough; nothing more is planned for it.

## The checks that hold it

"Raise the version when the format changes" can't rest on memory:
- **Samples.** Every released D keeps a sample of its folder in `test/fixtures/data-v<k>/`, and
  a test imports each one up to the current D. P and P − 1 each keep a recorded session in
  `test/fixtures/hold-p<k>/`, which the app's side of that protocol is run against. The
  change that raises P records the new one with the server it builds, and removes P − 2's.
  The guard checks that there are exactly these two.
- **A guard.** A test compares a digest of the data's schemas (state, settings, agent tabs) and
  of hold's frame table with the digest written down for the current D and P. A change to
  either without a raise fails `npm run check` and says which number to raise and which sample
  to add.
- **One decision.** What to do with each thing found (a data folder, a server, a cache, in
  which profile) is one function in `src/core` with Vitest cases, as `dev-spaces.ts` is today
  (AGENTS.md rule 4): keep, import, remove, use, show as older or newer, end (dev only).

## What it changes

Made with the code:
- **AGENTS.md:**
  - rule 5: the host root and its files; zellij's go;
  - rule 6 goes with zellij;
  - rule 7: the identities above;
  - rule 11 becomes the three rules here, for every profile.
- **M7-PLAN.md:**
  - the constraint that zellij sessions keep working through the switch goes;
  - step 8 (both kinds side by side) is dropped;
  - step 9 (zellij goes) comes before the release, so a release is hold only.
  - hold first has to cover what the owner uses: `tessera` on hold sessions (the rest of
    step 7), and whatever else the owner names. hold has no resurrect: a session that ended
    is gone, and nothing is added for it (decided 2026-12-07).
- **SWITCH.md** is replaced by the owner's clean-up below.
- **ARCHITECTURE.md:**
  - "Profiles" is rewritten;
  - so is "The app's state" (state.json is written in 1.0's own form, no longer byte for
    byte as 0.2 wrote it);
  - hold's section gets the window.
- **Code:**
  - `profile.ts` (the identities; D for every profile);
  - `dev-spaces.ts` becomes the decision for every profile;
  - settings move to files (`FileSettings`), and `defaults-settings` goes;
  - hold's older protocols get their place in `src/core`;
  - the samples and the guard are added.

## The owner's clean-up of 0.2

By hand, before the first 1.0 release:
1. Copy what you want to keep: `~/Library/Application Support/ZellijManager` (the hosts are in
   `state.json`), `defaults export local.zellij-manager`, and 0.2's app.
2. End the zellij sessions 0.2 started, running and ended, on This Mac and on each host. Name
   them one by one. 0.2 used your own zellij, so a command that ends every session ends your
   own as well.
3. On each host, remove `~/.config/zellij-manager`, and stop zellij's web server if one is left
   on port 8082.
4. On this Mac, remove `~/Library/{Application Support,Caches,Logs}/ZellijManager`,
   `defaults delete local.zellij-manager`, and 0.2's app.

## Decided

- 2026-12-07: the app speaks hold's protocol P and P − 1, and the window moves with P.
- 2026-12-07: no resurrect. A hold session that ended, a host restart included, is gone, and
  nothing in the app or in hold keeps its layout for one.
- 2026-12-07: the names in Identity.
- 2026-12-07: 1.0 imports nothing of 0.2. The owner adds the hosts again by hand, from the
  copy of `state.json` in the clean-up's step 1.
