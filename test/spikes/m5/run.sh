#!/bin/sh
# M5 step 0: the real codex app-server against the stand-in model (test/support/fake-responses.mjs),
# in a CODEX_HOME of its own, never ~/.codex. Records every message to OUT/SCENARIO.jsonl.
#
#   test/spikes/m5/run.sh OUT turns
#   THREAD=<the id in OUT/turns.jsonl.thread> test/spikes/m5/run.sh OUT kill-mid-turn
#
# CODEX_BIN defaults to Codex.app's. OUT is made if it isn't there; use a new one each time.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out=$1
mkdir -p "$out/home" "$out/work"
out=$(cd "$out" && pwd)
node "$repo/test/support/fake-responses.mjs" > "$out/model.port" 2> "$out/model-$2.log" &
model=$!
i=0
while ! grep -q listening "$out/model.port" 2>/dev/null && [ "$i" -lt 50 ]; do sleep 0.1; i=$((i + 1)); done
port=$(awk '{print $2}' "$out/model.port")
cat > "$out/home/config.toml" <<TOML
model = "stand-in"
model_provider = "standin"
cli_auth_credentials_store = "file"

[model_providers.standin]
name = "Stand-in"
base_url = "http://127.0.0.1:$port/v1"
wire_api = "responses"
requires_openai_auth = false
TOML
set +e
CODEX_BIN="${CODEX_BIN:-/Applications/Codex.app/Contents/Resources/codex}" CODEX_HOME="$out/home" WORK="$out/work" \
  THREAD="${THREAD:-}" node "$here/drive.mjs" "$2" "$out/$2.jsonl"
code=$?
kill "$model" 2>/dev/null
exit "$code"
