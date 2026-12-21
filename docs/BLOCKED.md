# Blocked

Hard stops and failures, skipped and recorded per build prompt rule 2. Format: `- item — why — what unblocks it`.

- VPS deploy (§12) — the VPS host is now known (kept out of the repo; goes in the `VPS_HOST` secret), but `VPS_USER` and `VPS_SSH_KEY` are still missing, and the read-only blast-radius check plus `/opt/ddotshub/.env` creation need a normal-mode session on the VPS — add `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` as GitHub Actions secrets in the `production` environment (Settings → Environments → production), create `/opt/ddotshub/.env` on the server from `.env.example` (`POSTGRES_PASSWORD`, `DATABASE_URL`, `PLAN_SIGNING_KEY_ID`, `PLAN_SIGNING_KEY_PEM`, `PUBLIC_BASE_URL`, `ADMIN_EMAIL`/`ADMIN_PASSWORD`), then run §12.
- Domain, Nginx vhost and TLS — no `DDOTSHUB_DOMAIN` is set and DNS changes are a hard stop — choose the domain, point DNS at the VPS, then render `infra/nginx/ddotshub.conf.tmpl` and run certbot (§12.5).
- Live post-deploy checks (§12.6–7: other sites' status codes, Playwright smoke against the live URL, 5-minute log watch) — depend on the deploy above.
- Windows code-signing certificate — buying or requesting a certificate costs money; Azure Artifact Signing is likely unavailable to a UAE entity — buy an OV certificate with a cloud HSM, then finish `.github/workflows/release.yml` (it is a stub behind the `signing` environment and fails on purpose).
- Production plan-signing key — must be generated into a secret store, not in CI — run `pnpm --filter @ddotshub/api gen:keys ddh-prod-<yyyymm>` on a trusted machine, store the private PEM as `PLAN_SIGNING_KEY_PEM`, commit only `windows/engine/Crypto/keys/ddh-prod-*.pem` (current + next).
- Live Windows Sandbox proof (`evidence: live`) — Windows Sandbox can't run on hosted CI runners, and enabling Windows features on the dev PC is a hard stop — on a Windows 11 Pro PC with Sandbox already enabled, run `pwsh tests/vm/run-proof.ps1 -Mode sandbox`. Until then the proof is `live-ci` (disposable runner) or simulated.
- `winget show` on a real Windows host for all 20 candidates — no Windows host in the build container; feasibility used winget-pkgs manifests — run `ddotshub-engine check` plus the Sandbox proof per app before approving beyond the 3 dev-fixture apps.
- Real reviewer evidence and approvals — the 3 approved apps carry `dev-fixture` evidence only (dev seed) — a reviewer must approve each variant with Sandbox evidence in `/admin/review` before launch; nothing in production is approved yet.
- 100 reviewed catalogue entries (Phase 1 goal) — needs human review time per entry — grow from the 19 feasible candidates via `catalog.refresh` + `/admin/review`.
- Brand assets — Ddotsmedia brand files weren't supplied — replace values in `apps/web/styles/tokens.css` only.
