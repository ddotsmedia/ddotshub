import { Body, CanActivate, ConflictException, Controller, ExecutionContext, ForbiddenException, Get, Headers, HttpCode, Injectable, Module, NotFoundException, Param, Patch,
  Post, Query, Req, Res, UnauthorizedException, UnprocessableEntityException, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, count, eq, isNull, or } from "drizzle-orm";
import { DeviceReport, EnrollReq, type FleetDesired, type InstalledItem } from "@ddotshub/contracts";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { accounts, devices, enrollmentTokens, orgMembers, orgPolicies, orgRollouts, orgs } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { sendMail } from "../../lib/mailer.js";
import { newToken, sha256 } from "../../lib/tokens.js";
import { addHours } from "../../lib/time.js";
import { compareVersions } from "../../lib/winget-manifests.js";
import { ZodPipe } from "../../lib/zod-pipe.js";
import { INSTALLABLE_CTE } from "../apps/apps.module.js";
import { AccountGuard, AccountsModule, type AReq } from "../accounts/accounts.module.js";
import { PlansModule } from "../plans/plans.module.js";
import { PlansService } from "../plans/plans.service.js";

type Role = "owner" | "admin" | "viewer";
type Org = typeof orgs.$inferSelect;
type Device = typeof devices.$inferSelect;
const RANK: Record<Role, number> = { viewer: 0, admin: 1, owner: 2 };
/** Launch is free: billing (plans, seat limits, prices) is off unless BILLING_ENABLED=true. When on, it is test mode only: nothing is charged and prices are placeholders. */
export const billingEnabled = () => process.env.BILLING_ENABLED === "true";
export const PLANS = { free: { seats: 5, aedPerDeviceMonth: 0 }, team: { seats: 250, aedPerDeviceMonth: 10 } } as const;
/** Server-wide switch for remote installs on fleet devices; stays off until the plan's separate security review is done. */
export const remoteInstallAllowed = () => process.env.FLEET_REMOTE_INSTALL === "true";
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const uniq = (ids: string[]) => [...new Set(ids.map((s) => s.toLowerCase()))].sort();

const CreateOrg = z.object({ name: z.string().trim().min(2).max(80) });
const AddMember = z.object({ email: z.email().max(200), role: z.enum(["owner", "admin", "viewer"]) });
const NewToken = z.object({ ring: z.enum(["pilot", "broad"]).default("broad"), maxUses: z.number().int().min(1).max(500).default(25), days: z.number().int().min(1).max(30).default(7) });
const SetRing = z.object({ ring: z.enum(["pilot", "broad"]) });
const NewPolicy = z.object({ packageIds: z.array(z.uuid()).min(1).max(50), note: z.string().max(200).default("") });
const Promote = z.object({ force: z.boolean().default(false) });
const RemoteInstall = z.object({ enabled: z.boolean() });
const BillingPlan = z.object({ plan: z.enum(["free", "team"]) });

/** Membership check for every org route. A non-member gets 404, never 403: org existence is not disclosed. */
async function membership(db: Db, orgId: string, accountId: string, need: Role) {
  if (!isUuid(orgId)) throw new NotFoundException();
  const [m] = await db.select({ role: orgMembers.role, org: orgs }).from(orgMembers).innerJoin(orgs, eq(orgs.id, orgMembers.orgId))
    .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.accountId, accountId)));
  if (!m) throw new NotFoundException();
  if (RANK[m.role] < RANK[need]) throw new ForbiddenException(`needs ${need} role`);
  return { role: m.role as Role, org: m.org };
}

/** Which approved policy revision a device should follow, given the active rollout. */
export function desiredRev(ring: "pilot" | "broad", latestApproved: number | null, rollout: { policyRev: number; previousRev: number | null; stage: string } | null) {
  if (latestApproved === null) return null;
  if (!rollout || rollout.policyRev !== latestApproved || rollout.stage === "broad" || rollout.stage === "complete") return latestApproved;
  return ring === "pilot" ? rollout.policyRev : rollout.previousRev; // pilot first; broad stays on the previous revision until promoted
}

