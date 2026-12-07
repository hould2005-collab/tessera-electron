# Tessera 1.0, M4: the switch

*Kept as the record of M4. The isolation work ([ISOLATION.md](ISOLATION.md), 2026-12-07) undid
its premise: 1.0 no longer takes 0.2's bundle id, folders, settings or `state.json`. The build,
install and rollback (step 3) stand, under 1.0's own names.*

## Context
- **Done:** M3, on `feat/m3` and the step branches `feat/m3-step6` … `feat/m3-step10`
  (pull requests open into `feat/m3`). The app is at parity with 0.2 in the dev and test
  profiles.
- **M4 lets 1.0 replace 0.2 on a Mac,** and go back:
  - a release build runs as the standard profile, with 0.2's identity, state and settings;
  - it installs over 0.2 the way 0.2's `build.sh --install` does, keeping the app it replaces;
  - `--rollback` puts 0.2 back, and 0.2 finds its state and settings as 1.0 left them.
- **What 0.2 keeps, and where** (`~/WorkSpace/tessera`):
  - `~/Library/Application Support/ZellijManager/state.json` and `Setup Prompt.md`. 1.0 already
    reads and writes them in 0.2's form (`state-file`, checked against 0.2's own decoder).
  - UserDefaults, domain `local.zellij-manager`, from `AppModel.swift`: `SidebarHidden` (bool),
    `SidebarWidth` (double), `LastAgent` (string), `RecentSessions` (string array),
    `TerminalFontDelta` (integer), `HoverPreviewMode` (string).
  - The window's frame, which SwiftUI's `Window("Tessera", id: "main")` keeps through AppKit's
    frame autosave.
  - On hosts: `~/.config/zellij-manager` (config.kdl, `bin/tessera`, sockets). Each app writes
    its own on every connect, so a host follows the app that last connected.
- **This Mac has no 0.2 installed** and no `local.zellij-manager` defaults, no signing identity
  (0.2 is ad-hoc signed too), and nothing on port 8082.

### Decided here
- **Nothing with 0.2's identity runs on this Mac,** in tests or by me. Launching any app with
  the bundle id `local.zellij-manager` makes that defaults domain (Electron writes keys of its
  own at launch) and registers it with LaunchServices, whatever the profile. So the tests build
  the app with a test bundle id, `local.zellij-manager.test`, and only the owner's release
  build carries 0.2's. Running that one is the switch, and the switch is the owner's.
- **Nothing is installed into /Applications by me.** The scripts are tested against temporary
  folders, with stand-ins for `osascript`, `pgrep`, `pkill` and `open`.
- **Ad-hoc signed, as 0.2,** by electron-builder itself (`identity: "-"`, no hardened runtime,
  so its default entitlements do nothing), with everything put in before it signs: an
  afterPack hook takes out Electron's `default_app.asar` first. A Developer ID and notarisation
  are not part of M4.
- **One version:** `VERSION`. `package.json`'s version follows it (a check says so), and the
  build passes it to electron-builder.

## Steps
Each step is a commit on `feat/m4`, with its docs (AGENTS.md rule 3), reviewed before it is
committed.

### 1. Settings in UserDefaults
- **`src/core/defaults-keys.ts`:** each settings key and its UserDefaults type: 0.2's six, as
  above, and 1.0's own: `FavoriteSessions` and `SessionOrder` (string arrays) and `WindowFrame`
  (a dictionary of four numbers). A key not in the table is a programming error.
- **What UserDefaults gives back** through Electron is never "missing": `getUserDefault` reads
  a missing key as its type's zero, and coerces ("300" read as a double is 300). So 0.2's own
  defaults (`SidebarWidth` 260, `LastAgent` "claude", `HoverPreviewMode` "automatic") are
  registered first (`registerDefaults`, a domain that is never saved), before the store reads
  anything; the others' zeros are already the store's defaults. An empty string or dictionary
  reads as missing, and an array with anything but strings in it too.
