# ddotshub internal security review (December 2026)

**What this is.** The project's own review, written before launch and before the independent review that the plan requires for fleet remote operation. It is a starting point for the external reviewer, not a substitute. Remote installs on fleet devices stay off (`FLEET_REMOTE_INSTALL=false`) until that external review signs off.

**Scope.** The whole repository at the commit that adds this file:
- API: `apps/api` (NestJS + Fastify, Postgres)
- Web: `apps/web` (Next.js)
- Windows engine: `windows/engine` (.NET CLI that verifies and runs plans)
- Client: `windows/client` (WinUI, a thin layer over the engine)
- Infrastructure templates: `infra/` (Compose, Nginx)

Not in scope:
- The VPS itself and its other tenants
- DNS and TLS issuance
- The code-signing pipeline, beyond `windows/signing/sign.ps1`
- Third-party services that aren't chosen yet (mail, payments)

**Method.**
1. Read every API route and its authorisation check.
2. Traced every token, from where it is created to where it is stored, checked and expired.
3. Read the engine's trust path, from signature check to `winget install`, with extra attention on fleet remote installs and other unattended runs.
4. Checked the web for injection sinks.
5. Checked the Nginx template and proxy trust.

Each fix below has an automated test. Severity reflects impact if it were exploited in production, with remote installs switched on.

## How trust works (for the reviewer)

**Plans.**
- Every install comes from a **signed plan**: ECDSA P-256 over the exact payload bytes. The engine verifies with public keys compiled into it (`windows/engine/Crypto/keys/*.pem`), *before* it parses anything.
- The engine then checks:
  - the plan has not expired
  - the item shape is valid, with a strict WinGet id pattern (never a path, URL or shell text)
  - live withdrawal status and live plan revocation, failing closed when the service can't be reached
  - the exact version is present in the WinGet source
  - no downgrade
- `winget` runs with `ProcessStartInfo.ArgumentList` and never through a shell. It never uses `--force` or `--ignore-security-hash`.

**Plan delivery.**
- **Guests** get a plan through a 30-minute access token and a one-time 8-character handoff code.
- **Technicians** get one only after the customer approves through a 7-day link that has no account behind it. Handover or revocation kills every token for the job.
- **Fleet devices** authenticate with a long-lived device token (stored as a SHA-256 hash on the server, DPAPI on the PC). They only report, unless all three switches are on:
  1. the server flag `FLEET_REMOTE_INSTALL`
  2. the org owner's setting
  3. the device's opt-in at enrollment

**Accounts.**
- Personal accounts use argon2id with a 30-day httpOnly SameSite=Strict cookie. Staff use a separate table with 8-hour sessions.
- Email links are single-use and stored only as hashes.

**Logs.** Logs redact cookies, authorisation headers, tokens, passwords, handoff codes and the token parts of URLs. CI scans the logs for leaks.

