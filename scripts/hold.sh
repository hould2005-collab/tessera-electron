#!/bin/sh
# Builds hold (hold/), which keeps terminal sessions running on a host, for every platform the
# app has hosts on.
#
#   scripts/hold.sh           out/hold/hold-{darwin,linux}-{arm64,amd64}, and out/hold/manifest.json
#   scripts/hold.sh --check   go vet (for macOS and Linux) and hold's tests: `npm run check:hold`
#
# The build id is a hash of hold's sources and the Go version, so the same sources and Go give
# the same id and the same bytes, and the app can tell whether a host's hold is the one it
# carries. `hold version` says it. Nothing is downloaded: Go's standard library only.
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

if command -v sha256sum >/dev/null 2>&1; then sha() { sha256sum "$@" | cut -d' ' -f1; }
else sha() { shasum -a 256 "$@" | cut -d' ' -f1; }
fi

go_version=$(go env GOVERSION)
# The sources by name and content, without the tests: they aren't in the binary.
id=$({
  printf '%s\n' "$go_version"
  for f in go.mod *.go; do
    case "$f" in (*_test.go) continue ;; esac
    printf '%s\n' "$f"
    cat "$f"
  done
} | sha | cut -c1-16)
protocol=$(sed -n 's/^const protocol = \([0-9][0-9]*\)$/\1/p' main.go)
[ -n "$protocol" ] || { echo "hold.sh: no protocol version in hold/main.go" >&2; exit 1; }

out=../out/hold
mkdir -p "$out"
targets=""
for os in darwin linux; do
  for arch in arm64 amd64; do
    file="hold-$os-$arch"
    GOOS=$os GOARCH=$arch go build -trimpath -ldflags "-s -w -buildid= -X main.build=$id" -o "$out/$file" .
    size=$(wc -c < "$out/$file" | tr -d ' ')
    targets="$targets${targets:+,}
    \"$os-$arch\": { \"file\": \"$file\", \"size\": $size, \"sha256\": \"$(sha "$out/$file")\" }"
  done
done

# The one that runs here says what was built into it.
said=$("$out/hold-$(go env GOHOSTOS)-$(go env GOHOSTARCH)" version)
want="{\"build\":\"$id\",\"protocol\":$protocol}"
[ "$said" = "$want" ] || { echo "hold.sh: hold version says $said, not $want" >&2; exit 1; }

cat > "$out/manifest.json" <<EOF
{
  "build": "$id",
  "protocol": $protocol,
  "go": "$go_version",
  "targets": {$targets
  }
}
EOF
echo "hold $id (protocol $protocol, $go_version): out/hold"
