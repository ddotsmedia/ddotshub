import { Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, Get, GoneException, HttpCode, HttpException, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req, Res, UnauthorizedException, UnprocessableEntityException, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import argon2 from "argon2";
import { randomUUID } from "node:crypto";
import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import { ChangePasswordReq, CollectionRevisionReq, CompareDeviceReq, CreateCollectionReq, DeleteAccountReq, ForgotPasswordReq, ImportCollectionReq, LoginReq, RegisterReq, RenameCollectionReq, ResetPasswordReq, VerifyEmailReq,
  type CollectionItemStatus, type InstalledItem } from "@ddotshub/contracts";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { accountSessions, accountTokens, accounts, collectionRevisions, collections } from "../../db/schema.js";
import { devOutboxReadable, readOutbox, sendMail } from "../../lib/mailer.js";
import { audit } from "../../lib/audit.js";
import { newToken, sha256 } from "../../lib/tokens.js";
import { addHours } from "../../lib/time.js";
import { compareVersions } from "../../lib/winget-manifests.js";
import { ZodPipe } from "../../lib/zod-pipe.js";
import { INSTALLABLE_CTE } from "../apps/apps.module.js";
import { PlansModule } from "../plans/plans.module.js";
import { PlansService } from "../plans/plans.service.js";

const COOKIE = "ddh_acct";
const SESSION_DAYS = 30;
const MAX_COLLECTIONS = 50;
const TOKEN_HOURS = { verify: 48, reset: 1 } as const;
const MAX_MAILS_PER_HOUR = 3;
type Acct = { id: string; email: string; emailVerified: boolean };
export type AReq = FastifyRequest & { account: Acct };
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const uniq = (ids: string[]) => [...new Set(ids.map((s) => s.toLowerCase()))].sort();

@Injectable()
export class AccountGuard implements CanActivate {
  constructor(@InjectDb() private readonly db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<FastifyRequest & { account?: Acct }>();
    const sid = req.cookies?.[COOKIE];
    if (!sid) throw new UnauthorizedException();
    const [row] = await this.db.select({ id: accounts.id, email: accounts.email, verifiedAt: accounts.emailVerifiedAt }).from(accountSessions)
      .innerJoin(accounts, eq(accounts.id, accountSessions.accountId)).where(and(eq(accountSessions.idHash, sha256(sid)), gt(accountSessions.expiresAt, new Date())));
    if (!row) throw new UnauthorizedException();
    req.account = { id: row.id, email: row.email, emailVerified: !!row.verifiedAt };
    return true;
  }
}

@Controller("v1/account")
class AccountController {
  constructor(@InjectDb() private readonly db: Db) {}

  private async startSession(res: FastifyReply, accountId: string) {
    const sid = newToken();
    await this.db.insert(accountSessions).values({ idHash: sha256(sid), accountId, expiresAt: addHours(new Date(), SESSION_DAYS * 24) });
    res.setCookie(COOKIE, sid, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_DAYS * 86400 });
  }

  /** Issues a one-time link and mails it. At most 3 of each kind per account per hour; returns false when throttled. */
  private async mailLink(a: { id: string; email: string }, kind: "verify" | "reset") {
    const [{ n }] = await this.db.select({ n: count() }).from(accountTokens)
      .where(and(eq(accountTokens.accountId, a.id), eq(accountTokens.kind, kind), gt(accountTokens.createdAt, addHours(new Date(), -1))));
    if (n >= MAX_MAILS_PER_HOUR) return false;
    const token = newToken();
    await this.db.insert(accountTokens).values({ tokenHash: sha256(token), accountId: a.id, kind, expiresAt: addHours(new Date(), TOKEN_HOURS[kind]) });
    const base = process.env.PUBLIC_BASE_URL ?? "https://ddotshub.com";
    const link = `${base}/account/${kind === "verify" ? "verify" : "reset"}?t=${token}`;
    const text = kind === "verify"
      ? `Confirm your ddotshub email address by opening this link within 48 hours:\n\n${link}\n\nIf you did not create a ddotshub account, ignore this email.`
      : `Reset your ddotshub password by opening this link within 1 hour:\n\n${link}\n\nIf you did not ask for this, ignore this email. Your password stays the same.`;
    await sendMail({ to: a.email, subject: kind === "verify" ? "Confirm your ddotshub email" : "Reset your ddotshub password", text });
    await audit(this.db, `account:${a.id}`, kind === "verify" ? "account.verify_sent" : "account.reset_sent", `account:${a.id}`);
    return true;
  }

  /** Marks a one-time token used, atomically. Returns its account, or null if it is unknown, used, expired or of another kind. */
  private async useToken(token: string, kind: "verify" | "reset") {
    const [t] = await this.db.update(accountTokens).set({ usedAt: new Date() })
      .where(and(eq(accountTokens.tokenHash, sha256(token)), eq(accountTokens.kind, kind), isNull(accountTokens.usedAt), gt(accountTokens.expiresAt, new Date())))
      .returning({ accountId: accountTokens.accountId });
    return t?.accountId ?? null;
  }

  @Post("register") @HttpCode(201)
  async register(@Body(new ZodPipe(RegisterReq)) b: RegisterReq, @Res({ passthrough: true }) res: FastifyReply) {
    const pwHash = await argon2.hash(b.password, { type: argon2.argon2id });
    const [row] = await this.db.insert(accounts).values({ email: b.email.toLowerCase(), pwHash }).onConflictDoNothing().returning({ id: accounts.id, email: accounts.email });
    if (!row) throw new ConflictException("cannot register with this email; sign in instead");
    await this.startSession(res, row.id);
    await this.mailLink(row, "verify").catch(() => false); // a mail outage must not block sign-up; the user can resend
    return { ...row, emailVerified: false };
  }

  @Post("login") @HttpCode(200)
  async login(@Body(new ZodPipe(LoginReq)) b: LoginReq, @Res({ passthrough: true }) res: FastifyReply) {
    const a = await this.db.query.accounts.findFirst({ where: eq(accounts.email, b.email.toLowerCase()) });
    const ok = a ? await argon2.verify(a.pwHash, b.password) : (await argon2.hash("timing-equaliser"), false);
    if (!a || !ok) throw new UnauthorizedException("email or password is incorrect");
    await this.startSession(res, a.id);
    return { id: a.id, email: a.email, emailVerified: !!a.emailVerifiedAt };
  }

  @Post("logout") @HttpCode(200) @UseGuards(AccountGuard)
  async logout(@Req() req: AReq, @Res({ passthrough: true }) res: FastifyReply) {
    await this.db.delete(accountSessions).where(eq(accountSessions.idHash, sha256(req.cookies[COOKIE]!)));
    res.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  }

  @Get("me") @UseGuards(AccountGuard) me(@Req() req: AReq) { return req.account; }

  @Post("verify/send") @HttpCode(200) @UseGuards(AccountGuard)
  async resendVerify(@Req() req: AReq) {
    if (req.account.emailVerified) return { sent: false, verified: true };
    if (!(await this.mailLink(req.account, "verify"))) throw new HttpException("too many emails sent; try again in an hour", 429);
    return { sent: true };
  }

  @Post("verify") @HttpCode(200)
  async verify(@Body(new ZodPipe(VerifyEmailReq)) b: VerifyEmailReq) {
    const id = await this.useToken(b.token, "verify");
    if (!id) throw new GoneException("this link is invalid, already used or expired; sign in and send a new one");
    await this.db.update(accounts).set({ emailVerifiedAt: new Date() }).where(and(eq(accounts.id, id), isNull(accounts.emailVerifiedAt)));
    await audit(this.db, `account:${id}`, "account.verified", `account:${id}`);
    return { verified: true };
  }

  /** Always answers the same way, so it does not reveal which emails have accounts. */
  @Post("password/forgot") @HttpCode(200)
  async forgot(@Body(new ZodPipe(ForgotPasswordReq)) b: ForgotPasswordReq) {
    const a = await this.db.query.accounts.findFirst({ where: eq(accounts.email, b.email.toLowerCase()) });
    if (a) await this.mailLink(a, "reset").catch(() => false);
    return { ok: true, message: "If an account uses this email, a reset link is on its way. It works for 1 hour." };
  }

  /** Sets a new password, signs out every session and voids other reset links. Proves the inbox, so it also verifies the email. */
  @Post("password/reset") @HttpCode(200)
  async reset(@Body(new ZodPipe(ResetPasswordReq)) b: ResetPasswordReq) {
    const id = await this.useToken(b.token, "reset");
    if (!id) throw new GoneException("this reset link is invalid, already used or expired; ask for a new one");
    const pwHash = await argon2.hash(b.password, { type: argon2.argon2id });
    await this.db.transaction(async (tx) => {
      await tx.update(accounts).set({ pwHash, emailVerifiedAt: sql`coalesce(${accounts.emailVerifiedAt}, now())` }).where(eq(accounts.id, id));
      await tx.delete(accountSessions).where(eq(accountSessions.accountId, id));
      await tx.update(accountTokens).set({ usedAt: new Date() }).where(and(eq(accountTokens.accountId, id), eq(accountTokens.kind, "reset"), isNull(accountTokens.usedAt)));
    });
    await audit(this.db, `account:${id}`, "account.password_reset", `account:${id}`);
    return { ok: true };
  }

  /** Changes the password with the current one; signs out every other session. */
  @Post("password/change") @HttpCode(200) @UseGuards(AccountGuard)
  async change(@Body(new ZodPipe(ChangePasswordReq)) b: ChangePasswordReq, @Req() req: AReq) {
    const a = await this.db.query.accounts.findFirst({ where: eq(accounts.id, req.account.id) });
    if (!a || !(await argon2.verify(a.pwHash, b.current))) throw new UnauthorizedException("current password is incorrect");
    const pwHash = await argon2.hash(b.password, { type: argon2.argon2id });
    const keep = sha256(req.cookies[COOKIE]!);
    await this.db.update(accounts).set({ pwHash }).where(eq(accounts.id, a.id));
    await this.db.delete(accountSessions).where(and(eq(accountSessions.accountId, a.id), sql`${accountSessions.idHash} <> ${keep}`));
    await audit(this.db, `account:${a.id}`, "account.password_change", `account:${a.id}`);
    return { ok: true };
  }

  /** Dev only (MAIL_DEV_OUTBOX=true, never in production, no SMTP): the latest mails to an address, for local testing. */
  @Get("dev-outbox")
  devOutbox(@Query("to") to?: string) {
    if (!devOutboxReadable()) throw new NotFoundException();
    return readOutbox(to);
  }

  /** Deletes the account, its sessions, collections and revisions (cascade). Requires the password again. */
  @Post("delete") @HttpCode(200) @UseGuards(AccountGuard)
  async remove(@Body(new ZodPipe(DeleteAccountReq)) b: DeleteAccountReq, @Req() req: AReq, @Res({ passthrough: true }) res: FastifyReply) {
    const a = await this.db.query.accounts.findFirst({ where: eq(accounts.id, req.account.id) });
    if (!a || !(await argon2.verify(a.pwHash, b.password))) throw new UnauthorizedException("password is incorrect");
    const [sole] = await this.db.execute(sql`select o.name from orgs o join org_members m on m.org_id = o.id and m.account_id = ${a.id} and m.role = 'owner'
      where (select count(*) from org_members x where x.org_id = o.id and x.role = 'owner') = 1 limit 1`) as unknown as { name: string }[];
    if (sole) throw new ConflictException(`you are the only owner of "${sole.name}"; add another owner or delete the organisation first`);
    await this.db.delete(accounts).where(eq(accounts.id, a.id));
    await audit(this.db, "account", "account.delete", `account:${a.id}`); // no email kept
    res.clearCookie(COOKIE, { path: "/" });
    return { ok: true, deleted: true };
  }
}

