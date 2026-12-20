# ddotshub — Final implementation plan (v2)

Help someone set up a new Windows PC in one sitting. They choose applications on the web, review what will change on the PC, and see exactly what succeeded.

Status: name confirmed. Repository: https://github.com/ddotsmedia/ddotshub (private). Local workspace: `D:\Websites\ddotshub`. Stack, schedule, release targets and the commercial model are adopted defaults that can be revised. Domain, VPS capacity and signing provider are supplied as optional settings. When one is missing, the build continues up to that point and records the gap.

---

## 1. First release decision

- Windows 11 x64 only, guest workflow (no accounts).
- A small approved catalogue must install reliably before the catalogue grows.
- Personal setup stays free. Test demand for paid technician reports before building remote management.

| Audience | Successful session |
|---|---|
| Home user | Choose a starter pack, remove unwanted apps, install the rest without registering. |
| Developer | Save an exact list of tools, inspect versions, repeat it on another workstation. |
| Technician | Get customer approval, install a reusable selection, hand over a report without keeping access. |
| Business admin (later) | Manage enrolled devices with staged updates, approval records and org policies. |

**First proof of value.** On a clean, disposable Windows machine (Windows Sandbox), select three apps: one to install, one already current, and one simulated as unavailable. The client installs the eligible app, skips the current one and explains the failure. A retry leaves the successful items untouched.

---

## 2. Website and setup builder

Search, selection and the running total sit above the fold. Installation choices stay visible while the user browses.

| Route | Required behaviour |
|---|---|
| `/` and `/apps` | Starter packs, category filters, search, grid/list toggle. Matches names, aliases and publishers. Selections persist across searches and refreshes (localStorage). |
| `/apps/[slug]` | Publisher, supported OS, licence link, source, version, last test date, install scope, known prompts. Install is disabled when approval has expired or the release is withdrawn. |
| `/packs/[slug]` | Preview and edit a collection. Duplicate IDs are merged once. Conflicts must be resolved before continuing. |
| `/setup` | Selections, known and unknown download sizes, licence links, compatibility warnings. Creates a plan, then shows the handoff code, QR code and `.ddplan` download. A client download appears only when a signed build URL is configured. |
| `/help`, `/trust` | Windows prompts, release verification, privacy, error recovery, package reporting, service status. |
| `/admin` | Role-restricted (`reviewer`, `admin`): catalogue review, test evidence, approvals, withdrawals, audit history. |

**Layout.** On desktop: a filter column, a results grid and a sticky selection summary. On mobile: a bottom selection bar and a full-screen review sheet. App tiles use neutral monograms, not publisher logos. Provisional colours live in theme tokens until Ddotsmedia brand files arrive. The site supports light and dark themes, visible focus, screen-reader live regions and reduced motion. **Logical CSS properties are used everywhere** so Arabic RTL can be added later.

**Handoff.** An 8-character code and QR code, 30-minute TTL, single use per device, plus an optional `ddotshub://plan/<id>?t=<token>` link. Device inventory never goes in a link.

**Acceptance.** At 360, 768 and 1440 px, a user can complete selection by keyboard. Clearing filters keeps the basket. Removing the last item disables export. An expired link offers a fresh start. Only reviewed public pages are indexed. `/setup`, `/admin` and plan pages are `noindex`.

---

## 3. Technical architecture

The server publishes approved choices. The local client decides whether each action is allowed on that PC.

