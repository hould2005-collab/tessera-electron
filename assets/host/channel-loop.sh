command -v base64 >/dev/null 2>&1 || exit 3
d=$(mktemp -d "${TMPDIR:-/tmp}/zm-chan.XXXXXX") || exit 3
trap 'rm -rf "$d"' EXIT
trap 'exit 1' HUP INT TERM PIPE
n=0
printf 'ZMREADY\n'
while IFS= read -r req; do
  n=$((n + 1))
  printf '%s\n' "$req" | base64 -d >"$d/s" 2>/dev/null
  sh "$d/s" </dev/null >"$d/$n.o" 2>"$d/$n.e"
  st=$?
  printf 'ZMR %s %s %s\n' "$st" "$(wc -c <"$d/$n.o" | tr -d ' ')" "$(wc -c <"$d/$n.e" | tr -d ' ')"
  cat "$d/$n.o" "$d/$n.e"
  rm -f "$d/$n.o" "$d/$n.e"
done