#!/bin/sh
# Releases the version in VERSION from a clean main, as 0.2's release.sh: runs the checks,
# builds and installs it (scripts/build.sh --install, which keeps the app it replaces for
# --rollback), and tags the commit.
#
# Before running it:
#   1. In CHANGELOG.md, turn "## Unreleased" into "## <version> — <date>" (a new empty
#      "## Unreleased" goes above it), and set VERSION and package.json's version to that
#      version (`npm version <version> --no-git-tag-version`).
#   2. Commit that on main.
set -eu
cd "$(dirname "$0")/.."

version=$(tr -d ' \n' < VERSION)
fail() { echo "$1" >&2; exit 1; }

[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || fail "Release from main."
[ -z "$(git status --porcelain)" ] || fail "Commit or stash the changes first: a release is built from a commit."
if git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then
  fail "v$version is already released: raise VERSION (and name the CHANGELOG section after it)."
fi
grep -q "^## $version " CHANGELOG.md || fail "CHANGELOG.md has no \"## $version — <date>\" section."

npm run check
npm run test:host
npm run e2e
npm run e2e:packaged
scripts/build.sh --install
git tag -a "v$version" -m "Tessera $version"
echo "Released Tessera $version: installed, and tagged v$version."