| Component | Implementation |
|---|---|
| Web | Next.js (App Router), React, TypeScript, Tailwind, shadcn/ui, TanStack Query. Public catalogue pages are server-rendered. |
| API + worker | NestJS on Fastify, OpenAPI, Zod validation. pg-boss runs in the API process in Phase 1 (`WORKER_ENABLED=true`). `apps/worker` is kept as an entry point for splitting it out later. A detected update only ever creates a *candidate*. |
| Data | PostgreSQL 17, Drizzle migrations, full-text search with `pg_trgm`. Dedicated search or a cache is added only after a measured bottleneck. |
| Windows | .NET 10 LTS. `windows/engine`: a library plus a CLI that runs the six-step pipeline. `windows/client`: an unpackaged WinUI 3 shell over the engine. SQLite holds local state. Inventory and logs stay on the device. |
| Contracts | Zod in `packages/contracts` → JSON Schema → generated C# records. CI fails if they drift. |
| Signing | Plans: ECDSA P-256/SHA-256 over the exact payload bytes. The client embeds public keys (current and next). Binaries: OV certificate with cloud HSM. Release signing is kept separate from regular CI. |
| Ops | Docker Compose project `ddotshub` with its own Postgres container (no published port), web and API bound to `127.0.0.1`, and Nginx in front. Images are built by GitHub Actions and pushed to ghcr.io. The VPS only pulls them. |
| Repo | `apps/web`, `apps/api`, `apps/worker`, `packages/contracts`, `windows/engine`, `windows/client`, `windows/engine.tests`, `tests/e2e`, `tests/vm`, `infra`, `docs`. |

**Data model.** Application → package → immutable release → installer variant. Each variant records architecture, source and source ID, publisher, version, expected digest, scope, test evidence and approval state (`candidate`, `approved`, `withdrawn`, `expired`). A pack revision references package IDs. A plan resolves those IDs to approved variants at creation time.

**API (first flow).**
- `GET /v1/apps?cursor=&q=&category=`: cursor pagination.
- `GET /v1/packs/{slug}`: current revision.
- `POST /v1/plans {clientRequestId, packageIds[]}`: an identical repeat returns the same plan. Unknown IDs → 422. Reusing a request ID with a different body → 409. Returns `{planId, accessToken, handoffCode, expiresAt}`.
- `GET /v1/plans/{id}` and `GET /v1/plans/{id}/signed`: require `Authorization: Bearer <accessToken>`.
- `GET /v1/handoff/{code}`: exchanges the code for a plan ID and token, once.
- `GET /v1/releases/status?ids=`: live withdrawal check used by the client.
- `GET /healthz`, `GET /readyz`.

---

## 4. Windows installation and trust

There is one signed client per release. The user's choices travel in a separate signed `.ddplan` file. The client never accepts a command, executable path or arbitrary URL from a plan.

| Step | Control |
|---|---|
| 1 Review | Resolve exact package ID, source, approved version, architecture and scope. Show licence links, possible prompts and proposed changes. Collect explicit consent. |
| 2 Preflight | Check Windows version and build, WinGet presence and version, free disk space, and existing software (`winget export --include-versions`). If WinGet is missing, show supported recovery steps. Never downgrade. |
| 3 Validate | Check schema, signature, expiry and live withdrawal status. Block untrusted, stale or revoked items. A valid plan alone does not authorise installation. |
| 4 Install | `winget install --id <id> --exact --version <v> --source winget --scope <scope> --silent --accept-source-agreements --accept-package-agreements --disable-interactivity`. One at a time. Never `--force` or `--ignore-security-hash`. Never force a restart. If the approved version is missing from the source → blocked. |
| 5 Confirm | Re-check inventory. States: `installed`, `current`, `cancelled`, `blocked`, `restart_pending`, `failed`, `unconfirmed`. |
| 6 Recover | Persist per-item state in SQLite. After an interruption, reconcile and retry only eligible failures. No rollback claims. |

**Release approval.** A reviewer checks publisher terms, official source, expected signature where available, installer hash and clean-VM results. If the adapter cannot enforce a required check, the variant is blocked. A newer release is never silently substituted.

**Emergency response.** Withdraw the release, block new runs (the status endpoint), preserve evidence, assess affected versions and publish recovery guidance. Restoring requires fresh approval.

**Privacy.** Opt-in anonymous result reporting only: package ID, version, state and error code. No user names, paths or machine names.

---

## 5. Delivery roadmap

