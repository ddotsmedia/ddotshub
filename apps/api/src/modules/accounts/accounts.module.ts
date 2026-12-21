import { Body, CanActivate, ConflictException, Controller, Delete, ExecutionContext, Get, HttpCode, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req, Res, UnauthorizedException, UnprocessableEntityException, UseGuards } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import argon2 from "argon2";
import { randomUUID } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { CollectionRevisionReq, CompareDeviceReq, CreateCollectionReq, DeleteAccountReq, ImportCollectionReq, LoginReq, RegisterReq, RenameCollectionReq,
  type CollectionItemStatus, type InstalledItem } from "@ddotshub/contracts";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { accountSessions, accounts, collectionRevisions, collections } from "../../db/schema.js";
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
type Acct = { id: string; email: string };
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
    const [row] = await this.db.select({ id: accounts.id, email: accounts.email }).from(accountSessions)
      .innerJoin(accounts, eq(accounts.id, accountSessions.accountId)).where(and(eq(accountSessions.idHash, sha256(sid)), gt(accountSessions.expiresAt, new Date())));
    if (!row) throw new UnauthorizedException();
    req.account = row;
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

  @Post("register") @HttpCode(201)
  async register(@Body(new ZodPipe(RegisterReq)) b: RegisterReq, @Res({ passthrough: true }) res: FastifyReply) {
    const pwHash = await argon2.hash(b.password, { type: argon2.argon2id });
    const [row] = await this.db.insert(accounts).values({ email: b.email.toLowerCase(), pwHash }).onConflictDoNothing().returning({ id: accounts.id, email: accounts.email });
    if (!row) throw new ConflictException("cannot register with this email; sign in instead");
    await this.startSession(res, row.id);
    return row;
  }

  @Post("login") @HttpCode(200)
  async login(@Body(new ZodPipe(LoginReq)) b: LoginReq, @Res({ passthrough: true }) res: FastifyReply) {
    const a = await this.db.query.accounts.findFirst({ where: eq(accounts.email, b.email.toLowerCase()) });
    const ok = a ? await argon2.verify(a.pwHash, b.password) : (await argon2.hash("timing-equaliser"), false);
    if (!a || !ok) throw new UnauthorizedException("email or password is incorrect");
    await this.startSession(res, a.id);
    return { id: a.id, email: a.email };
  }

  @Post("logout") @HttpCode(200) @UseGuards(AccountGuard)
  async logout(@Req() req: AReq, @Res({ passthrough: true }) res: FastifyReply) {
    await this.db.delete(accountSessions).where(eq(accountSessions.idHash, sha256(req.cookies[COOKIE]!)));
    res.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  }

  @Get("me") @UseGuards(AccountGuard) me(@Req() req: AReq) { return req.account; }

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