- **`src/app/defaults-settings.ts`:** `DefaultsSettings implements Settings` over a `Defaults`
  interface (Electron's `systemPreferences` has its four methods). A value of the wrong type is
  never written, so 0.2 never reads a key in a type it doesn't expect. Writes go straight
  through; UserDefaults keeps them.
- **Which settings a profile uses:** the standard profile `DefaultsSettings`, in the bundle's
  domain, which is 0.2's. The dev and test profiles keep `FileSettings`, except that
  `TESSERA_TEST_DEFAULTS=1` gives the test profile `DefaultsSettings`, for the packaged test
  app, whose domain is `local.zellij-manager.test`.
- **0.2's window frame:** when `WindowFrame` isn't set, the window opens where 0.2's was. AppKit
  keeps it as `NSWindow Frame <name>`: "x y width height", then a screen rectangle, in points
  from the bottom left of the main screen. It is flipped with the main display's full height.
  The name is tried as `main`, then `main-AppWindow-1`; a wrong guess only opens the window
  centred, and the name is checked on the owner's Mac (`defaults read`). 1.0 never writes or
  removes `NSWindow Frame *`.
- **Tests:**
  - Vitest: the table against 0.2's keys and types; `DefaultsSettings` over a stand-in that
    reads missing keys as zeros, as Electron does; the frame string's parsing and the flip.
  - The packaged test app (step 3) runs with `DefaultsSettings`: a setting changed in the
    window is in the `local.zellij-manager.test` domain (`defaults export`), and the app
    started again reads it. Where swiftc is, 0.2's own reads (`bool(forKey:)`,
    `object(forKey:) as? CGFloat`, `string(forKey:)`, `stringArray(forKey:)`,
    `integer(forKey:)`) on that domain get back what 1.0 wrote. The domain is deleted after.

### 2. The standard profile in a packaged build
- **Refused while 0.2 runs.** 0.2 and 1.0 can't run at once: they share port 8082, `mac.sock`,
  the defaults and state.json, and `CommandServer.listen` takes over a socket it finds. The
  standard profile refuses to start, saying why, when:
  - a process's executable is named `ZellijManager` (0.2's, installed, built in
    `.build/release`, or from `swift run`); `standardConflict` in `src/core` decides from a
    process list, main reads `ps`;
  - or `mac.sock` answers a connection (a 0.2 still starting, or one this check missed).
  The other way round, 0.2 started while 1.0 runs, 0.2 doesn't check: it takes `mac.sock`, and
  both write state.json. That is written down in SWITCH.md, with what it looks like (`tessera`
  answered by 0.2). The single-instance lock already keeps a second 1.0 out.
- **The refusal of the standard profile goes,** for a packaged build only. An unpackaged run
  asking for it is refused.
- **The build's identity, as 0.2's:** the version from `VERSION`, the build number (commits on
  the branch) and the commit (with `-dirty`), in the Info.plist (`CFBundleShortVersionString`,
  `CFBundleVersion`, `TesseraCommit`) and in `build-info.json` in the app's resources. Whenever
  `build-info.json` is there, the Written by stamp and About say "Tessera 1.0.0 (build 412,
  1a2b3c4)", as 0.2's do, with the profile after it when it isn't the standard one; without it
  (unpackaged), "Tessera 1.0.0 (dev)".
- **Tests:** Vitest for `standardConflict`, `chooseProfile` (packaged or not, each profile,
  `TESSERA_PROFILE` unset) and the stamp.