/** Missing / outdated / ok for one device against its desired items. */
export function compliance(items: { packageId: string; sourceId: string; version: string | null }[], inventory: InstalledItem[]) {
  const inv = new Map(inventory.map((i) => [i.sourceId.toLowerCase(), i.version]));
  let missing = 0, outdated = 0, ok = 0;
  for (const i of items) {
    const have = inv.get(i.sourceId.toLowerCase());
    if (!have) missing++;
    else if (i.version && compareVersions(have, i.version) < 0) outdated++;
    else ok++;
  }
  return { missing, outdated, ok, compliant: missing === 0 && outdated === 0 };
}

@Injectable()
export class FleetService {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql) {}

  async latestApproved(orgId: string) {
    const [p] = await this.sql`select rev, package_ids from org_policies where org_id = ${orgId} and approved_at is not null order by rev desc limit 1`;
    return p ? { rev: p.rev as number, packageIds: p.package_ids as string[] } : null;
  }
  async rollout(orgId: string) {
    const [r] = await this.sql`select id, policy_rev, previous_rev, stage, created_at, updated_at from org_rollouts where org_id = ${orgId} order by created_at desc limit 1`;
    return r ? { id: r.id as string, policyRev: r.policy_rev as number, previousRev: (r.previous_rev as number | null) ?? null, stage: r.stage as string, createdAt: r.created_at, updatedAt: r.updated_at } : null;
  }
  async items(orgId: string, rev: number | null) {
    if (rev === null) return [];
    const [p] = await this.sql`select package_ids from org_policies where org_id = ${orgId} and rev = ${rev}`;
    if (!p) return [];
    const rows = await this.sql`with inst as (${INSTALLABLE_CTE(this.sql)})
      select p.id as package_id, p.source_id, a.name, inst.version from packages p join applications a on a.id = p.application_id left join inst on inst.package_id = p.id
      where p.id = any(${p.package_ids}::uuid[]) order by a.name`;
    return rows.map((r) => ({ packageId: r.package_id as string, sourceId: r.source_id as string, name: r.name as string, version: (r.version as string | null) ?? null }));
  }
  async desired(d: Device, org: Org): Promise<FleetDesired> {
    const latest = await this.latestApproved(org.id);
    const ro = await this.rollout(org.id);
    const rev = desiredRev(d.ring, latest?.rev ?? null, ro);
    const paused = ro?.stage === "paused";
    // A paused rollout stops every remote install for the org until it is resumed.
    return { orgName: org.name, ring: d.ring, policyRev: rev, items: await this.items(org.id, rev), remoteInstall: remoteInstallAllowed() && org.remoteInstall && !paused };
  }
}

/**
 * Email the org's owners/admins (or one member) about security-relevant changes, so a change made by one person is seen by the
 * others: new members, policies waiting for or receiving approval, rollout promotion and the remote-install switch.
 * Mail problems never fail the request.
 */
async function notify(sql: Sql, orgId: string, to: { roles?: Role[]; accountId?: string; except?: string }, subject: string, text: string) {
  const roles = to.roles ?? ["owner", "admin", "viewer"];
  const rows = await sql`select a.id, a.email, o.name from org_members m join accounts a on a.id = m.account_id join orgs o on o.id = m.org_id
    where m.org_id = ${orgId} and m.role = any(${roles}::org_role[]) and a.email_verified_at is not null
    ${to.accountId ? sql`and a.id = ${to.accountId}` : sql``} ${to.except ? sql`and a.id <> ${to.except}` : sql``}`;
  const base = process.env.PUBLIC_BASE_URL ?? "https://ddotshub.com";
  for (const r of rows)
    await sendMail({ to: r.email, subject: `[${r.name}] ${subject}`, text: `${text}\n\nOrganisation: ${r.name}\nOpen: ${base}/org\n\nYou get this email because you are a member of this ddotshub organisation.` }).catch(() => undefined);
}