## Findings fixed in this change

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| S1 | High | **Rate limits could be bypassed.** Fastify trusted every `X-Forwarded-For` hop (`trustProxy: true`), and Nginx appended to whatever chain the client sent. So the client chose its own IP, and every per-IP limit could be dodged: sign-in brute force, handoff-code guessing, enrollment, plan creation. | The API trusts exactly `TRUST_PROXY_HOPS` hops (default 1). Nginx now overwrites `X-Forwarded-For` with `$remote_addr`. | `ratelimit.test.ts` |
| S2 | High | **An org admin could demote an owner, including the last owner.** The member upsert only checked who may *grant* owner, not who may *remove* it. An admin could strip every owner and take the org. | Only owners change an owner's role, and the last owner can't be demoted (409). | `fleet.test.ts` "admin cannot demote an owner" |
| S3 | Medium | **A technician job id was a key to the job's plan.** The job plan used the job id as its `clientRequestId`, and the public `POST /v1/plans` re-issues a fresh token and handoff code to anyone who repeats a known request id. Job ids appear on the PC, in report file names and in URLs. | Internal plans use a random key that never leaves the server. Repeat requests re-issue by plan id (`PlansService.reissue`), which refuses revoked or expired plans. | `tech.test.ts` "job id is not a key" |
| S4 | Medium | **Pausing a rollout did not stop remote installs.** Pilot devices kept getting plans for the paused revision. | While paused, `desired.remoteInstall` is false and `device/plan` returns 403. | `fleet.test.ts` "pausing a rollout" |
| S5 | Medium | **The engine ran any validly signed device plan.** Nothing tied it to the org's approved policy, so a server bug or a stolen signing key could push any WinGet package to every opted-in PC. The scheduled auto-install had the same gap for user-scope plans. | Before any install, the engine checks that every item matches the policy (same id **and** version). The scheduled run checks that every item was requested and is user scope. Anything else is a `PlanRejected`. | `FleetSecurityTests`, `ScheduledRunTests.Unattended_plan_that_is_not_all_user_scope_is_refused` |
| S6 | Medium | **The engine would send tokens to any `--api` URL, including plain `http://`.** `fleet-sync` sent the device token to whichever server it was pointed at. | Tokens go only over HTTPS (plain HTTP only for loopback). Enrollment pins the issuing server, and `fleet-sync` refuses a different `--api`. | `FleetSecurityTests.Tokens_only_travel_over_https_or_loopback` |
| S7 | Low | **Licence and homepage URLs from upstream manifests were stored and rendered as links unchecked.** A `javascript:` URL could be rendered. React 19 blocks these, but the catalogue should not depend on that. | Only http(s) URLs are kept at import (`httpUrl`), and the web renders only http(s) (`safeHref`). | `ratelimit.test.ts` "upstream URLs" |
| S8 | Low | **OpenAPI docs were public in production.** `/v1/docs` gave a full map of the attack surface. | Off in production unless `API_DOCS=true`. | `ratelimit.test.ts` "OpenAPI docs" |
| S9 | Low | **Staff sign-in (`/v1/admin/login`) had no rate limit.** | Added to the limited routes. | `ratelimit.test.ts` |
| S10 | Low | **Policy approval was not atomic.** Two approvals racing could start two rollouts, and a non-numeric revision caused a 500. | Approval is a conditional update, and the revision is validated. | `fleet.test.ts` |
| S11 | Low | **Device plans carried a live 30-minute handoff code they never use.** This added guessable surface. | Device plans are created without a handoff code. | `fleet.test.ts` |
| S12 | Info | **`enroll --token` puts the token on the command line**, where process lists and shell history can see it. | `DDH_ENROLL_TOKEN` env var is preferred. | Usage text |

The account work in the same release (email verification and password reset) also closed one gap: an unconfirmed account can't be added to an org, so nobody can pre-register a colleague's address and be added in their place.

## Open risks for the external reviewer

These are accepted for launch with remote installs off. They need a decision before `FLEET_REMOTE_INSTALL=true`.

1. **Server-held signing key (most important).**
   - **Risk:** `PLAN_SIGNING_KEY_PEM` lives in the API's environment. Whoever controls the API server can sign plans. S5 limits device plans to the policy the server itself serves, but an attacker with the server controls the policy too.
   - **Recommendation:**
     - Move signing to an HSM or KMS.
     - Better still, have each org's approver sign a policy with a key the device pins at enrollment, so a server compromise can't add packages to a fleet.
2. **Two-person approval can be defeated by a second account.** *(Partly mitigated since: owners and admins are now emailed about new admins, drafts, approvals (self-approvals flagged), forced promotions and the remote-install switch.)*
   - **Risk:** An admin can invite a second account they control (it only needs a confirmed email) and approve their own policy with it.
   - **Recommendation:**
     - Require approvers to have been members for some time.
     - Notify owners by email of every approval.
     - Or require an owner for approvals once the org has two owners.