### 3. The build, install and rollback
- **`scripts/build.sh`,** doing what 0.2's `build.sh` does, with the same paths, so either app
  can replace the other and roll back to it:
  - `electron-vite build`, then electron-builder (`--mac --dir`, config in
    `electron-builder.json`): app id `local.zellij-manager`, product and executable name
    Tessera, 0.2's icon (`assets/AppIcon.icns`), node-pty unpacked from the asar (with
    `spawn-helper`'s exec bit), Electron from `node_modules` (no download), no rebuild of
    native modules, `LSMinimumSystemVersion` 14.0, `NSSupportsAutomaticTermination` false. The
    version, build number, commit and `build-info.json` are passed in, so it signs last.
  - `dist/Tessera.app` (`dist/` is ignored by git).
  - `--install`: quits the installed app (`tell application id "local.zellij-manager" to quit`,
    only when its process runs; ended after 10 s, longer than 1.0's 4 s wait at quit), moves it
    to `~/Library/Application Support/ZellijManager/Previous/Tessera.app`, copies the new one
    in, and opens it again if it was running. `--rollback` swaps the installed app and the kept
    one. Both as 0.2's.
  - For the tests only: `TESSERA_BUNDLE_ID` and `TESSERA_DIST` build a test app elsewhere;
    `TESSERA_APPLICATIONS` and `TESSERA_KEEP` move the installed and kept apps;
    `TESSERA_BUILT` installs an app already built.
- **`scripts/release.sh`,** as 0.2's: from a clean `main`, with a CHANGELOG section for the
  version in `VERSION`: `npm run check`, `npm run test:host`, `npm run e2e`,
  `npm run e2e:packaged`, `scripts/build.sh --install`, then the tag `v<version>`.
- **Tests:**
  - `test/scripts/build.test.ts` (Vitest, sh, `TESSERA_BUILT` with stand-in apps, and
    stand-ins for `osascript`, `pgrep`, `pkill` and `open` on PATH that record their calls):
    install into an empty folder; install over an app, which is kept; an app running is quit
    and opened again; rollback, and rollback again; rollback with nothing kept fails with its
    message. `sh -n` and `dash -n`.
  - `test/packaged/packaged.spec.ts`, `npm run e2e:packaged`: builds the test app
    (`local.zellij-manager.test`, in `dist/test/`) and launches it in the test profile, with
    `--use-mock-keychain`: its Info.plist and `build-info.json`, `codesign --verify --deep
    --strict`; the stamp (the app's name, as About and the Written by line give it) is the
    build's; This Mac connects and a
    session's terminal loads (the preloads and shims from the asar); node-pty from
    `app.asar.unpacked` runs a pty; settings in UserDefaults (step 1); quitting leaves nothing
    running. Afterwards the test app is unregistered from LaunchServices and its defaults
    domain deleted.
  - CI runs `e2e:packaged` on the macOS job.

### 4. The switch, written down
- **`docs/SWITCH.md`, and HANDOFF.md:** how to switch on the owner's Mac (quit 0.2,
  `scripts/build.sh --install`), what to look at first, and how to go back
  (`scripts/build.sh --rollback`). What 1.0 leaves that 0.2 ignores: the keys Electron writes
  in the domain, `WindowFrame`, `FavoriteSessions`, `SessionOrder`, and the `Chromium/` folder
  under `ZellijManager/`. What happens if 0.2 is started while 1.0 runs.
- **What only the owner can check** goes in TESTING.md's "Not yet checked by hand", for M4:
  - the switch on a Mac with 0.2's state, settings and window frame (the frame's key name);
  - 1.0 started from the Finder and the Dock (a bare PATH and environment);
  - input methods, real keys, a Finder drag, notifications (an ad-hoc signed app may be asked
    for permission again), the Dock's badge, and the keychain (Chromium's "Tessera Safe
    Storage", which a new ad-hoc signature may ask about again);
  - zellij's real default socket folder with a web server 0.2 started;
  - a rollback to 0.2 after using 1.0 for a while, and back.
- **Then** the Swift repository is frozen, which is the owner's.

## Not in M4
- A Developer ID, notarisation, a DMG and updates.

## Verification
- `npm run check`, `npm run e2e`, `npm run test:host` and `npm run e2e:packaged` pass here;
  `npm run check:hosts` on CI.
- Nothing in `/Applications`, `~/Library/Application Support/ZellijManager`,
  `~/.config/zellij-manager`, the `local.zellij-manager` defaults or LaunchServices' list of
  apps with that id is made or changed on this Mac by M4's work.
