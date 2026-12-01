root="$HOME/.cache/tessera/paste"
mkdir -p "$root" || exit 4
find "$root" -mindepth 1 -maxdepth 1 -mtime +7 -exec rm -rf {} + 2>/dev/null
dest=$(mktemp -d "$root/$(date +%Y%m%d-%H%M%S)-XXXXXX") || exit 4