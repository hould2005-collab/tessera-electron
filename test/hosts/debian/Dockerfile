# A Debian test host: dash as /bin/sh, GNU tar, procps, curl, sshd. Built with test/hosts as
# the context (test/hosts/docker.ts), zellij from .cache (checked against zellij.sha256).
FROM debian:stable-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server curl ca-certificates procps \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -s /bin/bash zm && usermod -p '*' zm \
 && rm -f /etc/ssh/ssh_host_* && ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/ssh_host_ed25519_key
COPY sshd_config /etc/ssh/sshd_config
COPY entry.sh /entry.sh
COPY .cache/x/zellij /usr/local/bin/zellij
ENV LANG=C.UTF-8
EXPOSE 22
ENTRYPOINT ["/bin/sh", "/entry.sh"]
