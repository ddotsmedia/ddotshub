#!/usr/bin/env bash
# Runs ON the shared VPS (35+ live Docker projects). Touches only compose project "ddotshub".
# Never: prune, `down`, `-v`, restart of other containers, nginx changes. Usage: SHA=<sha> bash remote-deploy.sh
set -euo pipefail
P=ddotshub
DIR=/opt/ddotshub
cd "$DIR"
[ -f .env ] || { echo "missing $DIR/.env" >&2; exit 2; }
PREV=$(cat .last_tag 2>/dev/null || echo latest)

# --- Pre-flight (read-only) -------------------------------------------------
# 1. Ports 3410/3411 must be free or already ours.
for port in 3410 3411; do
  owner=$(docker ps --filter "publish=$port" --format '{{.Label "com.docker.compose.project"}}' | sort -u | tr '\n' ' ')
  if ss -Htln "sport = :$port" | grep -q . && [[ "$owner" != "$P " ]]; then
    echo "port $port is used by something other than $P ($owner); aborting without changes" >&2; exit 3
  fi
done
# 2. Headroom: >= 1 GB RAM available after our ~2 GB limits, >= 5 GB disk for images.
avail_mb=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
ours_mb=$(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' 2>/dev/null | awk -v p="$P-" 'index($1,p)==1 {split($2,a,"MiB"); s+=a[1]} END {print int(s)}')
need_mb=$(( 2048 - ${ours_mb:-0} ))
if (( avail_mb - need_mb < 1024 )); then echo "only ${avail_mb} MB available; deploying would leave < 1 GB; aborting" >&2; exit 4; fi
disk_gb=$(df -BG --output=avail /var/lib/docker 2>/dev/null | tail -1 | tr -dc 0-9)
if (( ${disk_gb:-0} < 5 )); then echo "less than 5 GB free for Docker; aborting" >&2; exit 4; fi
# 3. Snapshot every OTHER container's state.
snapshot() { docker ps -a --format '{{.Names}} {{.State}} {{.Status}}' | grep -v "^$P-" | sed -E 's/ \(.*//; s/Up [^(]*/Up/; s/Exited \(([0-9]+)\).*/Exited(\1)/' | sort; }
snapshot > /tmp/ddh-before.txt

# --- Deploy (ddotshub only) -------------------------------------------------
ok=1
TAG=$SHA docker compose -p "$P" pull --quiet && TAG=$SHA docker compose -p "$P" up -d --remove-orphans || ok=0
if (( ok )); then
  ok=0
  for i in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:3411/readyz >/dev/null && curl -fsS -o /dev/null http://127.0.0.1:3410/; then ok=1; break; fi
    sleep 2
  done
fi

# --- Post-check: no other project changed state ------------------------------
sleep 5
snapshot > /tmp/ddh-after.txt
if ! diff -u /tmp/ddh-before.txt /tmp/ddh-after.txt; then
  echo "WARNING: other containers changed state during the deploy (diff above). ddotshub never touches them; investigate before retrying." >&2
  ok=0
fi

if (( ok )); then echo "$SHA" > .last_tag; echo "deployed $SHA"; exit 0; fi
echo "deploy failed; rolling ddotshub back to $PREV" >&2
TAG=$PREV docker compose -p "$P" up -d --remove-orphans
exit 1
