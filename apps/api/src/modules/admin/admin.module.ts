import { Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Param, Post, Query, Req, Res, SetMetadata, UnauthorizedException, UseGuards } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyReply, FastifyRequest } from "fastify";
import argon2 from "argon2";
import { z } from "zod";
import { and, eq, gt } from "drizzle-orm";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { sessions, users, variants } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { newToken, sha256 } from "../../lib/tokens.js";
import { addHours } from "../../lib/time.js";
import { ZodPipe } from "../../lib/zod-pipe.js";

const COOKIE = "ddh_admin";
const SESSION_HOURS = 8;
type Role = "reviewer" | "admin";
export type AdminUser = { id: string; email: string; role: Role };
export const Roles = (...r: Role[]) => SetMetadata("roles", r);

const Login = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });
const Evidence = z.array(z.record(z.string(), z.unknown())).min(1).max(20); // e.g. [{type:"sandbox-run", report:"…", result:"installed"}]
const Approve = z.object({ evidence: Evidence, expiresInDays: z.number().int().min(1).max(365).default(90) });
const Withdraw = z.object({ reason: z.string().min(3).max(500) });
const Restore = z.object({ evidence: Evidence, expiresInDays: z.number().int().min(1).max(365).default(90) });
const AddEvidence = z.object({ evidence: Evidence });
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@InjectDb() private readonly db: Db, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<FastifyRequest & { admin?: AdminUser }>();
    const sid = req.cookies?.[COOKIE];
    if (!sid) throw new UnauthorizedException();
    const [row] = await this.db.select({ id: users.id, email: users.email, role: users.role }).from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId)).where(and(eq(sessions.idHash, sha256(sid)), gt(sessions.expiresAt, new Date())));
    if (!row) throw new UnauthorizedException();
    const need = this.reflector.get<Role[] | undefined>("roles", ctx.getHandler());
    if (need && !need.includes(row.role)) throw new ForbiddenException("insufficient role");
    req.admin = row;
    return true;
  }
}

