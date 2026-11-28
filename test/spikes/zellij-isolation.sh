#!/bin/sh
# Spike A: what a zellij with its own socket folder shares with the user's zellij.
#
# It works only in socket folders of its own (under a fresh temp folder) and on ports 8191 and
# 8192. It never stops, kills or deletes anything outside them: `zellij web --stop` stops the
# web servers whose IPC sockets are in $ZELLIJ_SOCKET_DIR, so it is always run with one of its
# own. It reads the user's side only: the web server's status and session names.
#
# Session names are short: a socket path (folder + contract_version_1/ + name) must fit in
# 104 bytes on macOS.
set -u
Z=$(command -v zellij) || { echo "no zellij"; exit 2; }
T=$(mktemp -d "${TMPDIR:-/tmp}/zmA.XXXXXX")
D1=$T/1 D2=$T/2
mkdir -p "$D1" "$D2"
S="za$$"
fails=0
pass() { echo "PASS  $*"; }
fail() { echo "FAIL  $*"; fails=$((fails+1)); }
info() { echo "INFO  $*"; }

for p in 1 2; do
  cat > "$T/c$p.kdl" <<EOF
web_server_port 819$p
web_sharing "on"
show_startup_tips false
show_release_notes false
serialization_interval 1
EOF
done
z1() { ZELLIJ_SOCKET_DIR=$D1 "$Z" "$@"; }
z2() { ZELLIJ_SOCKET_DIR=$D2 "$Z" "$@"; }
online() { "$Z" --config "$1" web --status --timeout 2 2>&1 | grep -q 'online'; }
user_up() { "$Z" web --status --timeout 2 2>&1 | grep -q 'online'; }

cleanup() {
  z1 kill-session "$S" >/dev/null 2>&1
  z1 delete-session --force "$S" >/dev/null 2>&1
  z1 web --stop >/dev/null 2>&1
  z2 web --stop >/dev/null 2>&1
  [ -n "${tok:-}" ] && z1 web --revoke-token "$tok" >/dev/null 2>&1
  rm -rf "$T"
}
trap cleanup EXIT INT TERM

user_before=no; user_up && user_before=yes
info "the user's web server (8082) online before: $user_before"
sessions_before=$("$Z" list-sessions -n 2>/dev/null | sed 's/ .*//' | sort)

# 1. Two web servers, each in its own socket folder.
z1 --config "$T/c1.kdl" web --daemonize </dev/null >/dev/null 2>&1
z2 --config "$T/c2.kdl" web --daemonize </dev/null >/dev/null 2>&1
i=0; while [ $i -lt 40 ] && ! { online "$T/c1.kdl" && online "$T/c2.kdl"; }; do sleep 0.25; i=$((i+1)); done
online "$T/c1.kdl" && online "$T/c2.kdl" && pass "two web servers run side by side (8191, 8192)" \
  || fail "the web servers didn't both start"

# 2. --stop acts on the socket folder, whatever the config's port says.
z2 --config "$T/c1.kdl" web --stop >/dev/null 2>&1
sleep 1
if ! online "$T/c2.kdl" && online "$T/c1.kdl"; then
  pass "web --stop in folder 2 (with folder 1's config) stopped only folder 2's server"
else
  fail "web --stop reached past its socket folder"
fi
if [ $user_before = yes ]; then user_up && pass "the user's web server is still online" || fail "the user's web server went offline"; fi

# 3. Sessions: a live session shows only in its own folder.
z1 attach --create-background "$S" >/dev/null 2>&1
sleep 1
z1 list-sessions -n 2>/dev/null | grep -q "^$S " && pass "the session is listed in its own folder" || fail "the session isn't listed in its own folder"
z2 list-sessions -n 2>/dev/null | grep -q "^$S " && fail "the session shows in another folder" || pass "the session doesn't show in another folder"
"$Z" list-sessions -n 2>/dev/null | grep -q "^$S " && fail "the session shows in the user's list" || pass "the session doesn't show in the user's list"

# 4. zellij action: with no session named it acts on ZELLIJ_SESSION_NAME's session, or on the
#    folder's only one. So the app leaves those variables out and names the session every time,
#    and only the socket folder keeps it away from the user's sessions.
ZELLIJ_SESSION_NAME=$S z2 action list-clients >/dev/null 2>&1 \
  && fail "zellij action reached a session in another socket folder" || pass "zellij action can't reach a session in another socket folder"
env -u ZELLIJ_SESSION_NAME ZELLIJ_SOCKET_DIR=$D1 "$Z" action list-clients >/dev/null 2>&1 \
  && info "with no session named, zellij action acts on the folder's only session"

# 5. Ended sessions: zellij keeps them in its cache folder, which every socket folder shares.
#    End this one as a reboot would: stop only the server whose socket is in folder 1.
sleep 2
pid=$(ps -A -ww -o pid=,args= | grep -F -- "$D1/" | grep -- '--server' | grep -v grep | awk '{print $1}')
[ -n "$pid" ] && kill -9 $pid
sleep 3
ended1=$(z1 list-sessions -n 2>/dev/null | grep "^$S " || true)
ended2=$(z2 list-sessions -n 2>/dev/null | grep "^$S " || true)
endedu=$("$Z" list-sessions -n 2>/dev/null | grep "^$S " || true)
info "ended, in its own folder: ${ended1:-not listed}"
[ -n "$ended2" ] && info "ended, in another folder: listed by name" || info "ended, in another folder: not listed by name"
[ -n "$endedu" ] && fail "ended, the session shows in the user's list" || pass "ended, the session doesn't show in the user's list"
ids=$(z2 list-sessions -n 2>/dev/null | grep -cE '^[0-9a-f]{12} .*EXITED' || true)
info "a fresh socket folder lists $ids ended sessions of other folders, by id"
z1 delete-session "$S" 2>&1 | grep -q 'deleted' && pass "the ended session could be deleted by name in its own folder" \
  || fail "the ended session couldn't be deleted in its own folder"
sleep 0.5
"$Z" list-sessions -n 2>/dev/null | grep -q "^$S " && fail "the ended session is still in the user's list after delete" \
  || pass "deleting it in its own folder removed it everywhere"

# 6. Login tokens: kept in zellij's data folder, shared too.
#    zellij 0.46.1 refuses --token-name with --create-token: tokens get its own names.
tok=$(z1 web --create-token 2>/dev/null | sed -n 's/^\(token_[0-9]*\):.*/\1/p' | head -1)
[ -n "$tok" ] || fail "no token was made"
"$Z" web --list-tokens 2>/dev/null | grep -q "^$tok\b" && info "a token made in folder 1 is listed by the user's zellij (shared)" \
  || info "a token made in folder 1 is not listed by the user's zellij"
z1 web --revoke-token "$tok" >/dev/null 2>&1
"$Z" web --list-tokens 2>/dev/null | grep -q "^$tok\b" && fail "the token wasn't revoked" || pass "the token was revoked by its name"
tok=

# 7. The user's side is as it was.
z1 web --stop >/dev/null 2>&1
sessions_after=$("$Z" list-sessions -n 2>/dev/null | sed 's/ .*//' | sort)
[ "$sessions_before" = "$sessions_after" ] && pass "the user's session list is unchanged" || fail "the user's session list changed"
if [ $user_before = yes ]; then user_up && pass "the user's web server is online at the end" || fail "the user's web server is offline at the end"; fi

echo "failures: $fails"
[ $fails -eq 0 ]
