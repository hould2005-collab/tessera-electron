#!/bin/sh
# Builds dist/Tessera.app (ad-hoc signed) and installs it in /Applications, keeping the app it
# replaces.
#
#   scripts/build.sh              build
#   scripts/build.sh --install    build, then replace /Applications/Tessera.app with it; the app
#                                 it replaces is kept for --rollback. Its data is kept too:
#                                 each data version has a folder of its own (docs/ISOLATION.md).
#                                 Quits Tessera first and opens it again if it was running.
#                                 Sessions keep running on their hosts.
#   scripts/build.sh --rollback   put back the app the last install replaced (again: undo that)
#
# The bundle carries the version in VERSION, the build number (commits on the branch) and the
# commit it was built from ("-dirty" when built from uncommitted changes): About shows them,
# and each host's config says which build wrote it.
#
# For the tests only: TESSERA_BUNDLE_ID and TESSERA_DIST build an app with another bundle id
# in another folder; TESSERA_APPLICATIONS and TESSERA_KEEP move the installed and kept apps;
# TESSERA_BUILT installs an app already built instead of building one.
set -eu

usage="Usage: scripts/build.sh [--install | --rollback]"
case "$#:${1:-}" in
  0: | 1:--install | 1:--rollback) ;;
  *) echo "$usage" >&2; exit 2 ;;
esac

