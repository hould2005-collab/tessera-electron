# An Alpine test host: busybox's sh, tar and ps, curl, sshd. Built with test/hosts as the
# context (test/hosts/docker.ts), zellij from .cache (checked against zellij.sha256).
FROM alpine
RUN apk add --no-cache openssh-server curl \
 && adduser -D -s /bin/sh zm && echo 'zm:*' | chpasswd -e \
 && rm -f /etc/ssh/ssh_host_* && ssh-keygen -q -t ed25519 -N '' -f /etc/ssh/ssh_host_ed25519_key
COPY sshd_config /etc/ssh/sshd_config
COPY entry.sh /entry.sh
COPY .cache/x/zellij /usr/local/bin/zellij
ENV LANG=C.UTF-8
EXPOSE 22
ENTRYPOINT ["/bin/sh", "/entry.sh"]
