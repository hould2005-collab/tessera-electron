# Switching from 0.2 to 1.0, and back

For the owner, on the Mac where 0.2 is in use. Nothing here has been tried on such a Mac yet:
what to look at is in [TESTING.md](TESTING.md), "Not yet checked by hand", under M4.

## What carries over

1.0 is built with 0.2's bundle id (`local.zellij-manager`) and runs as the standard profile,
so it finds what 0.2 left:
- **The saved state:** `~/Library/Application Support/ZellijManager/state.json` (hosts, their
  order, the folders you opened) and `Setup Prompt.md`. 1.0 reads and writes them in 0.2's form.
- **The settings,** in UserDefaults: the sidebar's width and whether it is hidden, the font size,
  hover previews, ⌘T's agent and the recent sessions. 1.0 writes each in the type 0.2 reads.
- **The window's place:** the first time, 1.0 opens where 0.2's window was; after that it keeps
  its own.
- **Logs and caches:** both apps write `web.log`, `install.log` and `commands.log` in
  `~/Library/Logs/ZellijManager`, and use `~/Library/Caches/ZellijManager` (files on their way
  to a host, the relay).
- **Hosts:** the same `~/.config/zellij-manager` on each, the same port (8082) and `mac.sock`.
  Sessions keep running on their hosts through the switch. Each app writes its own `config.kdl`
  and `bin/tessera` on every connect, so a host has the one from the app that last connected
  (`grep "Written by" ~/.config/zellij-manager/config.kdl` says which).

## Before the first switch

Keep copies, since nothing here has been tried on your Mac:
```bash
cp -R ~/Library/Application\ Support/ZellijManager ~/ZellijManager-before-1.0
```
```bash
defaults export local.zellij-manager ~/ZellijManager-before-1.0/settings.plist
```
```bash
ditto /Applications/Tessera.app ~/ZellijManager-before-1.0/Tessera-0.2.app
```
The last one matters: `scripts/build.sh` keeps only the app the last install replaced (below).

## Switching

1. Let any file transfers finish, then quit 0.2. 1.0 won't start while 0.2 runs, and says so.
   (`build.sh` quits it for you, but ends it after 10 s if it hasn't gone.)
2. In this repository, on the commit you want:
   ```bash
   scripts/build.sh --install
   ```
   It builds `dist/Tessera.app`, quits whatever Tessera is running, moves `/Applications/Tessera.app`
   (0.2) to `~/Library/Application Support/ZellijManager/Previous/Tessera.app`, and copies 1.0 in.
3. Open Tessera. About Tessera gives the version in `VERSION`, the build number and the commit,
   such as "1.0.0 (build 412, 1a2b3c4)".

What to look at first: your hosts and their sessions in the sidebar, the sidebar's width, the
font size, ⌘T's agent, the recent sessions in ⌘K, and where the window opened. macOS may ask
again about notifications. The keychain: 0.2 has no keychain item, so the first 1.0 makes
"Tessera Safe Storage" without asking; each later 1.0 build has a new ad-hoc signature, so
macOS may ask whether it may read that item.

## Going back

```bash
scripts/build.sh --rollback
```

It swaps the installed app and the kept one, so 0.2 is back in `/Applications` and 1.0 is kept;
the same command again swaps them back. 0.2's own `./build.sh --rollback` does the same swap,
but waits only 5 s for the app to quit before ending it: quit 1.0 yourself first, so it has time
to let go of its hosts.

**Only one app is kept:** the one the last install replaced. After a second
`scripts/build.sh --install` (a newer 1.0), the kept app is the first 1.0, and 0.2 is gone from
`Previous`. Then get 0.2 back from your copy, or build it:
```bash
cd ~/WorkSpace/tessera && ./build.sh --install
```

0.2 then finds the state and settings as 1.0 left them, with two differences:
- **Full Access** (Host menu, "Full Access for tessera") is 1.0's: 0.2 drops it from
  `state.json` the next time it saves. Back on 1.0, give it again to the hosts that had it.
- 0.2 doesn't limit what a host's `tessera` reaches: while 0.2 runs, every host's `tessera`
  reaches every host, as it always did.

## What 1.0 leaves that 0.2 doesn't use

All harmless to 0.2:
- In the settings: `FavoriteSessions`, `SessionOrder` and `WindowFrame` (1.0's), and keys
  Electron writes for itself (such as `NSTreatUnknownArgumentsAsOpen`, `AppleTextDirection`).
  1.0 never changes `NSWindow Frame …`, which is 0.2's window place.
- `fullAccess` on hosts in `state.json`, until 0.2 next saves it.
- `~/Library/Application Support/ZellijManager/Chromium`: the web views' data.
- On a host, `~/.config/zellij-manager/sockets/hosts/`, where a host's `tessera` reaches 1.0.
- `state <date> unreadable.json` beside `state.json`, if 1.0 ever found it unreadable and
  started afresh.

## Don't run both

1.0 refuses to start while 0.2 runs. The other way round isn't stopped: 0.2 started while 1.0
runs takes `mac.sock` (then `tessera` on This Mac answers from 0.2), and both write
`state.json` and the settings, the last to quit winning. Quit one before opening the other.
