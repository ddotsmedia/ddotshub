#!/usr/bin/env bash
# One-time, run BY HAND on the VPS as a sudoer (normal-mode session). Adds ONLY the ddotshub vhost.
# Usage: DDOTSHUB_DOMAIN=ddotshub.com VPS_IP=<public ip> CERTBOT_EMAIL=<you> bash nginx-setup.sh
set -euo pipefail
: "${DDOTSHUB_DOMAIN:?}" "${VPS_IP:?}" "${CERTBOT_EMAIL:?}"
SITE=/etc/nginx/sites-available/ddotshub.conf
# 1. DNS must already point here (we never change DNS).
for h in "$DDOTSHUB_DOMAIN" "www.$DDOTSHUB_DOMAIN"; do
  got=$(dig +short A "$h" @1.1.1.1 | tail -1)
  [[ "$got" == "$VPS_IP" ]] || { echo "$h resolves to '${got:-nothing}', not $VPS_IP; fix DNS first" >&2; exit 2; }
done
# 2. No other vhost may already claim the name.
if sudo nginx -T 2>/dev/null | grep -E "server_name" | grep -v "^#" | grep -qw "$DDOTSHUB_DOMAIN" && [[ ! -f $SITE ]]; then
  echo "another nginx site already uses $DDOTSHUB_DOMAIN; aborting" >&2; exit 3
fi
# 3. Record current status codes of every existing site for the post-check.
sudo nginx -T 2>/dev/null | awk '/server_name/ {for (i=2;i<=NF;i++) print $i}' | tr -d ';' | grep -vE '^(_|localhost|\*)' | sort -u > /tmp/ddh-sites.txt
while read -r s; do echo "$s $(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$s" || echo 000)"; done < /tmp/ddh-sites.txt > /tmp/ddh-sites-before.txt
# 4. Install the vhost, test, reload (never restart).
envsubst '${DDOTSHUB_DOMAIN}' < "$(dirname "$0")/../nginx/ddotshub.conf.tmpl" | sed "s/server_name $DDOTSHUB_DOMAIN;/server_name $DDOTSHUB_DOMAIN www.$DDOTSHUB_DOMAIN;/" | sudo tee "$SITE" >/dev/null
sudo ln -sf "$SITE" /etc/nginx/sites-enabled/ddotshub.conf
if ! sudo nginx -t; then sudo rm -f /etc/nginx/sites-enabled/ddotshub.conf; echo "nginx -t failed; vhost disabled, nothing reloaded" >&2; exit 4; fi
sudo systemctl reload nginx
# 5. TLS for ddotshub only.
sudo certbot --nginx -d "$DDOTSHUB_DOMAIN" -d "www.$DDOTSHUB_DOMAIN" --non-interactive --agree-tos -m "$CERTBOT_EMAIL" --redirect
# 6. Every other site must return the same status as before.
while read -r s; do echo "$s $(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$s" || echo 000)"; done < /tmp/ddh-sites.txt > /tmp/ddh-sites-after.txt
diff -u /tmp/ddh-sites-before.txt /tmp/ddh-sites-after.txt && echo "all existing sites unchanged"
curl -fsS -o /dev/null -w "ddotshub: %{http_code}\n" "https://$DDOTSHUB_DOMAIN/"
