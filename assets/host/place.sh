stage=$(mktemp -d "$dest/.tessera-paste.XXXXXX") || exit 4
trap 'rm -rf "$stage"' EXIT
tar -xf - -C "$stage" || exit 5
for slot in $(ls "$stage" | sort -n); do
  for f in "$stage/$slot"/* "$stage/$slot"/.[!.]* "$stage/$slot"/..?*; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    n=${f##*/}
    t="$dest/$n"
    if [ -e "$t" ] || [ -L "$t" ]; then
      case "$n" in ?*.*) stem=${n%.*} ext=.${n##*.} ;; *) stem=$n ext= ;; esac
      k=2
      while [ -e "$dest/$stem-$k$ext" ] || [ -L "$dest/$stem-$k$ext" ]; do k=$((k + 1)); done
      t="$dest/$stem-$k$ext"
    fi
    mv "$f" "$t" || exit 6
    printf '%s\n' "$t"
  done
done