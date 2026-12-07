#!/bin/sh
# tessera: drives Tessera, the app on the Mac that shows this terminal. `tessera help`
# lists the commands. Tessera writes this file each time it connects to this host.
d="$HOME/{{FOLDER}}/sockets"
command -v curl >/dev/null 2>&1 || { echo "tessera: needs curl, and this host has none." >&2; exit 3; }
first=${1-}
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
# An answer (its body, then curl's status code) and curl's exit: how this script ends. 107
# means nothing listens on that socket (left from an old connection): the next one is tried.
answer() {
  [ "$2" -eq 7 ] && return 107
  [ "$2" -eq 0 ] || { echo "tessera: lost the connection to Tessera (curl exit $2)." >&2; return 1; }
  code=${1##*"$nl"}
  case "$1" in *"$nl"*) body=${1%"$nl"*} ;; *) body= ;; esac
  case "$code" in
    200) [ -n "$body" ] && printf '%s\n' "$body"; return 0 ;;
    400) st=2 ;;
    504) st=124 ;;
    *) st=1 ;;
  esac
  [ -n "$body" ] && printf '%s\n' "$body" >&2
  return $st
}
# `watch` is printed as it comes. Its first line says so ("ZMSTREAM"), each of its lines starts
# with "|", and "ZMEND STATUS MESSAGE" says how it ended. "ZMTICK" now and then lets curl
# notice a pipe that closed (`| head`). Lines that aren't the app's (curl's own, after a break)
# are left out.
stream() {
  IFS= read -r head
  if [ "$head" != ZMSTREAM ]; then
    # Not streamed (a problem found first): the last line is curl's exit ("ZMRC N").
    out='' last=$head more=''
    while IFS= read -r line; do
      if [ -n "$more" ]; then out="$out$nl$last"; else out=$last more=yes; fi
      last=$line
    done
    answer "$out" "${last#ZMRC }"
    return
  fi
  while IFS= read -r line; do
    case "$line" in
      "|"*) printf '%s\n' "${line#?}" || return 1 ;;
      "ZMEND "*)
        rest=${line#ZMEND }
        msg=${rest#* }
        [ "$msg" = "$rest" ] && msg=
        [ -n "$msg" ] && printf '%s\n' "$msg" >&2
        return "${rest%% *}" ;;
    esac
  done
  echo "tessera: lost the connection to Tessera." >&2
  return 1
}
for s in "$d/mac.sock" "$d"/*.sock; do
  [ -S "$s" ] || continue
  v=${s##*/}
  if [ "$first" = watch ]; then
    { curl -sN -H 'Expect:' --unix-socket "$s" -w '\n%{http_code}\n' \
        --data-urlencode "via=${v%.sock}" --data-urlencode "session=${ZELLIJ_SESSION_NAME-}" \
        --data-urlencode "pane=${ZELLIJ_PANE_ID-}" --data-urlencode "cwd=$PWD" \
        --data-urlencode "hold_session=${TESSERA_SESSION-}" --data-urlencode "hold_pane=${TESSERA_PANE-}" \
        "$@" http://tessera/run; echo "ZMRC $?"; } | stream
  else
    out=$(curl -s -H 'Expect:' --unix-socket "$s" -w '\n%{http_code}' \
      --data-urlencode "via=${v%.sock}" --data-urlencode "session=${ZELLIJ_SESSION_NAME-}" \
      --data-urlencode "pane=${ZELLIJ_PANE_ID-}" --data-urlencode "cwd=$PWD" \
      --data-urlencode "hold_session=${TESSERA_SESSION-}" --data-urlencode "hold_pane=${TESSERA_PANE-}" \
      "$@" http://tessera/run)
    answer "$out" $?
  fi
  st=$?
  [ $st -eq 107 ] && continue
  exit $st
done
echo "tessera: can't reach Tessera. It needs to be running on the Mac and connected to this host." >&2
exit 3
