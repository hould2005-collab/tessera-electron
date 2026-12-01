# What zellij's web server is: the process listening on its port, that process's command line,
# and the variables that decide where zellij keeps its sockets and data. zellij commands then
# run with those, so they see the server's sessions whatever this shell sets. Linux, busybox
# too, is read from /proc; macOS, which has none, with lsof and ps. Needs $Z and $web_keys.

# The process listening on TCP port $1.
web_pid() {
  if [ -r /proc/net/tcp ]; then
    hex=$(printf '%04X' "$1")
    inodes=$(cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk -v p=":$hex" '$4 == "0A" && substr($2, length($2) - 4) == p { print "socket:[" $10 "]" }')
    [ -n "$inodes" ] || return 1
    # A process's name in /proc is cut at 15 characters.
    zc=$(basename "$Z" | cut -c1-15)
    for d in /proc/[0-9]*; do
      c=''
      read -r c 2>/dev/null < "$d/comm" || continue
      case $c in zellij*|"$zc") ;; *) continue ;; esac
      fds=$(ls -l "$d/fd" 2>/dev/null) || continue
      for i in $inodes; do
        case $fds in *"$i"*) printf '%s\n' "${d#/proc/}"; break ;; esac
      done
    done
  else
    lsof -nP -a -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null
  fi
}

# Process $1's command line, its words joined by spaces.
web_args() {
  if [ -r "/proc/$1/cmdline" ]; then
    tr '\0' ' ' < "/proc/$1/cmdline"
  else
    ps -ww -p "$1" -o args= 2>/dev/null
  fi
}

# The variables of $web_keys that process $1 (command line $2) has: "environment", then each
# as KEY=value, one a line. Nothing when its environment can't be read, which isn't an empty one.
web_environment() {
  if [ -d "/proc/$1" ]; then
    e=$(tr '\0' '\n' < "/proc/$1/environ") || return 1
    echo environment
    printf '%s\n' "$e" | grep -E "^($(printf '%s' "$web_keys" | tr ' ' '|'))=" || true
  else
    # BSD ps puts the environment after the command line. A value may have spaces in it: it
    # ends where the next NAME= starts.
    ps eww -p "$1" -o command= 2>/dev/null | web_args="$2" awk -v keys="$web_keys" '
      BEGIN { args = ENVIRON["web_args"]; n = split(keys, list, " "); for (i = 1; i <= n; i++) wanted[list[i]] = 1 }
      index($0, args) == 1 {
        env = substr($0, length(args) + 1)
        if (env !~ /[[:space:]]HOME=/) exit
        print "environment"
        while (match(env, /[[:space:]][A-Za-z_][A-Za-z0-9_]*=/)) {
          key = substr(env, RSTART + 1, RLENGTH - 2)
          env = substr(env, RSTART + RLENGTH)
          b = match(env, /[[:space:]][A-Za-z_][A-Za-z0-9_]*=/)
          if (key in wanted) print key "=" (b ? substr(env, 1, b - 1) : env)
        }
        exit
      }'
  fi
}
