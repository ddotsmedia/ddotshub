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