@Controller("v1/orgs")
@UseGuards(AccountGuard)
class OrgsController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql, private readonly fleet: FleetService) {}

  @Get() list(@Req() req: AReq) {
    return this.sql`select o.id, o.name, o.plan, m.role from org_members m join orgs o on o.id = m.org_id where m.account_id = ${req.account.id} order by o.name`;
  }

  @Post() @HttpCode(201)
  async create(@Body(new ZodPipe(CreateOrg)) b: z.infer<typeof CreateOrg>, @Req() req: AReq) {
    const org = await this.db.transaction(async (tx) => {
      const [o] = await tx.insert(orgs).values({ name: b.name }).returning();
      await tx.insert(orgMembers).values({ orgId: o.id, accountId: req.account.id, role: "owner" });
      return o;
    });
    await audit(this.db, `account:${req.account.id}`, "org.create", `org:${org.id}`, {}, org.id);
    return { id: org.id, name: org.name };
  }

  @Get(":id")
  async get(@Param("id") id: string, @Req() req: AReq) {
    const { role, org } = await membership(this.db, id, req.account.id, "viewer");
    return { id: org.id, name: org.name, plan: org.plan, billingMode: org.billingMode, remoteInstall: org.remoteInstall, remoteInstallAvailable: remoteInstallAllowed(), billingEnabled: billingEnabled(), role };
  }

  /** Deletes the org with its devices, tokens, policies and rollouts (devices' tokens die with them). The audit trail stays. */
  @Post(":id/delete") @HttpCode(200)
  async remove(@Param("id") id: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "owner");
    await audit(this.db, `account:${req.account.id}`, "org.delete", `org:${id}`, {}, id);
    await this.db.delete(orgs).where(eq(orgs.id, id));
    return { ok: true };
  }

  // ---- members
  @Get(":id/members")
  async members(@Param("id") id: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "viewer");
    return this.sql`select a.id as account_id, a.email, m.role, m.added_at from org_members m join accounts a on a.id = m.account_id where m.org_id = ${id} order by m.role, a.email`;
  }

  /** Adds an existing ddotshub account (no invitation mail until a mail provider exists). Only owners grant owner. */
  @Post(":id/members") @HttpCode(201)
  async addMember(@Param("id") id: string, @Body(new ZodPipe(AddMember)) b: z.infer<typeof AddMember>, @Req() req: AReq) {
    const { role } = await membership(this.db, id, req.account.id, "admin");
    if (b.role === "owner" && role !== "owner") throw new ForbiddenException("only owners can add owners");
    const a = await this.db.query.accounts.findFirst({ where: eq(accounts.email, b.email.toLowerCase()) });
    if (!a) throw new UnprocessableEntityException("no ddotshub account with that email; ask them to create one first");
    // Without this, anyone could pre-register a colleague's address and be added in their place.
    if (!a.emailVerifiedAt) throw new ConflictException("that person has not confirmed their email yet; ask them to use the link in their sign-up email");
    // An admin must not be able to demote (or re-role) an owner; only owners change owners, and the last owner stays an owner.
    const [cur] = await this.db.select({ role: orgMembers.role }).from(orgMembers).where(and(eq(orgMembers.orgId, id), eq(orgMembers.accountId, a.id)));
    if (cur?.role === "owner" && b.role !== "owner") {
      if (role !== "owner") throw new ForbiddenException("only owners can change an owner's role");
      const [{ n }] = await this.sql`select count(*)::int as n from org_members where org_id = ${id} and role = 'owner'`;
      if (n <= 1) throw new ConflictException("an organisation needs at least one owner");
    }
    await this.db.insert(orgMembers).values({ orgId: id, accountId: a.id, role: b.role }).onConflictDoUpdate({ target: [orgMembers.orgId, orgMembers.accountId], set: { role: b.role } });
    await audit(this.db, `account:${req.account.id}`, "org.member_set", `account:${a.id}`, { role: b.role }, id);
    await notify(this.sql, id, { accountId: a.id }, `You now have the ${b.role} role`, `${req.account.email} gave you the ${b.role} role in a ddotshub organisation.`);
    if (b.role !== "viewer") await notify(this.sql, id, { roles: ["owner"], except: req.account.id }, `New ${b.role}: ${a.email}`, `${req.account.email} gave ${a.email} the ${b.role} role.`);
    return { ok: true };
  }

  @Post(":id/members/:accountId/remove") @HttpCode(200)
  async removeMember(@Param("id") id: string, @Param("accountId") accountId: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "owner");
    if (!isUuid(accountId)) throw new NotFoundException();
    const owners = await this.sql`select account_id from org_members where org_id = ${id} and role = 'owner'`;
    if (owners.length === 1 && owners[0].account_id === accountId) throw new ConflictException("an organisation needs at least one owner");
    await this.db.delete(orgMembers).where(and(eq(orgMembers.orgId, id), eq(orgMembers.accountId, accountId)));
    await audit(this.db, `account:${req.account.id}`, "org.member_remove", `account:${accountId}`, {}, id);
    return { ok: true };
  }

  // ---- enrollment
  @Get(":id/enrollment")
  async tokens(@Param("id") id: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    return this.sql`select id, ring, max_uses, uses, expires_at, revoked, created_at from enrollment_tokens where org_id = ${id} order by created_at desc limit 100`;
  }

  /** Enrollment token shown once. Seat limit is checked again at each enrollment. */
  @Post(":id/enrollment") @HttpCode(201)
  async newToken(@Param("id") id: string, @Body(new ZodPipe(NewToken)) b: z.infer<typeof NewToken>, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    const token = newToken();
    const [t] = await this.db.insert(enrollmentTokens).values({ orgId: id, tokenHash: sha256(token), ring: b.ring, maxUses: b.maxUses, expiresAt: addHours(new Date(), b.days * 24) }).returning({ id: enrollmentTokens.id, expiresAt: enrollmentTokens.expiresAt });
    await audit(this.db, `account:${req.account.id}`, "enrollment.create", `enrollment:${t.id}`, { ring: b.ring, maxUses: b.maxUses }, id);
    return { id: t.id, token, expiresAt: t.expiresAt };
  }

  @Post(":id/enrollment/:tid/revoke") @HttpCode(200)
  async revokeToken(@Param("id") id: string, @Param("tid") tid: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    if (!isUuid(tid)) throw new NotFoundException();
    const [t] = await this.db.update(enrollmentTokens).set({ revoked: true }).where(and(eq(enrollmentTokens.id, tid), eq(enrollmentTokens.orgId, id))).returning({ id: enrollmentTokens.id });
    if (!t) throw new NotFoundException();
    await audit(this.db, `account:${req.account.id}`, "enrollment.revoke", `enrollment:${tid}`, {}, id);
    return { ok: true };
  }

  // ---- devices
  @Get(":id/devices")
  async devices(@Param("id") id: string, @Req() req: AReq) {
    const { org } = await membership(this.db, id, req.account.id, "viewer");
    const rows = await this.db.select().from(devices).where(and(eq(devices.orgId, id), isNull(devices.retiredAt)));
    const cache = new Map<number | null, Awaited<ReturnType<FleetService["items"]>>>();
    const out = [];
    for (const d of rows) {
      const want = await this.fleet.desired(d, org);
      if (!cache.has(want.policyRev)) cache.set(want.policyRev, want.items);
      const failed = ((d.lastResults as { items?: { state: string }[] } | null)?.items ?? []).filter((i) => i.state === "failed" || i.state === "unconfirmed").length;
      out.push({ id: d.id, label: d.label, ring: d.ring, enrolledAt: d.enrolledAt, lastSeenAt: d.lastSeenAt, policyRev: want.policyRev, failed,
        ...compliance(want.items, d.inventory as InstalledItem[]) });
    }
    return out;
  }

  @Patch(":id/devices/:did")
  async setRing(@Param("id") id: string, @Param("did") did: string, @Body(new ZodPipe(SetRing)) b: z.infer<typeof SetRing>, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    const d = await this.device(id, did);
    await this.db.update(devices).set({ ring: b.ring }).where(eq(devices.id, d.id));
    await audit(this.db, `account:${req.account.id}`, "device.ring", `device:${did}`, { ring: b.ring }, id);
    return { ok: true };
  }

  /** Retiring a device kills its token immediately and frees its seat. */
  @Post(":id/devices/:did/retire") @HttpCode(200)
  async retire(@Param("id") id: string, @Param("did") did: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    const d = await this.device(id, did);
    await this.db.update(devices).set({ retiredAt: new Date(), tokenHash: `retired:${randomUUID()}`, prevTokenHash: null }).where(eq(devices.id, d.id));
    await audit(this.db, `account:${req.account.id}`, "device.retire", `device:${did}`, {}, id);
    return { ok: true };
  }

  // ---- policy approval
  @Get(":id/policies")
  async policies(@Param("id") id: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "viewer");
    return this.sql`select rev, package_ids, note, created_by, approved_by, approved_at, self_approved, created_at from org_policies where org_id = ${id} order by rev desc limit 50`;
  }

  @Post(":id/policies") @HttpCode(201)
  async draft(@Param("id") id: string, @Body(new ZodPipe(NewPolicy)) b: z.infer<typeof NewPolicy>, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    const ids = uniq(b.packageIds);
    const known = await this.sql`select id from packages where id = any(${ids}::uuid[])`;
    if (known.length !== ids.length) throw new UnprocessableEntityException("unknown package id");
    const [{ next }] = await this.sql`select coalesce(max(rev), 0) + 1 as next from org_policies where org_id = ${id}`;
    const [p] = await this.db.insert(orgPolicies).values({ orgId: id, rev: next, packageIds: ids, note: b.note, createdBy: req.account.id }).onConflictDoNothing().returning({ rev: orgPolicies.rev });
    if (!p) throw new ConflictException("another draft was saved at the same time; reload");
    await audit(this.db, `account:${req.account.id}`, "policy.draft", `policy:${p.rev}`, { count: ids.length }, id);
    await notify(this.sql, id, { roles: ["owner", "admin"], except: req.account.id }, `Policy revision ${p.rev} needs approval`,
      `${req.account.email} drafted policy revision ${p.rev} (${ids.length} app(s)). It needs another owner or admin to approve it.`);
    return { rev: p.rev, approved: false };
  }

  /**
   * Approval needs a second owner/admin when the org has one; a sole admin may self-approve and it is recorded as such.
   * Approving starts a staged rollout: pilot devices first, broad devices stay on the previous revision until promoted.
   */
  @Post(":id/policies/:rev/approve") @HttpCode(200)
  async approve(@Param("id") id: string, @Param("rev") revS: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    const rev = Number(revS);
    if (!Number.isInteger(rev) || rev < 1) throw new NotFoundException();
    const p = await this.db.query.orgPolicies.findFirst({ where: and(eq(orgPolicies.orgId, id), eq(orgPolicies.rev, rev)) });
    if (!p) throw new NotFoundException();
    if (p.approvedAt) throw new ConflictException("already approved");
    const latest = await this.fleet.latestApproved(id);
    if (latest && latest.rev > rev) throw new ConflictException("a newer revision is already approved");
    const [{ n }] = await this.sql`select count(*)::int as n from org_members where org_id = ${id} and role in ('owner', 'admin')`;
    const self = p.createdBy === req.account.id;
    if (self && n > 1) throw new ForbiddenException("another owner or admin must approve this policy");
    const [won] = await this.db.update(orgPolicies).set({ approvedBy: req.account.id, approvedAt: new Date(), selfApproved: self })
      .where(and(eq(orgPolicies.id, p.id), isNull(orgPolicies.approvedAt))).returning({ id: orgPolicies.id });
    if (!won) throw new ConflictException("already approved");
    await this.db.insert(orgRollouts).values({ orgId: id, policyRev: rev, previousRev: latest?.rev ?? null, stage: "pilot" });
    await audit(this.db, `account:${req.account.id}`, "policy.approve", `policy:${rev}`, { selfApproved: self }, id);
    await notify(this.sql, id, { roles: ["owner", "admin"], except: req.account.id }, `Policy revision ${rev} approved${self ? " (self-approved)" : ""}`,
      `${req.account.email} approved policy revision ${rev}${self ? ", which they drafted themselves" : ""}. Pilot devices get it first.`);
    return { rev, approved: true, selfApproved: self, rollout: "pilot" };
  }

  // ---- staged rollout
  @Get(":id/rollout")
  async rollout(@Param("id") id: string, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "viewer");
    const r = await this.fleet.rollout(id);
    return r ? { ...r, pilot: await this.pilotHealth(id, r.policyRev) } : null;
  }

  /** Broad devices get the new revision only after the pilot ring has no failed or unconfirmed results (or with force, audited). */
  @Post(":id/rollout/promote") @HttpCode(200)
  async promote(@Param("id") id: string, @Body(new ZodPipe(Promote)) b: z.infer<typeof Promote>, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "admin");
    const r = await this.fleet.rollout(id);
    if (!r || r.stage === "broad") throw new ConflictException("nothing to promote");
    const health = await this.pilotHealth(id, r.policyRev);
    if (!b.force && (health.failed > 0 || health.reported === 0)) throw new ConflictException({ message: "pilot ring is not healthy yet", pilot: health });
    await this.setStage(r.id, "broad");
    await audit(this.db, `account:${req.account.id}`, "rollout.promote", `policy:${r.policyRev}`, { forced: b.force, pilot: health }, id);
    await notify(this.sql, id, { roles: ["owner", "admin"], except: req.account.id }, `Policy revision ${r.policyRev} promoted to all devices${b.force ? " (forced)" : ""}`,
      `${req.account.email} promoted policy revision ${r.policyRev} to every device${b.force ? ", overriding the pilot health check" : ""}.`);
    return { stage: "broad" };
  }

  @Post(":id/rollout/pause") @HttpCode(200)
  async pause(@Param("id") id: string, @Req() req: AReq) { return this.stage(id, req, "pilot", "paused"); }
  @Post(":id/rollout/resume") @HttpCode(200)
  async resume(@Param("id") id: string, @Req() req: AReq) { return this.stage(id, req, "paused", "pilot"); }

  // ---- settings, billing, audit
  @Post(":id/remote-install") @HttpCode(200)
  async remoteInstall(@Param("id") id: string, @Body(new ZodPipe(RemoteInstall)) b: z.infer<typeof RemoteInstall>, @Req() req: AReq) {
    await membership(this.db, id, req.account.id, "owner");
    if (b.enabled && !remoteInstallAllowed()) throw new ConflictException("remote installs are disabled on this server until the fleet security review is complete");
    await this.db.update(orgs).set({ remoteInstall: b.enabled }).where(eq(orgs.id, id));
    await audit(this.db, `account:${req.account.id}`, "org.remote_install", `org:${id}`, { enabled: b.enabled }, id);
    await notify(this.sql, id, { roles: ["owner", "admin"], except: req.account.id }, `Remote installs turned ${b.enabled ? "on" : "off"}`,
      `${req.account.email} turned remote installs ${b.enabled ? "on: enrolled PCs that opted in will install the approved policy" : "off: PCs only report"}.`);
    return { remoteInstall: b.enabled };
  }

  @Get(":id/billing")
  async billing(@Param("id") id: string, @Req() req: AReq) {
    if (!billingEnabled()) throw new NotFoundException();
    const { org } = await membership(this.db, id, req.account.id, "admin");
    const [{ n }] = await this.sql`select count(*)::int as n from devices where org_id = ${id} and retired_at is null`;
    const p = PLANS[org.plan];
    return { mode: org.billingMode, plan: org.plan, seats: p.seats, devices: n, estimateAedPerMonth: n * p.aedPerDeviceMonth, note: "Test mode: nothing is charged. Prices are placeholders." };
  }

  @Post(":id/billing/plan") @HttpCode(200)
  async setPlan(@Param("id") id: string, @Body(new ZodPipe(BillingPlan)) b: z.infer<typeof BillingPlan>, @Req() req: AReq) {
    if (!billingEnabled()) throw new NotFoundException();
    const { org } = await membership(this.db, id, req.account.id, "owner");
    if (org.billingMode !== "test") throw new ConflictException("live billing is not available yet");
    const [{ n }] = await this.sql`select count(*)::int as n from devices where org_id = ${id} and retired_at is null`;
    if (n > PLANS[b.plan].seats) throw new ConflictException(`retire devices first: ${n} enrolled, plan allows ${PLANS[b.plan].seats}`);
    await this.db.update(orgs).set({ plan: b.plan }).where(eq(orgs.id, id));
    await audit(this.db, `account:${req.account.id}`, "billing.plan", `org:${id}`, { plan: b.plan, mode: "test" }, id);
    return { plan: b.plan, mode: "test" };
  }

  /** CSV export of this org's audit trail only. */
  @Get(":id/audit.csv")
  async auditCsv(@Param("id") id: string, @Query("days") days = "90", @Req() req: AReq, @Res() res: FastifyReply) {
    await membership(this.db, id, req.account.id, "admin");
    const d = Math.min(365, Math.max(1, Number(days) || 90));
    const rows = await this.sql`select at, actor, action, target, data from audit_log where org_id = ${id} and at > now() - make_interval(days => ${d}) order by at`;
    const cell = (v: unknown) => { let s = typeof v === "string" ? v : JSON.stringify(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
    const csv = ["at,actor,action,target,data", ...rows.map((r) => [new Date(r.at).toISOString(), r.actor, r.action, r.target, r.data].map(cell).join(","))].join("\r\n") + "\r\n";
    res.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="ddotshub-audit-${id.slice(0, 8)}.csv"`).header("cache-control", "no-store").send(csv);
  }

  private async stage(id: string, req: AReq, from: string, to: "pilot" | "paused") {
    await membership(this.db, id, req.account.id, "admin");
    const r = await this.fleet.rollout(id);
    if (!r || r.stage !== from) throw new ConflictException(`rollout is not ${from}`);
    await this.setStage(r.id, to);
    await audit(this.db, `account:${req.account.id}`, `rollout.${to === "paused" ? "pause" : "resume"}`, `policy:${r.policyRev}`, {}, id);
    return { stage: to };
  }
  private setStage(rid: string, stage: "pilot" | "broad" | "paused") { return this.db.update(orgRollouts).set({ stage, updatedAt: new Date() }).where(eq(orgRollouts.id, rid)); }
  private async pilotHealth(id: string, rev: number) {
    const items = await this.fleet.items(id, rev);
    const pilots = await this.db.select().from(devices).where(and(eq(devices.orgId, id), eq(devices.ring, "pilot"), isNull(devices.retiredAt)));
    let compliant = 0, failed = 0, reported = 0;
    for (const d of pilots) {
      if (d.lastSeenAt) reported++;
      if (compliance(items, d.inventory as InstalledItem[]).compliant) compliant++;
      if (((d.lastResults as { items?: { state: string }[] } | null)?.items ?? []).some((i) => i.state === "failed" || i.state === "unconfirmed")) failed++;
    }
    return { devices: pilots.length, reported, compliant, failed };
  }
  private async device(orgId: string, did: string) {
    if (!isUuid(did)) throw new NotFoundException();
    const d = await this.db.query.devices.findFirst({ where: and(eq(devices.id, did), eq(devices.orgId, orgId), isNull(devices.retiredAt)) });
    if (!d) throw new NotFoundException();
    return d;
  }
}

@Injectable()
class DeviceGuard implements CanActivate {
  constructor(@InjectDb() private readonly db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<FastifyRequest & { device?: Device; org?: Org }>();
    const token = String(req.headers.authorization ?? "").match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) throw new UnauthorizedException();
    const h = sha256(token);
    const [row] = await this.db.select({ d: devices, o: orgs }).from(devices).innerJoin(orgs, eq(orgs.id, devices.orgId))
      .where(and(or(eq(devices.tokenHash, h), eq(devices.prevTokenHash, h)), isNull(devices.retiredAt)));
    if (!row) throw new UnauthorizedException();
    // First use of the new token retires the previous one: a copied old token stops working once the real device has moved on.
    if (row.d.tokenHash === h && row.d.prevTokenHash) await this.db.update(devices).set({ prevTokenHash: null }).where(eq(devices.id, row.d.id));
    req.device = row.d; req.org = row.o; (req as { viaPrevToken?: boolean }).viaPrevToken = row.d.tokenHash !== h;
    return true;
  }
}
type DReq = FastifyRequest & { device: Device; org: Org };

/** Device side. Devices only ever read their desired state and report; plans for them exist only when remote installs are enabled. */
@Controller("v1/fleet")
class DeviceController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql, private readonly fleet: FleetService, private readonly plans: PlansService) {}

  @Post("enroll") @HttpCode(201)
  async enroll(@Body(new ZodPipe(EnrollReq)) b: EnrollReq) {
    return this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(enrollmentTokens).where(eq(enrollmentTokens.tokenHash, sha256(b.token))).for("update");
      if (!t || t.revoked || t.expiresAt <= new Date() || t.uses >= t.maxUses) throw new UnauthorizedException("enrollment token is invalid, used up, expired or revoked");
      const [o] = await tx.select().from(orgs).where(eq(orgs.id, t.orgId)).for("update");
      if (billingEnabled()) {
        const [{ n }] = await tx.select({ n: count() }).from(devices).where(and(eq(devices.orgId, o.id), isNull(devices.retiredAt)));
        if (n >= PLANS[o.plan].seats) throw new ConflictException("this organisation has no free device seats");
      }
      const deviceToken = newToken();
      const [d] = await tx.insert(devices).values({ orgId: o.id, label: b.label, tokenHash: sha256(deviceToken), ring: t.ring }).returning({ id: devices.id });
      await tx.update(enrollmentTokens).set({ uses: t.uses + 1 }).where(eq(enrollmentTokens.id, t.id));
      await audit(tx, "device", "device.enroll", `device:${d.id}`, { label: b.label, ring: t.ring }, o.id);
      return { deviceId: d.id, deviceToken, orgName: o.name, ring: t.ring };
    });
  }

  /**
   * Rotates the device token (the engine does this on every sync). The old token stays valid only until the new one is used, so a
   * lost response never locks the device out, and a copied token goes stale as soon as the real device syncs again.
   */
  @Post("device/rotate") @HttpCode(200) @UseGuards(DeviceGuard)
  async rotate(@Req() req: DReq) {
    const deviceToken = newToken();
    const viaPrev = (req as { viaPrevToken?: boolean }).viaPrevToken;
    // Called with the previous token (the last rotation's answer was lost): replace the unused new token and keep the previous one.
    await this.db.update(devices).set(viaPrev ? { tokenHash: sha256(deviceToken) } : { tokenHash: sha256(deviceToken), prevTokenHash: req.device.tokenHash })
      .where(eq(devices.id, req.device.id));
    return { deviceToken };
  }

  @Get("device/desired") @UseGuards(DeviceGuard)
  desired(@Req() req: DReq) { return this.fleet.desired(req.device, req.org); }

  @Post("device/report") @HttpCode(202) @UseGuards(DeviceGuard)
  async report(@Body(new ZodPipe(DeviceReport)) b: DeviceReport, @Req() req: DReq) {
    await this.db.update(devices).set({ inventory: b.inventory, lastSeenAt: new Date(), ...(b.results ? { lastResults: b.results } : {}) }).where(eq(devices.id, req.device.id));
    return { ok: true };
  }

  /** Signed plan for what this device is missing or has outdated. Refused unless the server flag and the org setting are both on. */
  @Post("device/plan") @HttpCode(201) @UseGuards(DeviceGuard)
  async plan(@Req() req: DReq, @Headers("x-ddh-inventory-at") _at?: string) {
    const want = await this.fleet.desired(req.device, req.org);
    if (!want.remoteInstall) throw new ForbiddenException("remote installs are disabled or paused for this organisation");
    const inv = new Map((req.device.inventory as InstalledItem[]).map((i) => [i.sourceId.toLowerCase(), i.version]));
    const ids = want.items.filter((i) => i.version && (!inv.get(i.sourceId.toLowerCase()) || compareVersions(inv.get(i.sourceId.toLowerCase())!, i.version) < 0)).map((i) => i.packageId).slice(0, 50);
    if (!ids.length) throw new ConflictException("nothing to install");
    const created = await this.plans.create({ clientRequestId: randomUUID(), packageIds: ids }, { handoff: false });
    await audit(this.db, "device", "device.plan", `device:${req.device.id}`, { count: ids.length, policyRev: want.policyRev }, req.org.id);
    return this.plans.signed(created.planId, `Bearer ${created.accessToken}`);
  }
}

@Module({ imports: [AccountsModule, PlansModule], controllers: [OrgsController, DeviceController], providers: [FleetService, DeviceGuard] })
export class FleetModule {}