3. **Device token lifecycle.** *(Partly addressed since: the engine rotates the token on every sync, and the previous token dies on first use of the new one. A thief who rotates first locks the real PC out, which shows up as a device that stops reporting; device key pairs remain the stronger fix.)*
   - **Risk:** Device tokens never expire and can't be rotated short of retire and re-enroll.
   - **Recommendation:** rotation on each sync, or short-lived tokens issued from a device key pair. That would also make a copied `state.db` useless.
4. **Fleet agent placement.**
   - **Risk:** The engine keeps state in the invoking user's `%LOCALAPPDATA%`, with the device token under DPAPI *LocalMachine* scope. A production fleet agent should run as a service under SYSTEM with state in a `%ProgramData%` folder ACL'd to SYSTEM and Administrators. It should also resolve `winget.exe` by full path, not `PATH` or the per-user App Execution Alias, when elevated.
   - **Recommendation:** review this together with the code-signing setup.
5. **Anonymous install reports can be poisoned.**
   - **Risk:** `/v1/reports` accepts anonymous results that feed the success-rate evidence. Rate limits now work (S1), but a determined actor can still skew the numbers.
   - **Recommendation:** accept reports only with a valid plan token, or weight them by distinct plans.
6. **No per-account sign-in lockout.**
   - **Risk:** Only per-IP limits apply, which slow distributed guessing but don't stop it. argon2id slows each guess, and resets need the inbox.
   - **Recommendation:** add per-account backoff and notify the user on reset.
7. **CSP allows `'unsafe-inline'` for scripts.**
   - **Risk:** The Next.js App Router needs inline bootstrap scripts.
   - **Recommendation:** move to nonce-based CSP via middleware.
8. **Customer approval links are bearer links (by design).**
   - **Risk:** Anyone holding the 7-day link can approve or revoke the job. Links use `noindex` and `no-referrer`, and the token is redacted from logs.
   - **Recommendation:** an optional short code the technician reads out to the customer.
9. **Dev mail outbox.**
   - **Risk:** Without `SMTP_URL`, mail (and its one-time links) stays in server memory, plus `MAIL_OUTBOX_FILE` if that is set. The HTTP view needs `MAIL_DEV_OUTBOX=true` and is always off in production.
   - **Recommendation:** set `SMTP_URL` before opening sign-ups.

## Checked and found sound

- **Signed envelopes**
  - The signature is checked before parsing.
  - Key id mismatch is rejected.
  - A client-release manifest can't be used as a plan, and a plan can't be used as a manifest (different required fields plus an explicit `kind`).
  - Client downloads must be HTTPS and are checked by SHA-256.
- **Tokens**
  - All are 32 random bytes and stored only as SHA-256, with constant-time comparison where they are looked up by id.
  - Handoff codes are single-use and matched through a unique index.
- **Org access**
  - Every org route checks membership and returns 404 to non-members, so org existence isn't disclosed.
  - Role checks run on every write.
  - Audit CSV export is safe from formula injection.
- **SQL:** all through the Drizzle or postgres.js tagged templates; no string-built SQL.
- **CSRF:** SameSite=Strict cookies, JSON-only bodies and no CORS. Cross-site writes are blocked by the browser.
- **Request size:** 64 KB body limit at both Nginx and Fastify; contract schemas cap array sizes.
- **Engine process execution**
  - `schtasks` and `winget` take argument lists only.
  - The schedule time and day are validated, and the engine path is checked to be absolute and quote-free.
- **Web**
  - The only `dangerouslySetInnerHTML` is a static theme script.
  - User text is rendered through React escaping.
  - Pages that carry tokens send `no-referrer`.

## Re-test checklist

```
pnpm --filter @ddotshub/api test          # includes ratelimit, fleet, tech, mail security tests
dotnet test windows/engine.tests          # FleetSecurityTests, ScheduledRunTests
```
