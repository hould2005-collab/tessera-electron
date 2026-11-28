SH=""
for s in "${SHELL:-}" "$(command -v zsh 2>/dev/null)" /bin/zsh /usr/bin/zsh /usr/local/bin/zsh \
         /opt/homebrew/bin/zsh "$HOME/.local/bin/zsh"; do
  case "$s" in */zsh) if [ -x "$s" ]; then SH=$s; break; fi ;; esac
done
case "$SH" in *[\"\\]*) SH="" ;; esac
if [ -n "$SH" ]; then export SHELL="$SH"; fi
