#!/usr/bin/env bash
# Harden the VPS MailNex lives on. Reviewed steps, never a surprise.
#
#   bash scripts/harden-vps.sh --dry-run          # default behaviour too
#   bash scripts/harden-vps.sh --apply
#   bash scripts/harden-vps.sh --apply --ssh-key-only --ssh-port 22
#
# Without --apply this changes NOTHING. SSH password login is only disabled
# with the explicit --ssh-key-only flag AND a key already in authorized_keys
# AND a second confirmation, because the classic way to lose a VPS is a
# hardening script that locks the owner out at 2am from Dhaka.
#
# The Docker firewall trap, stated up front: Docker publishes ports by
# writing its own iptables rules, which UFW does not govern. A container
# port bound to 0.0.0.0 is public even with UFW saying deny. That is why
# docker-compose.prod.yml binds web/API to 127.0.0.1 and gives Postgres and
# Redis no host ports at all — the compose file is the real firewall, UFW is
# the second one. Verify from outside, not from the box: docs/VPS-SECURITY.md.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

APPLY=0; KEY_ONLY=0; SSH_PORT=22; ALLOW_SSH_FROM=""
while [ $# -gt 0 ]; do case "$1" in
  --apply) APPLY=1;; --dry-run) APPLY=0;; --ssh-key-only) KEY_ONLY=1;;
  --ssh-port) SSH_PORT="${2:-22}"; shift;; --allow-ssh-from) ALLOW_SSH_FROM="${2:-}"; shift;;
  --yes) OPS_YES=1; export OPS_YES;; -h|--help) sed -n '2,20p' "$0"; exit 0;;
  *) die "unknown option: $1";;
esac; shift; done
run() { if [ "$APPLY" = 1 ]; then say "  \$ $*"; "$@"; else say "  would run: $*"; fi; }
say "MailNex VPS hardening$([ "$APPLY" = 1 ] && echo ' (APPLYING)' || echo ' (dry run — nothing will change; --apply to do it)')"

say ""
say "1. Updates (security patches without you remembering)"
run sudo apt-get update -qq
run sudo apt-get install -y -qq unattended-upgrades fail2ban ufw
if [ "$APPLY" = 1 ]; then
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' \
    | sudo tee /etc/apt/apt.conf.d/20auto-upgrades >/dev/null
  # Reboot only when a kernel patch demands it, and at a Dhaka-friendly hour
  # rather than mid-US-afternoon. Containers return by themselves.
  sudo sed -i \
    -e 's|^//Unattended-Upgrade::Automatic-Reboot .*|Unattended-Upgrade::Automatic-Reboot "true";|' \
    -e 's|^//Unattended-Upgrade::Automatic-Reboot-Time .*|Unattended-Upgrade::Automatic-Reboot-Time "05:30";|' \
    /etc/apt/apt.conf.d/50unattended-upgrades || true
  ok "unattended security upgrades on; automatic reboot 05:30 local if a kernel needs it"
  say "  Set the box timezone so that means what you think: sudo timedatectl set-timezone Asia/Dhaka"
else say "  would enable unattended-upgrades, automatic reboot 05:30 local only when required"; fi

say ""
say "2. Firewall (UFW): SSH, HTTP, HTTPS. Nothing else, ever."
run sudo ufw default deny incoming
run sudo ufw default allow outgoing
if [ -n "$ALLOW_SSH_FROM" ]; then
  run sudo ufw allow from "$ALLOW_SSH_FROM" to any port "$SSH_PORT" proto tcp
  warn "SSH restricted to $ALLOW_SSH_FROM. Bangladesh home/mobile IPs change — make sure you have the provider's web console as a way back in."
else
  run sudo ufw limit "$SSH_PORT/tcp"     # limit = rate-limited, not just open
fi
run sudo ufw allow 80/tcp
run sudo ufw allow 443/tcp
run sudo ufw allow 443/udp               # HTTP/3; harmless if unused
if [ "$APPLY" = 1 ]; then sudo ufw --force enable; sudo ufw status verbose; fi
say "  Not opened, deliberately: 53000 54000 5432 6379 58025 1025. If you ever"
say "  feel tempted, use an SSH tunnel instead: ssh -L 53000:127.0.0.1:53000 you@vps"

