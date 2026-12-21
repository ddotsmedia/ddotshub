# Runbook

## Blast-radius check (VPS, read-only) — not yet run
No VPS access was supplied (see BLOCKED.md). Before the first deploy, run in a normal-mode session and paste the findings here:
```
ss -tlnp | grep -E ':(3410|3411|80|443)\b'
sudo nginx -T 2>/dev/null | grep -E 'server_name|listen' | sort -u
pm2 jlist | jq -r '.[].name'
docker ps --format '{{.Names}} {{.Ports}}'; docker compose ls
free -m; df -h /; nproc; uptime
```
Rules: ddotshub shares no Postgres/Redis/Meilisearch; on a port clash change ddotshub's ports only; skip the deploy if free RAM after deploy would drop below 1 GB.

## First deploy
1. `sudo mkdir -p /opt/ddotshub && cd /opt/ddotshub`; copy `infra/docker-compose.yml`; write `.env` from secrets (`chmod 600 .env`). Keys: see `.env.example`.
2. Add repo secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` (environment `production`). Merge to `main` → CI → `deploy.yml` pushes `ghcr.io/ddotsmedia/ddotshub-{api,web}:<sha>`, SSHes in, `docker compose -p ddotshub pull && up -d`, health-checks `:3411/readyz` and `:3410/`, rolls back to `.last_tag` on failure.
3. Nginx + TLS (only once DNS for ddotshub.com already points here): `DDOTSHUB_DOMAIN=ddotshub.com VPS_IP=<ip> CERTBOT_EMAIL=<email> bash infra/deploy/nginx-setup.sh` (adds only the ddotshub vhost, `nginx -t` before reload, certbot, before/after status check of every other site).
4. Seed the first admin: `docker compose -p ddotshub exec -e ADMIN_EMAIL=… -e ADMIN_PASSWORD=… api node dist/scripts/seed-admin.js`. Never run `seed.js` in production (it refuses).

## Operations
- Restart: `docker compose -p ddotshub up -d`. Logs: `docker compose -p ddotshub logs -f --since 10m api web`.
- Rollback: `TAG=<previous sha> docker compose -p ddotshub up -d` (`.last_tag` holds the last good sha).
- Emergency withdrawal: `/admin/review` → Withdraw. Clients check `/v1/releases/status` before every install, so new runs are blocked immediately; restore requires fresh evidence.
- Backups: `docker compose -p ddotshub exec db pg_dump -U ddotshub ddotshub | gzip > ddotshub-$(date +%F).sql.gz`; restore-test into an isolated DB before launch (plan §6).
- Forbidden: `docker system prune`, volume prune, `docker compose down -v`, touching other projects' nginx/compose/PM2 entries.

## Windows client release (Phase 2)
1. Actions → **Release (Windows client)** → version (e.g. `0.2.0-beta.1`) and channel. It runs behind the `signing` environment. Signing provider comes from the `SIGNING_PROVIDER` variable (`none` default; `ksp` once the OV/HSM certificate exists). Stable refuses unsigned or self-signed builds.
2. Download the artifact: `ddotshub-<version>-win-x64.zip` + `client-release.json` (sha256).
3. Upload the zip to its final https URL.
4. Publish the signed manifest (admin session cookie from `/admin`):
   `curl -X POST https://ddotshub.com/v1/admin/client-releases -H 'content-type: application/json' -b 'ddh_admin=<cookie>' -d '{"channel":"beta","version":"0.2.0-beta.1","url":"https://…/ddotshub-0.2.0-beta.1-win-x64.zip","sha256":"<from client-release.json>","notes":"…"}'`
5. Clients see it under Settings → Check for ddotshub updates (or `ddotshub-engine client-update --channel beta`).
6. Withdraw a bad build: `POST /v1/admin/client-releases/<id>/withdraw`; clients fall back to the previous release. Rows are never deleted; every publish/withdraw is in the audit log.

## Beta evidence
- Beta testers: Settings → turn on anonymous install results.
- `GET /v1/admin/reports/summary?days=30` (reviewer or admin): attempts, verified, failed and success % per package version. Simulated reports are stored with `evidence=simulated` and must be excluded from the §6 gate.