# Paths given relative to where it was started, before it moves to the repository.
absolute() { case "$1" in /*) printf '%s\n' "$1" ;; *) printf '%s\n' "$PWD/$1" ;; esac; }
if [ -n "${TESSERA_BUILT:-}" ]; then TESSERA_BUILT=$(absolute "$TESSERA_BUILT"); fi
if [ -n "${TESSERA_APPLICATIONS:-}" ]; then TESSERA_APPLICATIONS=$(absolute "$TESSERA_APPLICATIONS"); fi
if [ -n "${TESSERA_KEEP:-}" ]; then TESSERA_KEEP=$(absolute "$TESSERA_KEEP"); fi
cd "$(dirname "$0")/.."

name="Tessera"
standard_id="local.tessera"
bundle_id="${TESSERA_BUNDLE_ID:-$standard_id}"
dist="${TESSERA_DIST:-dist}"
app="${TESSERA_BUILT:-$dist/$name.app}"
installed="${TESSERA_APPLICATIONS:-/Applications}/$name.app"
keep="${TESSERA_KEEP:-$HOME/Library/Application Support/Tessera/Previous}"
previous="$keep/$name.app"

# A test build must never replace the real app, nor the kept one.
case "${TESSERA_APPLICATIONS:+a}${TESSERA_KEEP:+k}" in
  a | k) echo "TESSERA_APPLICATIONS and TESSERA_KEEP go together." >&2; exit 2 ;;
esac
if [ "${1:-}" != "" ] && [ "$bundle_id" != "$standard_id" ] && [ -z "${TESSERA_APPLICATIONS:-}" ]; then
  echo "A build with the bundle id $bundle_id isn't installed in /Applications: set TESSERA_APPLICATIONS." >&2
  exit 2
fi
was_running=0

# By its folder, whatever its executable is called.
running() { pgrep -f "$installed/Contents/MacOS/" >/dev/null 2>&1; }

# Quits the installed app; was_running says whether it was.
quit_app() {
  was_running=0
  running || return 0
  was_running=1
  # By the id it has, not the new one's: the app replaced may be 0.2 (local.zellij-manager).
  quit_id="$(plist CFBundleIdentifier "$installed" 2>/dev/null || true)"
  osascript -e "tell application id \"${quit_id:-$bundle_id}\" to quit" >/dev/null 2>&1 || true
  # Longer than 1.0 waits at quit for its hosts to let go (4 s).
  wait_gone 40
  # A sheet that is open keeps it from quitting: nothing is lost by ending it.
  if running; then pkill -f "$installed/Contents/MacOS/" || true; wait_gone 20; fi
}

# Waits up to $1 quarter seconds for the installed app to be gone: opened again while the old
# one is still there, the new one would find the profile taken and exit.
wait_gone() {
  i=0
  while running && [ "$i" -lt "$1" ]; do sleep 0.25; i=$((i + 1)); done
}

reopen_app() {
  if [ "$was_running" = 1 ]; then open -a "$installed"; fi
}

plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$2/Contents/Info.plist"; }

# An app without hold's binaries looks whole and starts, and then can't put hold on a host.
has_hold() { [ -s "$1/Contents/Resources/hold/manifest.json" ]; }

# Stops after a step that failed, opening the app again if it was quit for it.
fail() {
  echo "$1" >&2
  reopen_app
  exit 1
}

if [ "${1:-}" = "--rollback" ]; then
  [ -d "$previous" ] || { echo "No earlier build is kept in $keep." >&2; exit 1; }
  tmp="$keep/swap.app"
  if [ -e "$tmp" ]; then
    echo "$tmp is left from a rollback that failed: it is the app that was installed then. Put it back, then try again." >&2
    exit 1
  fi
  quit_app
  had=0
  if [ -d "$installed" ]; then
    mv "$installed" "$tmp" || fail "Couldn't move $installed aside; nothing changed."
    had=1
  fi
  if ! mv "$previous" "$installed"; then
    # A move across volumes that stopped part way leaves a part.
    rm -rf "$installed"
    if [ "$had" = 1 ] && ! mv "$tmp" "$installed"; then
      fail "Couldn't put back $previous, nor the app that was installed: it is at $tmp."
    fi
    fail "Couldn't put back $previous; $installed is as it was."
  fi
  if [ "$had" = 1 ]; then
    mv "$tmp" "$previous" || fail "Put back $previous, but the app it replaced is left at $tmp."
    echo "Put back $(plist CFBundleShortVersionString "$installed") (build $(plist CFBundleVersion "$installed")); scripts/build.sh --rollback again undoes this."
  else
    echo "Put back $(plist CFBundleShortVersionString "$installed") (build $(plist CFBundleVersion "$installed")); nothing was installed, so nothing is kept."
  fi
  reopen_app
  exit 0
fi

if [ -z "${TESSERA_BUILT:-}" ]; then
  # Said before anything is built, not as "go: not found" half way.
  command -v go >/dev/null 2>&1 || { echo "A build needs Go, for hold's binaries (scripts/hold.sh): no go on the PATH." >&2; exit 1; }
  version=$(tr -d ' \n' < VERSION)
  # It goes into JSON, the Info.plist and each host's config.kdl as it is.
  case "$version" in
    '' | *[!0-9A-Za-z.-]*) echo "VERSION is \"$version\": only letters, digits, dots and dashes." >&2; exit 1 ;;
  esac
  if git rev-parse --verify -q HEAD >/dev/null 2>&1; then
    build=$(git rev-list --count HEAD)
    commit=$(git rev-parse --short HEAD)
    if [ -n "$(git status --porcelain)" ]; then commit="$commit-dirty"; fi
  else
    build=0
    commit="uncommitted"
  fi

  npx electron-vite build
  # hold's binaries for the hosts (out/hold), which go into Resources. It needs Go, and downloads nothing.
  scripts/hold.sh
  [ -s out/hold/manifest.json ] || { echo "No out/hold/manifest.json: scripts/hold.sh didn't build hold, so there is nothing to package." >&2; exit 1; }
  # Read by the app for About and the Written by stamp (src/core/build-info.ts).
  printf '{"version":"%s","build":"%s","commit":"%s"}\n' "$version" "$build" "$commit" > out/build-info.json
  # In a config of its own, not as -c.x=y: electron-builder's parser takes 1.10 for 1.1.
  node scripts/builder-config.mjs "$bundle_id" "$dist/electron-builder" out/electron-builder.json
  rm -rf "$dist/electron-builder" "$app"
  # Everything goes in before electron-builder signs, so nothing is changed after.
  npx electron-builder --mac --dir --config out/electron-builder.json
  # mac-arm64 on Apple silicon, mac on Intel.
  for built in "$dist"/electron-builder/mac*/"$name.app"; do mv "$built" "$app"; break; done
  rm -rf "$dist/electron-builder"
  codesign --verify --deep --strict "$app"
  has_hold "$app" || { echo "$app was built without hold (Contents/Resources/hold/manifest.json): see extraResources in electron-builder.json." >&2; exit 1; }
  echo "Built $app: $version (build $build, $commit)"
fi

if [ "${1:-}" = "--install" ]; then
  [ -d "$app" ] || { echo "No app at $app." >&2; exit 1; }
  has_hold "$app" || { echo "$app has no hold (Contents/Resources/hold/manifest.json), so it isn't installed: build it with scripts/build.sh, which needs Go." >&2; exit 1; }
  # Whatever TESSERA_BUNDLE_ID says, only a release's bundle id goes into /Applications.
  if [ -z "${TESSERA_APPLICATIONS:-}" ] && [ "$(plist CFBundleIdentifier "$app" 2>/dev/null || true)" != "$standard_id" ]; then
    echo "$app isn't $standard_id: only that is installed in /Applications." >&2
    exit 2
  fi
  new="$installed.new"
  old="$keep/old.app"
  if [ -e "$old" ]; then
    echo "$old is left from an install that failed: it is the app kept before then. Put it back at $previous or remove it, then try again." >&2
    exit 1
  fi
  # Copied in beside it first, so a copy that fails leaves the installed app as it was.
  rm -rf "$new"
  if ! ditto "$app" "$new"; then
    rm -rf "$new"
    echo "Couldn't copy $app to $new; nothing changed." >&2
    exit 1
  fi
  quit_app
  kept=0
  if [ -d "$installed" ]; then
    mkdir -p "$keep"
    # The one kept before goes only once the new app is in place.
    if [ -d "$previous" ] && ! mv "$previous" "$old"; then
      rm -rf "$new"
      fail "Couldn't move aside $previous; nothing changed."
    fi
    if ! mv "$installed" "$previous"; then
      rm -rf "$previous" "$new"
      if [ -d "$old" ]; then mv "$old" "$previous" || true; fi
      fail "Couldn't keep $installed; nothing changed."
    fi
    kept=1
  fi
  if ! mv "$new" "$installed"; then
    rm -rf "$installed" "$new"
    if [ "$kept" = 1 ] && ! mv "$previous" "$installed"; then
      fail "Couldn't move the new app into place, nor put back the old one: it is at $previous."
    fi
    if [ -d "$old" ]; then mv "$old" "$previous" || true; fi
    fail "Couldn't move the new app into place; $installed is as it was."
  fi
  rm -rf "$old"
  if [ "$kept" = 1 ]; then
    echo "Installed $installed (the one it replaced is kept: scripts/build.sh --rollback puts it back)"
  else
    echo "Installed $installed (nothing was there to keep)"
  fi
  reopen_app
fi