@Controller("v1/admin")
class AdminController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql) {}

  @Post("login") @HttpCode(200)
  async login(@Body(new ZodPipe(Login)) body: z.infer<typeof Login>, @Res({ passthrough: true }) res: FastifyReply) {
    const u = await this.db.query.users.findFirst({ where: eq(users.email, body.email.toLowerCase()) });
    const ok = u ? await argon2.verify(u.pwHash, body.password) : (await argon2.hash("timing-equaliser"), false);
    if (!u || !ok) { await audit(this.db, "anonymous", "admin.login_failed", "users", {}); throw new UnauthorizedException(); }
    const sid = newToken();
    await this.db.insert(sessions).values({ idHash: sha256(sid), userId: u.id, expiresAt: addHours(new Date(), SESSION_HOURS) });
    res.setCookie(COOKIE, sid, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_HOURS * 3600 });
    await audit(this.db, u.email, "admin.login", `user:${u.id}`);
    return { email: u.email, role: u.role };
  }

  @Post("logout") @HttpCode(200) @UseGuards(AdminGuard)
  async logout(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    await this.db.delete(sessions).where(eq(sessions.idHash, sha256(req.cookies[COOKIE]!)));
    res.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  }

  @Get("me") @UseGuards(AdminGuard) me(@Req() req: FastifyRequest & { admin: AdminUser }) { return req.admin; }

  @Get("variants") @UseGuards(AdminGuard)
  async list(@Query("state") state = "candidate") {
    const s = ["candidate", "approved", "withdrawn", "expired"].includes(state) ? state : "candidate";
    return this.sql`select v.id, v.arch, v.scope, v.publisher, v.approval, v.approval_expires_at, v.last_tested_at, v.test_evidence, v.expected_sha256, v.known_prompts,
        r.version, r.created_at, p.source_id, a.name, a.slug
      from variants v join releases r on r.id = v.release_id join packages p on p.id = r.package_id join applications a on a.id = p.application_id
      where v.approval = ${s}::approval order by a.name, r.created_at desc limit 500`;
  }
  @Get("candidates") @UseGuards(AdminGuard) candidates() { return this.list("candidate"); }

  @Get("audit") @UseGuards(AdminGuard)
  audit() { return this.sql`select actor, action, target, data, at from audit_log order by at desc limit 200`; }

  @Post("variants/:id/evidence") @HttpCode(200) @UseGuards(AdminGuard) @Roles("reviewer", "admin")
  async addEvidence(@Param("id") id: string, @Body(new ZodPipe(AddEvidence)) b: z.infer<typeof AddEvidence>, @Req() req: FastifyRequest & { admin: AdminUser }) {
    const v = await this.variant(id);
    const evidence = [...(v.testEvidence as unknown[]), ...b.evidence.map((e) => ({ ...e, by: req.admin.email, at: new Date().toISOString() }))];
    await this.db.update(variants).set({ testEvidence: evidence, lastTestedAt: new Date() }).where(eq(variants.id, id));
    await audit(this.db, req.admin.email, "variant.evidence", `variant:${id}`, { count: b.evidence.length });
    return { ok: true };
  }

  @Post("variants/:id/approve") @HttpCode(200) @UseGuards(AdminGuard) @Roles("admin")
  async approve(@Param("id") id: string, @Body(new ZodPipe(Approve)) b: z.infer<typeof Approve>, @Req() req: FastifyRequest & { admin: AdminUser }) {
    const v = await this.variant(id);
    if (v.approval !== "candidate") throw new ForbiddenException(`cannot approve a ${v.approval} variant; use restore`);
    return this.setApproved(id, v.testEvidence as unknown[], b, req.admin.email, "variant.approve");
  }

  @Post("variants/:id/withdraw") @HttpCode(200) @UseGuards(AdminGuard) @Roles("admin")
  async withdraw(@Param("id") id: string, @Body(new ZodPipe(Withdraw)) b: z.infer<typeof Withdraw>, @Req() req: FastifyRequest & { admin: AdminUser }) {
    const v = await this.variant(id);
    await this.db.update(variants).set({ approval: "withdrawn" }).where(eq(variants.id, id));
    await audit(this.db, req.admin.email, "variant.withdraw", `variant:${id}`, { from: v.approval, reason: b.reason });
    return { ok: true, approval: "withdrawn" };
  }

  @Post("variants/:id/restore") @HttpCode(200) @UseGuards(AdminGuard) @Roles("admin")
  async restore(@Param("id") id: string, @Body(new ZodPipe(Restore)) b: z.infer<typeof Restore>, @Req() req: FastifyRequest & { admin: AdminUser }) {
    const v = await this.variant(id);
    if (v.approval !== "withdrawn" && v.approval !== "expired") throw new ForbiddenException("only withdrawn or expired variants can be restored");
    return this.setApproved(id, v.testEvidence as unknown[], b, req.admin.email, "variant.restore"); // fresh evidence required by schema
  }

  private async variant(id: string) {
    if (!isUuid(id)) throw new NotFoundException();
    const v = await this.db.query.variants.findFirst({ where: eq(variants.id, id) });
    if (!v) throw new NotFoundException();
    return v;
  }
  private async setApproved(id: string, prior: unknown[], b: { evidence: Record<string, unknown>[]; expiresInDays: number }, actor: string, action: string) {
    const now = new Date(), expires = addHours(now, b.expiresInDays * 24);
    const evidence = [...prior, ...b.evidence.map((e) => ({ ...e, by: actor, at: now.toISOString() }))];
    await this.db.update(variants).set({ approval: "approved", approvalExpiresAt: expires, testEvidence: evidence, lastTestedAt: now }).where(eq(variants.id, id));
    await audit(this.db, actor, action, `variant:${id}`, { expiresAt: expires.toISOString(), evidence: b.evidence.length });
    return { ok: true, approval: "approved", approvalExpiresAt: expires.toISOString() };
  }
}

@Module({ controllers: [AdminController], providers: [AdminGuard], exports: [AdminGuard] })
export class AdminModule {}
