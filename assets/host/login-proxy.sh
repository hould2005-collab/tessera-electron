zm_px=$("${SH:-${SHELL:-sh}}" -ic 'for n in http_proxy https_proxy all_proxy no_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY; do eval "v=\${$n-}"; [ -n "$v" ] && printf "\n__ZM__%s=%s\n" "$n" "$v"; done' </dev/null 2>/dev/null | sed -n 's/^__ZM__//p')
if [ -n "$zm_px" ]; then
  while IFS= read -r kv; do
    case "$kv" in [A-Za-z_]*=*) export "$kv" ;; esac
  done <<ZM_PROXY_END
$zm_px
ZM_PROXY_END
fi
