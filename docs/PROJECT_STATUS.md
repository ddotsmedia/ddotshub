# Project status

Facts only. Updated 2026-12-20 at the end of the Phase 0 + 1 build.

## Repository
- Remote `github.com/ddotsmedia/ddotshub` (private) had no commits; `main` starts with `docs/PLAN.md`. Phase 0 + 1 is on PR branch `claude/project-thread-zuuz43`.
- No `AGENTS.md` or `CLAUDE.md`.

## Toolchain used for the build (Linux container)
| Tool | Version |
|---|---|
| Node | 24.24.0 |
| pnpm | 10.34.10 |
| .NET SDK | 10.0.116 |
| PostgreSQL | 16.15 (local), 17 (CI service + compose) |
| Docker | not available locally; images are built in CI |
| winget / Windows Sandbox | not available locally; Windows steps run on GitHub `windows-2025` runners |

## Layout
`packages/contracts` (Zod → JSON Schema → C#), `apps/api` (NestJS + Fastify, Drizzle, pg-boss), `apps/worker` (thin entry, unused in Phase 1), `apps/web` (Next.js 16), `windows/engine` (+ CLI), `windows/engine.tests`, `windows/client` (WinUI 3 unpackaged), `tests/e2e`, `tests/load`, `tests/vm`, `infra`, `.github/workflows`.

## How to run locally
```
pnpm install && pnpm -r build
docker compose -f infra/docker-compose.yml -p ddotshub-dev up -d db   # or any Postgres; set DATABASE_URL
pnpm --filter @ddotshub/api gen:keys ddh-dev-local                    # writes .env.local + engine public key
pnpm --filter @ddotshub/api db:migrate && pnpm --filter @ddotshub/api import:candidates && pnpm --filter @ddotshub/api seed
ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm --filter @ddotshub/api seed:admin
pnpm --filter @ddotshub/api dev    # :3411, OpenAPI at /v1/docs
pnpm --filter @ddotshub/web dev    # :3410
dotnet run --project windows/engine -- run --code XXXX-XXXX --simulate --yes
```

## Phase 2 (Windows beta) — built 2026-12-21
- API: `POST /v1/updates/check`, `POST /v1/reports` (opt-in, anonymous), `GET /v1/client/latest?channel=`, admin `client-releases` publish/list/withdraw and `reports/summary`. Migration `0002_client_updates_reports`.
- Engine: `inventory`, `updates [--plan]`, `client-update [--download]`, `settings --reports on|off`; signed client-release verification; SHA-256-checked downloads; reports sent after `run`/`retry` only when opted in.
- Client (WinUI 3): App updates page (approved updates → new signed plan → Review & consent), Settings page (anonymous reports toggle, channel, ddotshub update check + verified download).
- Release: `release.yml` builds, signs through `windows/signing/sign.ps1` (pluggable), zips and emits the sha256; CI smoke-tests the signing step with a throwaway certificate.
- Tests: vitest (API 25, contracts 9) and xunit (54) pass locally on Linux; the WinUI client compiles only on the Windows CI job.
- Not done (see BLOCKED.md): real code-signing certificate, download hosting, VPS deploy, the §6 beta evidence gate.

## Phase 3 (Personal) — built 2026-12-21
- API: `/v1/account` (register, login, logout, me, delete), `/v1/collections` (list, create, rename, delete, revisions, diff, compare with a PC, import from a PC, plan). Migration `0003_accounts_collections`.
- Web: `/account` — sign in or create an account, save the selection as a collection, load it back, save new revisions, history, create an install plan (handoff code), import an old PC, delete account.
- Engine: `inventory --json`, `schedule --day --at [--auto-install] | --off`, `scheduled-run`. Client Settings: weekly check toggle and automatic user-scope installs.
- Tests: API vitest 32, contracts 9, engine xunit 63, Playwright account flow + axe on /account (run locally with a fixture app).
- Email verification, password reset and change are built (`/v1/account/verify`, `/password/forgot|reset|change`, web `/account/verify`, `/account/reset`). Real sending waits for `SMTP_URL`; see BLOCKED.md.

## Phase 4 (Technician) — built 2026-12-21
- API: `/v1/tech` (profile, jobs, plan, handover, revoke, report.pdf), `/v1/approve/{token}` (customer view, approve/decline, revoke), `/v1/jobs/{id}/results`, `/v1/plans/{id}/revoked`. Migration `0004_technician_jobs`.
- Engine/client: live plan-revocation check in Validate (fails closed); job results upload after a run started from a technician code.
- Web: `/tech` (profile, new job from selection, jobs with install code, hand over, revoke, PDF) and `/approve/{token}` for customers.
- Tests: API vitest 37, engine xunit 66, Playwright technician + account flows and axe on /tech (local, fixture app).
- Repair-shop interviews (plan §5 Phase 4) were not done; defaults are listed in ASSUMPTIONS.md under Phase 4.

## Phase 5 (Fleet) — built 2026-12-21
- API: `/v1/orgs` (create, delete, members, enrollment tokens, devices with compliance, policies with approval, staged rollout, remote-install setting, test-mode billing behind `BILLING_ENABLED` (off: launch is free), audit CSV) and `/v1/fleet` (enroll, device desired/report/plan). Migration `0005_fleet`.
- Engine: `enroll`, `fleet-sync` (report-only unless server flag + org + device opt-in), `fleet-leave`.
- Web: `/org` (devices, enrollment, policy, rollout, members, billing card only when `BILLING_ENABLED=true`, remote-install status, audit export).
- Tests: API vitest 45, engine xunit 71, Playwright fleet/technician/account flows and axe on /org (local, fixture app).

## Pre-launch hardening — 2026-12-21
- Accounts: email verification, password reset and change behind a pluggable mailer (`SMTP_URL`; dev outbox otherwise). Migration `0006_account_email`.
- Internal security review: `docs/SECURITY_REVIEW.md` (12 findings fixed, open risks listed for the external reviewer).
- Technician logo upload (PNG/JPEG ≤ 40 KB) on approval pages and PDF reports. Migration `0007_tech_logo`.
- Org email alerts for admin/owner changes, policy drafts and approvals, forced promotions and the remote-install switch.
- Device token rotation on every `fleet-sync` (`POST /v1/fleet/device/rotate`). Migration `0008_device_token_rotation`.
