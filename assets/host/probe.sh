Z=""; ZN=-1
for c in "$(command -v zellij 2>/dev/null)" "$HOME/.local/bin/zellij" "$HOME/.cargo/bin/zellij" \
         /opt/homebrew/bin/zellij /usr/local/bin/zellij /usr/bin/zellij /snap/bin/zellij \
         "$HOME/.nix-profile/bin/zellij" "$HOME/Applications/Zellij.app/Contents/MacOS/zellij" \
         /Applications/Zellij.app/Contents/MacOS/zellij; do
  if [ -z "$c" ] || [ ! -x "$c" ]; then continue; fi
  v=$("$c" --version 2>/dev/null | sed -n 's/^zellij \([0-9][0-9]*\)\.\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2 \3/p' | head -n 1)
  if [ -z "$v" ]; then continue; fi
  set -- $v
  n=$(( $1 * 1000000 + $2 * 1000 + $3 ))
  if [ "$n" -gt "$ZN" ]; then Z=$c; ZN=$n; fi
done
if [ -z "$Z" ]; then
  Z=$("${SHELL:-sh}" -lic 'printf "\n__ZM__%s\n" "$(command -v zellij)"' </dev/null 2>/dev/null \
      | sed -n 's/^__ZM__//p' | tail -n 1)
fi
printf 'home=%s\n' "$HOME"
printf 'system=%s\n' "$(uname -sm)"
printf 'zsh=%s\n' "$SH"
printf 'zellij=%s\n' "$Z"
if [ -n "$Z" ] && [ -x "$Z" ]; then
  printf 'version=%s\n' "$("$Z" --version 2>/dev/null)"
  if "$Z" web --help 2>/dev/null | grep -q -- '--create-token'; then printf 'web=yes\n'; fi
fi