#!/bin/sh
# Builds hold (hold/), which keeps terminal sessions running on a host, for every platform the
# app has hosts on.
#
#   scripts/hold.sh           out/hold/hold-{darwin,linux}-{arm64,amd64}, and out/hold/manifest.json
#   scripts/hold.sh --check   gofmt, go vet (for macOS and Linux) and hold's tests: `npm run check:hold`
#
# The build id is a hash of what the binaries are made from: hold's sources, the Go version,
# and the flags and settings below. `hold version` says it, so the app can tell whether a
# host's hold is the one it carries. The same id means the same bytes: nothing of the
# checkout (its path, its commit), the machine or the time goes in, and nothing is downloaded
# (Go's standard library only). A different Go gives a different id.
#
# out/hold changes only when every target has built and the binary for this machine says the
# id it was given; until then the last good build stays.
set -eu

case "$#:${1:-}" in
  0: | 1:--check) ;;
  *) echo "Usage: scripts/hold.sh [--check]" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/../hold"
export GOPROXY=off CGO_ENABLED=0 GOFLAGS='' LC_ALL=C

if [ "${1:-}" = "--check" ]; then
  unformatted=$(gofmt -l .)
  if [ -n "$unformatted" ]; then echo "gofmt: $unformatted" >&2; exit 1; fi
  GOOS=darwin go vet .
  GOOS=linux go vet .
  go test -count=1 .
  exit 0
fi

# The oldest of each architecture, whatever this machine's Go defaults to.
export GOAMD64=v1 GOARM64=v8.0
flags='-trimpath -buildvcs=false'
ldflags='-s -w -buildid='

# A file's sha256. It fails when the tool does: its output is taken whole first, not piped.
sha() {
  if command -v sha256sum >/dev/null 2>&1; then sum=$(sha256sum "$1") || return 1
  else sum=$(shasum -a 256 "$1") || return 1
  fi
  [ -n "$sum" ] || return 1
  printf '%s\n' "${sum%% *}"
}

out=../out/hold
mkdir -p ../out
new=$(mktemp -d ../out/hold.new.XXXXXX)
chmod 755 "$new" # mktemp makes it 0700; the app and the packager read it
trap 'rm -rf "$new"' EXIT

go_version=$(go env GOVERSION)
# The sources by name and content, without the tests: they aren't in the binary.
{
  printf '%s\n' "$go_version" "$flags" "$ldflags" "GOAMD64=$GOAMD64" "GOARM64=$GOARM64" "CGO_ENABLED=$CGO_ENABLED" "GOEXPERIMENT=$(go env GOEXPERIMENT)"
  for f in go.mod *.go; do
    case "$f" in (*_test.go) continue ;; esac
    printf '%s\n' "$f"
    cat "$f"
  done
} > "$new/made-from"
id=$(sha "$new/made-from")
id=$(printf '%s' "$id" | cut -c1-16)
rm "$new/made-from"
[ "${#id}" -eq 16 ] || { echo "hold.sh: no build id" >&2; exit 1; }
protocol=$(sed -n 's/^const protocol = \([0-9][0-9]*\)$/\1/p' main.go)
[ -n "$protocol" ] || { echo "hold.sh: no protocol version in hold/main.go" >&2; exit 1; }

targets=""
for os in darwin linux; do
  for arch in arm64 amd64; do
    file="hold-$os-$arch"
    # shellcheck disable=SC2086 # the flags are words
    GOOS=$os GOARCH=$arch go build $flags -ldflags "$ldflags -X main.build=$id" -o "$new/$file" .
    size=$(wc -c < "$new/$file" | tr -d ' ')
    sum=$(sha "$new/$file")
    targets="$targets${targets:+,}
    \"$os-$arch\": { \"file\": \"$file\", \"size\": $size, \"sha256\": \"$sum\" }"
  done
done

# The one that runs here says what was built into it.
said=$("$new/hold-$(go env GOHOSTOS)-$(go env GOHOSTARCH)" version)
want="{\"build\":\"$id\",\"protocol\":$protocol}"
[ "$said" = "$want" ] || { echo "hold.sh: hold version says $said, not $want" >&2; exit 1; }

cat > "$new/manifest.json.tmp" <<EOF
{
  "build": "$id",
  "protocol": $protocol,
  "go": "$go_version",
  "targets": {$targets
  }
}
EOF
mv "$new/manifest.json.tmp" "$new/manifest.json"

# Swapped in whole: the binaries and the manifest that names them go together.
rm -rf "$out.old"
if [ -e "$out" ]; then mv "$out" "$out.old"; fi
mv "$new" "$out"
rm -rf "$out.old"
trap - EXIT
echo "hold $id (protocol $protocol, $go_version): out/hold"
