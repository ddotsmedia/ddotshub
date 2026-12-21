import { Body, ConflictException, Controller, Delete, ForbiddenException, Get, GoneException, Headers, HttpCode, Module, NotFoundException, Param, Post, Put, Req, Res, UnauthorizedException, UnprocessableEntityException, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { RunReport } from "@ddotshub/contracts";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { techJobs, technicianProfiles } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { newToken, safeEqualHex, sha256 } from "../../lib/tokens.js";
import { addHours } from "../../lib/time.js";
import { ZodPipe } from "../../lib/zod-pipe.js";
import { INSTALLABLE_CTE } from "../apps/apps.module.js";
import { AccountGuard, AccountsModule, type AReq } from "../accounts/accounts.module.js";
import { PlansModule } from "../plans/plans.module.js";
import { PlansService } from "../plans/plans.service.js";
import { renderJobReport } from "./report-pdf.js";
import { checkLogo } from "../../lib/image.js";

const APPROVAL_DAYS = 7;
const Profile = z.object({ businessName: z.string().trim().min(2).max(80), contact: z.string().trim().max(160).default(""), brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#2563eb") });
const CreateJob = z.object({ customerName: z.string().trim().min(1).max(80), packageIds: z.array(z.uuid()).min(1).max(50) });
const Logo = z.object({ data: z.string().min(8).max(60_000) });
const Decision = z.object({ decision: z.enum(["approve", "decline"]), name: z.string().trim().min(1).max(80) });
type ApprovedItem = { packageId: string; name: string; version: string; scope: string; publisher: string; licenceUrl: string | null; knownPrompts: string[] };
type Job = typeof techJobs.$inferSelect;
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const ACTIVE = ["pending", "approved"] as const;

async function resolveItems(sql: Sql, ids: string[]): Promise<{ items: ApprovedItem[]; missing: string[] }> {
  const rows = await sql`with inst as (${INSTALLABLE_CTE(sql)})
    select p.id as package_id, a.name, a.publisher, a.licence_url, inst.version, inst.scope, inst.known_prompts
    from packages p join applications a on a.id = p.application_id join inst on inst.package_id = p.id where p.id = any(${ids}::uuid[]) order by a.name`;
  const items = rows.map((r) => ({ packageId: r.package_id, name: r.name, version: r.version, scope: r.scope, publisher: r.publisher, licenceUrl: r.licence_url ?? null, knownPrompts: r.known_prompts ?? [] }));
  return { items, missing: ids.filter((id) => !items.some((i) => i.packageId === id)) };
}

/** The technician profile without the logo bytes, plus whether a logo is set. */
async function profileOf(db: Db, accountId: string) {
  const [p] = await db.select({ accountId: technicianProfiles.accountId, businessName: technicianProfiles.businessName, contact: technicianProfiles.contact,
    brandColor: technicianProfiles.brandColor, logoType: technicianProfiles.logoType, createdAt: technicianProfiles.createdAt })
    .from(technicianProfiles).where(eq(technicianProfiles.accountId, accountId));
  return p ? { accountId: p.accountId, businessName: p.businessName, contact: p.contact, brandColor: p.brandColor, hasLogo: !!p.logoType, createdAt: p.createdAt } : null;
}

async function logoBytes(db: Db, accountId: string) {
  const [p] = await db.select({ t: technicianProfiles.logoType, d: technicianProfiles.logoData }).from(technicianProfiles).where(eq(technicianProfiles.accountId, accountId));
  return p?.t && p.d ? { type: p.t, bytes: Buffer.from(p.d, "base64") } : null;
}

/** Served as an inert image: fixed type, no sniffing, no script, never framed. */
async function sendLogo(db: Db, accountId: string, res: FastifyReply) {
  const l = await logoBytes(db, accountId);
  if (!l) throw new NotFoundException();
  res.header("content-type", l.type).header("x-content-type-options", "nosniff").header("content-security-policy", "default-src 'none'; sandbox")
    .header("cache-control", "private, max-age=300").send(l.bytes);
}

/** Shared by technician and customer: revoking or handing over ends every way the PC could use the job. */
async function endAccess(db: Db, plans: PlansService, job: Job, status: "handed_over" | "revoked", actor: string) {
  const now = new Date();
  await db.update(techJobs).set({ status, jobTokenHash: null, ...(status === "handed_over" ? { handedOverAt: now } : { revokedAt: now, revokedBy: actor }) }).where(eq(techJobs.id, job.id));
  if (job.planId) await plans.revoke(job.planId);
  await audit(db, actor, `job.${status}`, `job:${job.id}`);
}

@Controller("v1/tech")
@UseGuards(AccountGuard)
class TechController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql, private readonly plans: PlansService) {}

  @Get("profile") async getProfile(@Req() req: AReq) { return profileOf(this.db, req.account.id); }

  /** Logo for the approval page and PDF report: PNG or JPEG only (type sniffed from the bytes), at most 40 KB and 1024×1024. */
  @Put("profile/logo")
  async putLogo(@Body(new ZodPipe(Logo)) b: z.infer<typeof Logo>, @Req() req: AReq) {
    if (!(await this.getProfile(req))) throw new ForbiddenException("set up your technician profile first");
    const r = checkLogo(b.data);
    if ("error" in r) throw new UnprocessableEntityException(r.error);
    await this.db.update(technicianProfiles).set({ logoType: r.img.type, logoData: r.bytes.toString("base64") }).where(eq(technicianProfiles.accountId, req.account.id));
    return { ok: true, type: r.img.type, width: r.img.width, height: r.img.height };
  }

  @Delete("profile/logo")
  async deleteLogo(@Req() req: AReq) {
    await this.db.update(technicianProfiles).set({ logoType: null, logoData: null }).where(eq(technicianProfiles.accountId, req.account.id));
    return { ok: true };
  }

  @Get("profile/logo")
  async logo(@Req() req: AReq, @Res() res: FastifyReply) { return sendLogo(this.db, req.account.id, res); }

  @Put("profile")
  async putProfile(@Body(new ZodPipe(Profile)) b: z.infer<typeof Profile>, @Req() req: AReq) {
    await this.db.insert(technicianProfiles).values({ accountId: req.account.id, ...b }).onConflictDoUpdate({ target: technicianProfiles.accountId, set: b });
    return { ok: true };
  }

  @Get("jobs")
  async jobs(@Req() req: AReq) {
    await this.expireStale(req.account.id);
    return this.sql`select id, customer_name, status, cardinality(package_ids)::int as count, created_at, approved_at, approved_by_name, handed_over_at, revoked_at, revoked_by,
      results is not null as has_results from tech_jobs where account_id = ${req.account.id} order by created_at desc limit 200`;
  }

  @Post("jobs") @HttpCode(201)
  async create(@Body(new ZodPipe(CreateJob)) b: z.infer<typeof CreateJob>, @Req() req: AReq) {
    if (!(await this.getProfile(req))) throw new ForbiddenException("set up your technician profile first");
    const ids = [...new Set(b.packageIds.map((s) => s.toLowerCase()))];
    const { missing } = await resolveItems(this.sql, ids);
    if (missing.length) throw new ConflictException({ message: "some apps are not installable right now", missing });
    const token = newToken();
    const [j] = await this.db.insert(techJobs).values({ accountId: req.account.id, customerName: b.customerName, packageIds: ids,
      approvalTokenHash: sha256(token), approvalExpiresAt: addHours(new Date(), APPROVAL_DAYS * 24) }).returning({ id: techJobs.id });
    await audit(this.db, `account:${req.account.id}`, "job.create", `job:${j.id}`, { count: ids.length });
    return { id: j.id, approvalPath: `/approve/${token}`, approvalExpiresAt: addHours(new Date(), APPROVAL_DAYS * 24).toISOString() };
  }

  @Get("jobs/:id")
  async get(@Param("id") id: string, @Req() req: AReq) {
    const j = await this.owned(id, req.account.id);
    const { approvalTokenHash: _a, jobTokenHash: _b, ...rest } = j;
    return rest;
  }

  /** Signed plan for exactly what the customer approved. Refuses if the catalogue moved on since approval. */
  @Post("jobs/:id/plan") @HttpCode(201)
  async plan(@Param("id") id: string, @Req() req: AReq) {
    const j = await this.owned(id, req.account.id);
    if (j.status !== "approved") throw new ConflictException(`job is ${j.status}; it needs the customer's approval`);
    const approved = j.approvedItems as ApprovedItem[];
    const { items } = await resolveItems(this.sql, j.packageIds);
    const now = new Map(items.map((i) => [i.packageId, i]));
    const changed = approved.filter((a) => now.get(a.packageId)?.version !== a.version || now.get(a.packageId)?.scope !== a.scope);
    if (changed.length) throw new ConflictException({ message: "the catalogue changed since the customer approved; create a new job", changed: changed.map((c) => c.name) });
    // Repeating this returns the same signed plan with a fresh token and code. The idempotency key is random and never leaves the
    // server: a guessable key (such as the job id) would let anyone mint access to this plan through the public POST /v1/plans.
    if (j.planId) return this.plans.reissue(j.planId);
    const p = await this.plans.create({ clientRequestId: randomUUID(), packageIds: j.packageIds });
    await this.db.update(techJobs).set({ planId: p.planId }).where(eq(techJobs.id, j.id));
    return p;
  }

  @Post("jobs/:id/handover") @HttpCode(200)
  async handover(@Param("id") id: string, @Req() req: AReq) {
    const j = await this.owned(id, req.account.id);
    if (j.status !== "approved") throw new ConflictException(`job is ${j.status}`);
    await endAccess(this.db, this.plans, j, "handed_over", `account:${req.account.id}`);
    return { ok: true, status: "handed_over" };
  }

  @Post("jobs/:id/revoke") @HttpCode(200)
  async revoke(@Param("id") id: string, @Req() req: AReq) {
    const j = await this.owned(id, req.account.id);
    if (!(ACTIVE as readonly string[]).includes(j.status)) throw new ConflictException(`job is ${j.status}`);
    await endAccess(this.db, this.plans, j, "revoked", "technician");
    return { ok: true, status: "revoked" };
  }

  @Get("jobs/:id/report.pdf")
  async pdf(@Param("id") id: string, @Req() req: AReq, @Res() res: FastifyReply) {
    const j = await this.owned(id, req.account.id);
    const prof = (await this.getProfile(req))!;
    const approved = (j.approvedItems as ApprovedItem[] | null) ?? [];
    const names = new Map<string, string>((await this.sql`select p.source_id, a.name from packages p join applications a on a.id = p.application_id where p.id = any(${j.packageIds}::uuid[])`).map((r) => [String(r.source_id).toLowerCase(), r.name as string]));
    const results = ((j.results as RunReport | null)?.items ?? []).map((i) => ({ ...i, name: names.get(i.sourceId.toLowerCase()) }));
    const logo = await logoBytes(this.db, req.account.id);
    const pdf = await renderJobReport({ business: { name: prof.businessName, contact: prof.contact, color: prof.brandColor, logo: logo?.bytes }, job: j, items: approved, results: j.results ? results : null });
    res.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="ddotshub-report-${j.id.slice(0, 8)}.pdf"`).header("cache-control", "no-store").send(pdf);
  }

  private async owned(id: string, accountId: string) {
    if (!isUuid(id)) throw new NotFoundException();
    await this.expireStale(accountId);
    const j = await this.db.query.techJobs.findFirst({ where: and(eq(techJobs.id, id), eq(techJobs.accountId, accountId)) });
    if (!j) throw new NotFoundException();
    return j;
  }
  private async expireStale(accountId: string) {
    await this.sql`update tech_jobs set status = 'expired' where account_id = ${accountId} and status = 'pending' and approval_expires_at <= now()`;
  }
}

/** The customer's side: no account, just the private link the technician shared. */
@Controller("v1/approve")
class ApproveController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql, private readonly plans: PlansService) {}

  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new NotFoundException();
    const j = await this.db.query.techJobs.findFirst({ where: eq(techJobs.approvalTokenHash, sha256(token)) });
    if (!j) throw new NotFoundException();
    if (j.status === "pending" && j.approvalExpiresAt <= new Date()) { await this.db.update(techJobs).set({ status: "expired" }).where(eq(techJobs.id, j.id)); j.status = "expired"; }
    return j;
  }

  @Get(":token")
  async view(@Param("token") token: string) {
    const j = await this.byToken(token);
    const prof = await profileOf(this.db, j.accountId);
    const items = j.status === "pending" ? (await resolveItems(this.sql, j.packageIds)).items : ((j.approvedItems as ApprovedItem[] | null) ?? []);
    return { business: { name: prof?.businessName ?? "Technician", contact: prof?.contact ?? "", brandColor: prof?.brandColor ?? "#2563eb", hasLogo: !!prof?.hasLogo },
      customerName: j.customerName, status: j.status, approvalExpiresAt: j.approvalExpiresAt, approvedAt: j.approvedAt, approvedByName: j.approvedByName, items,
      canRevoke: (ACTIVE as readonly string[]).includes(j.status) };
  }

  @Get(":token/logo")
  async logo(@Param("token") token: string, @Res() res: FastifyReply) { return sendLogo(this.db, (await this.byToken(token)).accountId, res); }

  @Post(":token") @HttpCode(200)
  async decide(@Param("token") token: string, @Body(new ZodPipe(Decision)) b: z.infer<typeof Decision>) {
    const j = await this.byToken(token);
    if (j.status !== "pending") throw new ConflictException(`this request is already ${j.status}`);
    if (b.decision === "decline") {
      await this.db.update(techJobs).set({ status: "declined", declinedAt: new Date() }).where(and(eq(techJobs.id, j.id), eq(techJobs.status, "pending")));
      await audit(this.db, "customer", "job.decline", `job:${j.id}`);
      return { status: "declined" };
    }
    const { items, missing } = await resolveItems(this.sql, j.packageIds);
    if (missing.length) throw new ConflictException("some apps are no longer available; ask your technician for a new link");
    const [u] = await this.db.update(techJobs).set({ status: "approved", approvedAt: new Date(), approvedByName: b.name, approvedItems: items })
      .where(and(eq(techJobs.id, j.id), eq(techJobs.status, "pending"))).returning({ id: techJobs.id });
    if (!u) throw new ConflictException("this request changed; reload");
    await audit(this.db, "customer", "job.approve", `job:${j.id}`, { count: items.length });
    return { status: "approved" };
  }

  /** The customer can end the technician's access at any time before handover. */
  @Post(":token/revoke") @HttpCode(200)
  async revoke(@Param("token") token: string) {
    const j = await this.byToken(token);
    if (!(ACTIVE as readonly string[]).includes(j.status)) throw new ConflictException(`this request is already ${j.status}`);
    await endAccess(this.db, this.plans, j, "revoked", "customer");
    return { status: "revoked" };
  }
}

/** Results upload from the PC, authorised by the job token issued at handoff; dead after handover or revocation. */
@Controller("v1/jobs")
class JobResultsController {
  constructor(@InjectDb() private readonly db: Db) {}
  @Post(":id/results") @HttpCode(202)
  async results(@Param("id") id: string, @Headers("authorization") auth: string | undefined, @Body(new ZodPipe(RunReport)) b: RunReport) {
    if (!isUuid(id)) throw new NotFoundException();
    const token = auth?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const j = await this.db.query.techJobs.findFirst({ where: eq(techJobs.id, id) });
    if (!token || !j?.jobTokenHash || !safeEqualHex(j.jobTokenHash, sha256(token))) throw new UnauthorizedException();
    if (j.status !== "approved") throw new GoneException(`job is ${j.status}`);
    if (b.planId !== j.planId) throw new ConflictException("report is for another plan");
    await this.db.update(techJobs).set({ results: b, resultsAt: new Date() }).where(eq(techJobs.id, id));
    return { ok: true };
  }
}

@Module({ imports: [AccountsModule, PlansModule], controllers: [TechController, ApproveController, JobResultsController] })
export class TechModule {}