say ""
say "3. fail2ban (SSH brute force gets banned, not logged politely)"
if [ "$APPLY" = 1 ]; then
  sudo tee /etc/fail2ban/jail.d/mailnex.local >/dev/null <<EOF
[sshd]
enabled = true
port = $SSH_PORT
maxretry = 4
findtime = 10m
bantime = 1h
bantime.increment = true
bantime.maxtime = 7d
EOF
  sudo systemctl enable --now fail2ban; ok "sshd jail on (4 tries, escalating bans)"
else say "  would write /etc/fail2ban/jail.d/mailnex.local (sshd, 4 tries, escalating to 7d) and enable it"; fi
say "  MailNex's own login already locks out after 5 failures and supports 2FA;"
say "  fail2ban here guards SSH. It does not read Caddy logs — do not believe it does."

say ""
say "4. SSH"
KEYS="$HOME/.ssh/authorized_keys"
if [ -s "$KEYS" ]; then ok "$(grep -c . "$KEYS") key(s) in $KEYS"
else warn "no SSH key in $KEYS. From your PC: ssh-keygen -t ed25519, then ssh-copy-id you@vps. Do that before anything else here."; fi
if [ "$KEY_ONLY" = 0 ]; then
  say "  Password login left alone (pass --ssh-key-only when your key works)."
elif [ ! -s "$KEYS" ]; then
  die "--ssh-key-only with no authorized_keys would lock you out. Refusing."
elif [ "$APPLY" = 0 ]; then
  say "  would write /etc/ssh/sshd_config.d/99-mailnex.conf: PasswordAuthentication no,"
  say "  KbdInteractiveAuthentication no, PermitRootLogin prohibit-password, MaxAuthTries 3,"
  say "  X11Forwarding no, AllowAgentForwarding no — then sshd -t before reloading."
else
  say "  Keep THIS session open. Open a second terminal and prove key login works"
  say "  before you close anything. Provider web console is the other way back."
  confirm "Key login already tested from another terminal?" || die "test it first — this is the step that loses servers"
  sudo tee /etc/ssh/sshd_config.d/99-mailnex.conf >/dev/null <<'EOF'
# MailNex: one owner, one key.
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowAgentForwarding no
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
  sudo sshd -t && sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd
  ok "SSH is key-only. Test a NEW session now, before closing this one."
fi

say ""
say "5. Docker and the box itself"
if [ "$APPLY" = 1 ]; then
  sudo mkdir -p /etc/docker
  [ -f /etc/docker/daemon.json ] && sudo cp /etc/docker/daemon.json "/etc/docker/daemon.json.bak-$(date +%s)"
  sudo tee /etc/docker/daemon.json >/dev/null <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true,
  "no-new-privileges": true
}
EOF
  ok "Docker log rotation + live-restore (takes effect on the next docker restart; not forced now)"
  sudo tee /etc/sysctl.d/99-mailnex-hardening.conf >/dev/null <<'EOF'
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.tcp_syncookies = 1
kernel.dmesg_restrict = 1
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
EOF
  sudo sysctl -q --system; ok "sysctl baseline"
else
  say "  would set Docker log rotation (10m x5), live-restore, no-new-privileges"
  say "  would apply a small sysctl baseline (rp_filter, no redirects, syncookies)"
fi
[ -f .env ] && { P="$(stat -c %a .env 2>/dev/null || echo '?')"
  [ "$P" = 600 ] && ok ".env is mode 600" || { warn ".env is mode $P"; run chmod 600 .env; }; }
say "  Disk encryption: most VPS images are not encrypted at rest, and a stolen"
say "  snapshot contains .env. Provider snapshot access + your provider account"
say "  2FA are the real controls. Turn 2FA on at the provider, not just in MailNex."

cat <<'EOF'

6. What this script cannot do for you
   - 2FA in MailNex (Settings -> Security) and 2FA at the VPS provider and
     the domain registrar. The registrar is the one people forget, and DNS
     control is mailbox control.
   - Prove it from OUTSIDE: from your PC, only 22/80/443 should answer.
     docs/VPS-SECURITY.md has the exact check and the monthly list.
   - Backups off this box (scripts/backup-scheduled.sh) and a restore you
     have actually watched succeed.
EOF
[ "$APPLY" = 0 ] && say "Dry run complete — nothing changed."
exit 0
