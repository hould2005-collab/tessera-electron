#!/bin/sh
# Starts a test host's sshd. ZM_KEY is the throwaway public key the tests log in with;
# ZM_MAX_SESSIONS, when set, lowers sshd's MaxSessions (the limits test); ZM_NO_FORWARDING
# turns TCP forwarding off, as some hosts have it; ZM_NO_ZELLIJ takes zellij away.
set -eu
mkdir -p /home/zm/.ssh /run/sshd
printf '%s\n' "$ZM_KEY" > /home/zm/.ssh/authorized_keys
chown -R zm:zm /home/zm/.ssh
chmod 700 /home/zm/.ssh
chmod 600 /home/zm/.ssh/authorized_keys
if [ -n "${ZM_MAX_SESSIONS:-}" ]; then
  printf 'MaxSessions %s\n' "$ZM_MAX_SESSIONS" >> /etc/ssh/sshd_config
fi
if [ -n "${ZM_NO_FORWARDING:-}" ]; then
  sed -i 's/^AllowTcpForwarding yes$/AllowTcpForwarding no/' /etc/ssh/sshd_config
fi
if [ -n "${ZM_NO_ZELLIJ:-}" ]; then
  rm -f /usr/local/bin/zellij
fi
exec /usr/sbin/sshd -D -e
