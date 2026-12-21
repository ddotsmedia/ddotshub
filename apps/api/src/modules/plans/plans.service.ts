import { ConflictException, GoneException, Injectable, NotFoundException, UnauthorizedException, UnprocessableEntityException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { CreatePlanReq, CreatePlanRes, PlanItem } from "@ddotshub/contracts";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { plans } from "../../db/schema.js";
import { keyId, signPayload } from "../../lib/signing.js";
import { newHandoffCode, newToken, safeEqualHex, sha256 } from "../../lib/tokens.js";
import { addHours, addMinutes, PLAN_TTL_HOURS, TOKEN_TTL_MIN } from "../../lib/time.js";
import { INSTALLABLE_CTE } from "../apps/apps.module.js";

type PlanRow = typeof plans.$inferSelect;

@Injectable()
export class PlansService {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql) {}

  /** `handoff: false` (device plans) issues no handoff code: the plan is fetched only with the returned access token. */
  async create(req: CreatePlanReq, opts: { handoff?: boolean } = {}): Promise<CreatePlanRes> {
    const handoff = opts.handoff ?? true;
    const ids = [...new Set(req.packageIds.map((s) => s.toLowerCase()))].sort(); // merge duplicates once
    const requestHash = sha256(JSON.stringify(ids));
    const existing = await this.db.query.plans.findFirst({ where: eq(plans.clientRequestId, req.clientRequestId) });
    if (existing) {
      if (existing.requestHash !== requestHash) throw new ConflictException("clientRequestId reused with a different selection");
      if (existing.expiresAt < new Date()) throw new GoneException("plan expired; start fresh with a new clientRequestId");
      return this.reissueToken(existing, handoff); // same plan, fresh 30-min token
    }
    const items = await this.resolveApproved(ids);
    const now = new Date(), expiresAt = addHours(now, PLAN_TTL_HOURS);
    const payload = { v: 1 as const, planId: randomUUID(), issuedAt: now.toISOString(), expiresAt: expiresAt.toISOString(), keyId: keyId(), items };
    const signed = signPayload(payload);
    const token = newToken(), code = handoff ? newHandoffCode() : null, tokenExpiresAt = addMinutes(now, TOKEN_TTL_MIN);
    const inserted = await this.db.insert(plans).values({ id: payload.planId, clientRequestId: req.clientRequestId, requestHash, ...signed,
      tokenHash: sha256(token), handoffCode: code, tokenExpiresAt, expiresAt }).onConflictDoNothing({ target: plans.clientRequestId }).returning({ id: plans.id });
    if (!inserted.length) return this.create(req, opts); // lost a race with an identical concurrent request
    return { planId: payload.planId, accessToken: token, handoffCode: code ?? "", expiresAt: expiresAt.toISOString(), tokenExpiresAt: tokenExpiresAt.toISOString() };
  }

  /** Fresh token and handoff code for a plan the server already holds (technician jobs). Refused once the plan is revoked or expired. */
  async reissue(planId: string) {
    const p = await this.db.query.plans.findFirst({ where: eq(plans.id, planId) });
    if (!p) throw new NotFoundException();
    if (p.revokedAt) throw new GoneException("plan revoked");
    if (p.expiresAt < new Date()) throw new GoneException("plan expired; create a new job");
    return this.reissueToken(p, true);
  }

  private async reissueToken(p: PlanRow, handoff = true) {
    const token = newToken(), now = new Date(), tokenExpiresAt = addMinutes(now, TOKEN_TTL_MIN);
    const code = !handoff ? null : p.handoffUsed || !p.handoffCode ? newHandoffCode() : p.handoffCode;
    await this.db.update(plans).set({ tokenHash: sha256(token), tokenExpiresAt, handoffCode: code, handoffUsed: false }).where(eq(plans.id, p.id));
    return { planId: p.id, accessToken: token, handoffCode: code ?? "", expiresAt: p.expiresAt.toISOString(), tokenExpiresAt: tokenExpiresAt.toISOString() };
  }

  /** Newest approved, unexpired x64 variant per package. Never falls back to a candidate. 422 lists every rejected id. */
  async resolveApproved(ids: string[]): Promise<PlanItem[]> {
    const sql = this.sql;
    const rows = await sql`with inst as (${INSTALLABLE_CTE(sql)})
      select p.id as package_id, p.source, p.source_id, a.name, a.licence_url, inst.*
      from packages p join applications a on a.id = p.application_id join inst on inst.package_id = p.id
      where p.id = any(${ids}::uuid[])`;
    const found = new Map(rows.map((r) => [r.package_id as string, r]));
    const rejected = ids.filter((id) => !found.has(id));
    if (rejected.length) {
      const known = await sql`select id from packages where id = any(${rejected}::uuid[])`;
      const knownSet = new Set(known.map((k) => k.id as string));
      throw new UnprocessableEntityException({ message: "some packages cannot be planned",
        rejected: rejected.map((id) => ({ packageId: id, reason: knownSet.has(id) ? "no approved, unexpired x64 release (candidate, withdrawn or expired)" : "unknown package" })) });
    }
    return ids.map((id) => {
      const r = found.get(id)!;
      return { packageId: id, name: r.name, licenceUrl: r.licence_url ?? null, knownPrompts: r.known_prompts ?? [],
        variant: { id: r.variant_id, arch: "x64" as const, source: "winget" as const, sourceId: r.source_id, version: r.version, publisher: r.v_publisher,
          scope: r.scope, expectedSha256: r.expected_sha256 ?? null, approval: "approved" as const,
          approvalExpiresAt: r.approval_expires_at ? new Date(r.approval_expires_at).toISOString() : null } };
    });
  }

  async authorised(id: string, bearer: string | undefined) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const token = bearer?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) throw new UnauthorizedException();
    const p = await this.db.query.plans.findFirst({ where: eq(plans.id, id) });
    if (!p || !safeEqualHex(p.tokenHash, sha256(token))) throw new UnauthorizedException();
    if (p.revokedAt) throw new GoneException("plan revoked");
    if (p.tokenExpiresAt < new Date()) throw new UnauthorizedException("access token expired");
    return p;
  }

  async get(id: string, bearer?: string) {
    const p = await this.authorised(id, bearer);
    return { planId: p.id, expiresAt: p.expiresAt.toISOString(), keyId: p.keyId, payload: JSON.parse(Buffer.from(p.payload, "base64").toString("utf8")) };
  }
  async signed(id: string, bearer?: string) {
    const p = await this.authorised(id, bearer);
    return { payload: p.payload, sig: p.sig, keyId: p.keyId };
  }

  /** Live check used by the engine before installing: a revoked plan must not run, even from a saved .ddplan file. */
  async revoked(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const p = await this.db.query.plans.findFirst({ where: eq(plans.id, id), columns: { revokedAt: true } });
    if (!p) throw new NotFoundException();
    return { planId: id, revoked: p.revokedAt !== null };
  }

  /** Ends all access to a plan: no fetch, no handoff, no run. */
  async revoke(id: string) {
    await this.sql`update plans set revoked_at = coalesce(revoked_at, now()), handoff_code = null, token_expires_at = least(token_expires_at, now()) where id = ${id}`;
  }
}
