#!/bin/sh
# tessera: drives Tessera, the app on the Mac that shows this terminal. `tessera help`
# lists the commands. Tessera writes this file each time it connects to this host.
d="$HOME/{{FOLDER}}/sockets"
command -v curl >/dev/null 2>&1 || { echo "tessera: needs curl, and this host has none." >&2; exit 3; }
n=$#
stdin=
for a do
  [ "$a" = - ] && stdin=yes
  set -- "$@" --data-urlencode "arg=$a"
done
shift "$n"
if [ -n "$stdin" ]; then
  # Read once: a socket that refuses would leave nothing for the next.
  tmp=$(mktemp 2>/dev/null || mktemp -t tessera) || exit 1
  trap 'rm -f "$tmp"' EXIT
  cat > "$tmp"
  set -- "$@" --data-urlencode "stdin@$tmp"
fi
nl='
'
for s in "$d/mac.sock" "$d"/*.sock; do
  [ -S "$s" ] || continue
  v=${s##*/}
  out=$(curl -s -H 'Expect:' --unix-socket "$s" -w '\n%{http_code}' \
    --data-urlencode "via=${v%.sock}" --data-urlencode "session=${ZELLIJ_SESSION_NAME-}" \
    --data-urlencode "pane=${ZELLIJ_PANE_ID-}" --data-urlencode "cwd=$PWD" \
    "$@" http://tessera/run)
  rc=$?
  [ $rc -eq 7 ] && continue
  [ $rc -eq 0 ] || { echo "tessera: lost the connection to Tessera (curl exit $rc)." >&2; exit 1; }
  code=${out##*"$nl"}
  case "$out" in *"$nl"*) body=${out%"$nl"*} ;; *) body= ;; esac
  case "$code" in
    200) [ -n "$body" ] && printf '%s\n' "$body"; exit 0 ;;
    400) st=2 ;;
    504) st=124 ;;
    *) st=1 ;;
  esac
  [ -n "$body" ] && printf '%s\n' "$body" >&2
  exit $st
done
echo "tessera: can't reach Tessera. It needs to be running on the Mac and connected to this host." >&2
exit 3