type Rev = { rev: number; packageIds: string[]; note: string; createdAt: Date };

@Controller("v1/collections")
@UseGuards(AccountGuard)
class CollectionsController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql, private readonly plans: PlansService) {}

  @Get()
  list(@Req() req: AReq) {
    return this.sql`select c.id, c.name, c.created_at, c.updated_at, r.rev, cardinality(r.package_ids)::int as count
      from collections c join lateral (select rev, package_ids from collection_revisions where collection_id = c.id order by rev desc limit 1) r on true
      where c.account_id = ${req.account.id} order by c.updated_at desc`;
  }

  @Post() @HttpCode(201)
  async create(@Body(new ZodPipe(CreateCollectionReq)) b: CreateCollectionReq, @Req() req: AReq) {
    await this.assertKnown(b.packageIds);
    return this.insertCollection(req.account.id, b.name, uniq(b.packageIds), b.note);
  }

  /** Migration: map an old PC's WinGet inventory to catalogue apps that can be installed today. */
  @Post("import") @HttpCode(201)
  async import(@Body(new ZodPipe(ImportCollectionReq)) b: ImportCollectionReq, @Req() req: AReq) {
    const approved = await this.approvedBySource(b.items.map((i) => i.sourceId));
    const ids = uniq([...approved.values()].map((r) => r.package_id)).slice(0, 50);
    if (!ids.length) throw new UnprocessableEntityException("none of these apps are in the reviewed catalogue yet");
    const c = await this.insertCollection(req.account.id, b.name, ids, `imported from a PC (${b.items.length} WinGet entries)`);
    return { ...c, matched: ids.length, unmatched: b.items.length - approved.size };
  }

  @Get(":id")
  async get(@Param("id") id: string, @Req() req: AReq) {
    const c = await this.owned(id, req.account.id);
    const revs = await this.revisions(id);
    return { id: c.id, name: c.name, createdAt: c.createdAt, updatedAt: c.updatedAt, latest: revs[0], revisions: revs };
  }

  @Patch(":id")
  async rename(@Param("id") id: string, @Body(new ZodPipe(RenameCollectionReq)) b: RenameCollectionReq, @Req() req: AReq) {
    await this.owned(id, req.account.id);
    await this.db.update(collections).set({ name: b.name, updatedAt: new Date() }).where(eq(collections.id, id));
    return { ok: true };
  }

  @Delete(":id")
  async remove(@Param("id") id: string, @Req() req: AReq) {
    await this.owned(id, req.account.id);
    await this.db.delete(collections).where(eq(collections.id, id));
    return { ok: true };
  }

  /** Saving an identical selection does not create a revision. */
  @Post(":id/revisions") @HttpCode(201)
  async revise(@Param("id") id: string, @Body(new ZodPipe(CollectionRevisionReq)) b: CollectionRevisionReq, @Req() req: AReq) {
    await this.owned(id, req.account.id);
    await this.assertKnown(b.packageIds);
    const ids = uniq(b.packageIds);
    const [latest] = await this.revisions(id);
    if (latest && JSON.stringify(latest.packageIds) === JSON.stringify(ids)) return { ...latest, unchanged: true };
    const rev = (latest?.rev ?? 0) + 1;
    const [row] = await this.db.insert(collectionRevisions).values({ collectionId: id, rev, packageIds: ids, note: b.note }).onConflictDoNothing().returning();
    if (!row) throw new ConflictException("collection changed at the same time; reload and retry");
    await this.db.update(collections).set({ updatedAt: new Date() }).where(eq(collections.id, id));
    return { rev: row.rev, packageIds: row.packageIds, note: row.note, createdAt: row.createdAt, unchanged: false };
  }

  @Get(":id/diff")
  async diff(@Param("id") id: string, @Query("from") from: string, @Query("to") to: string, @Req() req: AReq) {
    await this.owned(id, req.account.id);
    const revs = await this.revisions(id);
    const a = revs.find((r) => r.rev === Number(from)), b = to ? revs.find((r) => r.rev === Number(to)) : revs[0];
    if (!a || !b) throw new NotFoundException("unknown revision");
    const sa = new Set(a.packageIds), sb = new Set(b.packageIds);
    return { from: a.rev, to: b.rev, added: b.packageIds.filter((p) => !sa.has(p)), removed: a.packageIds.filter((p) => !sb.has(p)) };
  }

  /** Comparison: what a PC is missing or has outdated relative to the newest revision. Only ids and versions are sent. */
  @Post(":id/compare") @HttpCode(200)
  async compare(@Param("id") id: string, @Body(new ZodPipe(CompareDeviceReq)) b: CompareDeviceReq, @Req() req: AReq) {
    await this.owned(id, req.account.id);
    const [latest] = await this.revisions(id);
    const installed = new Map(b.items.map((i: InstalledItem) => [i.sourceId.toLowerCase(), i.version]));
    const rows = await this.sql`with inst as (${INSTALLABLE_CTE(this.sql)})
      select p.id as package_id, p.source_id, a.name, inst.version as approved_version
      from packages p join applications a on a.id = p.application_id left join inst on inst.package_id = p.id
      where p.id = any(${latest.packageIds}::uuid[]) order by a.name`;
    const items = rows.map((r) => {
      const have = installed.get(String(r.source_id).toLowerCase()) ?? null;
      let status: CollectionItemStatus;
      if (!r.approved_version) status = "unavailable";
      else if (!have) status = "missing";
      else { const c = compareVersions(have, r.approved_version); status = c < 0 ? "update_available" : c === 0 ? "current" : "newer_installed"; }
      return { packageId: r.package_id, sourceId: r.source_id, name: r.name, installedVersion: have, approvedVersion: r.approved_version ?? null, status };
    });
    return { rev: latest.rev, items };
  }

  /** Signed plan for the newest revision (or ?rev=); apps that are not installable today are skipped and listed. */
  @Post(":id/plan") @HttpCode(201)
  async plan(@Param("id") id: string, @Query("rev") revQ: string | undefined, @Req() req: AReq) {
    await this.owned(id, req.account.id);
    const revs = await this.revisions(id);
    const r = revQ ? revs.find((x) => x.rev === Number(revQ)) : revs[0];
    if (!r) throw new NotFoundException("unknown revision");
    const ok = new Set((await this.sql`with inst as (${INSTALLABLE_CTE(this.sql)}) select package_id from inst where package_id = any(${r.packageIds}::uuid[])`).map((x) => x.package_id as string));
    const ids = r.packageIds.filter((p) => ok.has(p));
    if (!ids.length) throw new UnprocessableEntityException("no app in this collection is installable right now");
    const created = await this.plans.create({ clientRequestId: randomUUID(), packageIds: ids });
    return { ...created, rev: r.rev, skipped: r.packageIds.filter((p) => !ok.has(p)) };
  }

  private async insertCollection(accountId: string, name: string, ids: string[], note: string) {
    const [{ n }] = await this.sql`select count(*)::int as n from collections where account_id = ${accountId}`;
    if (n >= MAX_COLLECTIONS) throw new UnprocessableEntityException(`at most ${MAX_COLLECTIONS} collections per account`);
    return this.db.transaction(async (tx) => {
      const [c] = await tx.insert(collections).values({ accountId, name }).returning({ id: collections.id, name: collections.name });
      await tx.insert(collectionRevisions).values({ collectionId: c.id, rev: 1, packageIds: ids, note });
      return { id: c.id, name: c.name, rev: 1, packageIds: ids };
    });
  }

  private async owned(id: string, accountId: string) {
    if (!isUuid(id)) throw new NotFoundException();
    const c = await this.db.query.collections.findFirst({ where: and(eq(collections.id, id), eq(collections.accountId, accountId)) });
    if (!c) throw new NotFoundException(); // another account's collection looks exactly like a missing one
    return c;
  }

  private async revisions(id: string): Promise<Rev[]> {
    const rows = await this.sql`select rev, package_ids, note, created_at from collection_revisions where collection_id = ${id} order by rev desc`;
    return rows.map((r) => ({ rev: r.rev, packageIds: r.package_ids, note: r.note, createdAt: r.created_at }));
  }

  private async assertKnown(ids: string[]) {
    const u = uniq(ids);
    const known = await this.sql`select id from packages where id = any(${u}::uuid[])`;
    if (known.length !== u.length) throw new UnprocessableEntityException("unknown package id");
  }

  private async approvedBySource(sourceIds: string[]) {
    const keys = [...new Set(sourceIds.map((s) => s.toLowerCase()))];
    const rows = await this.sql`with inst as (${INSTALLABLE_CTE(this.sql)})
      select lower(p.source_id) as key, p.id as package_id from packages p join inst on inst.package_id = p.id
      where p.source = 'winget' and lower(p.source_id) = any(${keys}::text[])`;
    return new Map(rows.map((r) => [r.key as string, r as unknown as { package_id: string }]));
  }
}

@Module({ imports: [PlansModule], controllers: [AccountController, CollectionsController], providers: [AccountGuard], exports: [AccountGuard] })
export class AccountsModule {}