| Phase | Effort | Output and gate to advance |
|---|---|---|
| 0 Feasibility | 2–3 wks | 20 candidates checked against the WinGet source. Exclusions, licence restrictions and privilege behaviour recorded. Three-app proof in Windows Sandbox. |
| 1 Web MVP | 4–6 wks | Guest catalogue, packs, setup review, plan API, signed plans, handoff, admin approval queue, engine CLI with simulated and real providers. Goal of 100 reviewed entries. |
| 2 Windows beta | 5–8 wks | Signed client, local inventory, install reports, manual update checks. Passes Section 6 before public access. |
| 3 Personal | 4–6 wks | Opt-in accounts, versioned collections, comparison, migration, scheduled updates. Software selections only; no passwords, keys or personal files. |
| 4 Technician | 6–10 wks | Customer approval, branded PDF reports, revocable sessions. Interview five repair shops first. Verify that handover ends access. |
| 5 Fleet | 8–12 wks | Org boundaries, enrollment, policy approval, staged updates, billing, audit export. Separate security review before remote operation. |

**Later.** AI may recommend approved IDs, but every suggestion is validated against the catalogue and stays editable. Installation must work without AI. macOS, Linux, private sources and offline cache each need their own feasibility review. Metrics: setup completion, repeat use, technician time saved.

---

## 6. Quality and operating controls

Success means the expected software and version are confirmed on the device.

| Area | Evidence before launch |
|---|---|
| Windows reliability | At least 200 eligible attempts across variants and clean snapshots. At least 98% verified success. Skips, cancellations and blocks are reported separately. Consistently failing variants are held. |
| Recovery | Interrupted download, no network, disk full, denied elevation, reboot pending, missing package, newer version already installed. No unwanted retry or downgrade. |
| Trust | Altered plans, wrong source, expired links, withdrawn releases and digest mismatches are all rejected. Zero unauthorised executions. |
| Web and API | Vitest, Playwright, API contract and migration tests. p95 search under 300 ms at 25 concurrent users on a documented dataset (k6). |
| Privacy | CI log scan for tokens, user names and paths. Deletion and link-expiry tests. Cross-org denial (Phase 5). |
| Operations | Restore a backup into an isolated DB. Rehearse app rollback, client withdrawal and a failed migration. Record recovery time and owner. |

**Infrastructure.** Use the existing Ddotsmedia VPS only after measuring peak CPU, memory, disk and spare capacity. Estimated workload: 1.55–3.2 GB RAM and 10–25 GB disk. Installer tests always run on disposable Windows machines. Early cost range: AED 105–1,425 per month, excluding labour, legal review and security assessment. Get quotes before spending. Prefer the publisher's own downloads and never redistribute binaries without rights.

---

## 7. Automation rules for the coding agent

- No questions. The agent decides, logs the decision in `docs/ASSUMPTIONS.md` and continues.
- **Hard stops** (skip, record in `docs/BLOCKED.md`, continue): spending money, buying certificates, DNS changes, enabling Windows features or rebooting the dev PC, destructive commands, and touching any other project on the VPS.
- Simulated results are never reported as live evidence.
- Local first, then CI, then VPS, following the blast-radius and verification steps in `03-build-prompt.md`.

**Backlog (Phase 0–1):** DH-01 Contracts · DH-02 Web flow · DH-03 Adapter (simulated + real WinGet) · DH-04 Sandbox proof · DH-05 Admin approvals · DH-06 Signed plans + handoff · DH-07 CI/CD + VPS deploy.

## References
- WinGet install: https://learn.microsoft.com/en-us/windows/package-manager/winget/install
- WinGet import: https://learn.microsoft.com/en-us/windows/package-manager/winget/import
- WinGet return codes: https://github.com/microsoft/winget-cli/blob/master/doc/windows/package-manager/winget/returnCodes.md
- Artifact Signing eligibility: https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart
- Windows Sandbox config: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file
- Ninite security / Pro (benchmark): https://ninite.com/security · https://ninite.com/pro
