import { Body, ConflictException, Controller, Get, HttpCode, Module, NotFoundException, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { ClientChannel, CreateClientReleaseReq, InstallReport, UpdateCheckReq, type ClientReleasePayload, type UpdateCheckItem, type UpdateCheckRes } from "@ddotshub/contracts";
import { InjectDb, InjectSql, type Db, type Sql } from "../../db/db.module.js";
import { clientReleases, installReports } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { keyId, signPayload } from "../../lib/signing.js";
import { compareVersions } from "../../lib/winget-manifests.js";
import { ZodPipe } from "../../lib/zod-pipe.js";
import { INSTALLABLE_CTE } from "../apps/apps.module.js";
import { AdminGuard, AdminModule, Roles, type AdminUser } from "../admin/admin.module.js";

/** Manual update check: compares the PC's inventory with the newest approved release. Only offers, never installs. */
@Controller("v1/updates")
class UpdatesController {
  constructor(@InjectSql() private readonly sql: Sql) {}

  @Post("check") @HttpCode(200)
  async check(@Body(new ZodPipe(UpdateCheckReq)) body: UpdateCheckReq): Promise<UpdateCheckRes> {
    const sql = this.sql;
    const byId = new Map<string, string>();
    for (const i of body.items) byId.set(i.sourceId.toLowerCase(), i.version); // last one wins on duplicates
    const rows = await sql`with inst as (${INSTALLABLE_CTE(sql)})
      select lower(p.source_id) as key, p.source_id, p.id as package_id, a.name, inst.version
      from packages p join applications a on a.id = p.application_id join inst on inst.package_id = p.id
      where p.source = 'winget' and lower(p.source_id) = any(${[...byId.keys()]}::text[])`;
    const approved = new Map(rows.map((r) => [r.key as string, r]));
    const items: UpdateCheckItem[] = body.items.filter((i, idx, all) => all.findIndex((j) => j.sourceId.toLowerCase() === i.sourceId.toLowerCase()) === idx).map((i) => {
      const installedVersion = byId.get(i.sourceId.toLowerCase())!;
      const r = approved.get(i.sourceId.toLowerCase());
      if (!r) return { sourceId: i.sourceId, installedVersion, status: "not_in_catalogue", packageId: null, name: null, approvedVersion: null };
      const cmp = compareVersions(installedVersion, r.version);
      return { sourceId: r.source_id, installedVersion, packageId: r.package_id, name: r.name, approvedVersion: r.version,
        status: cmp < 0 ? "update_available" : cmp === 0 ? "current" : "newer_installed" }; // never offer a downgrade
    });
    const order = { update_available: 0, current: 1, newer_installed: 2, not_in_catalogue: 3 } as const;
    items.sort((a, b) => order[a.status] - order[b.status] || a.sourceId.localeCompare(b.sourceId));
    return { checkedAt: new Date().toISOString(), items };
  }
}

/** Opt-in anonymous install results. Unknown package ids are dropped; nothing identifying is stored. */
@Controller("v1/reports")
class ReportsController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql) {}

  @Post() @HttpCode(202)
  async create(@Body(new ZodPipe(InstallReport)) body: InstallReport) {
    const ids = [...new Set(body.items.map((i) => i.packageId.toLowerCase()))];
    const known = new Set((await this.sql`select id from packages where id = any(${ids}::uuid[])`).map((r) => r.id as string));
    const rows = body.items.filter((i) => known.has(i.packageId.toLowerCase())).map((i) => ({
      packageId: i.packageId.toLowerCase(), version: i.version, state: i.state, exitCode: i.exitCode, evidence: body.evidence, clientVersion: body.clientVersion }));
    if (rows.length) await this.db.insert(installReports).values(rows);
    return { accepted: rows.length };
  }
}

/** Signed manifest of the newest non-withdrawn client build. The client verifies it with its embedded plan keys. */
@Controller("v1/client")
class ClientController {
  constructor(@InjectSql() private readonly sql: Sql) {}

  @Get("latest")
  async latest(@Query("channel") channel = "stable") {
    const ch = ClientChannel.safeParse(channel);
    if (!ch.success) throw new NotFoundException("unknown channel");
    // beta testers also get a stable build when it is newer than the newest beta
    const chans = ch.data === "beta" ? ["beta", "stable"] : ["stable"];
    const rows = await this.sql`select version, payload, sig, key_id from client_releases where withdrawn = false and channel = any(${chans}::client_channel[])`;
    if (!rows.length) throw new NotFoundException("no client release published");
    const best = rows.reduce((a, b) => (compareVersions(b.version, a.version) > 0 ? b : a));
    return { payload: best.payload, sig: best.sig, keyId: best.key_id };
  }
}

@Controller("v1/admin")
@UseGuards(AdminGuard)
class AdminClientController {
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql) {}

  @Get("client-releases")
  list() { return this.sql`select id, channel, version, withdrawn, created_by, created_at, convert_from(decode(payload, 'base64'), 'UTF8')::jsonb as manifest from client_releases order by created_at desc limit 100`; }

  @Post("client-releases") @HttpCode(201) @Roles("admin")
  async publish(@Body(new ZodPipe(CreateClientReleaseReq)) b: CreateClientReleaseReq, @Req() req: FastifyRequest & { admin: AdminUser }) {
    const payload: ClientReleasePayload = { v: 1, kind: "client-release", channel: b.channel, version: b.version, url: b.url, sha256: b.sha256.toLowerCase(),
      publishedAt: new Date().toISOString(), keyId: keyId(), notes: b.notes };
    const signed = signPayload(payload);
    const [row] = await this.db.insert(clientReleases).values({ channel: b.channel, version: b.version, ...signed, createdBy: req.admin.email })
      .onConflictDoNothing().returning({ id: clientReleases.id });
    if (!row) throw new ConflictException("this channel already has that version; bump the version");
    await audit(this.db, req.admin.email, "client.publish", `client_release:${row.id}`, { channel: b.channel, version: b.version, sha256: payload.sha256 });
    return { id: row.id, ...signed };
  }

  @Post("client-releases/:id/withdraw") @HttpCode(200) @Roles("admin")
  async withdraw(@Param("id") id: string, @Req() req: FastifyRequest & { admin: AdminUser }) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const [row] = await this.db.update(clientReleases).set({ withdrawn: true }).where(and(eq(clientReleases.id, id), eq(clientReleases.withdrawn, false))).returning({ id: clientReleases.id });
    if (!row) throw new NotFoundException("unknown or already withdrawn");
    await audit(this.db, req.admin.email, "client.withdraw", `client_release:${id}`);
    return { ok: true, withdrawn: true };
  }

  /** Per package+version outcome counts from opt-in reports: the evidence behind plan §6 (≥ 98 % verified success). */
  @Get("reports/summary")
  summary(@Query("days") days = "30") {
    const d = Math.min(365, Math.max(1, Number(days) || 30));
    return this.sql`select a.name, p.source_id, r.package_id, r.version,
        count(*)::int as attempts,
        count(*) filter (where r.state in ('installed', 'current'))::int as verified,
        count(*) filter (where r.state in ('failed', 'unconfirmed'))::int as failed,
        count(*) filter (where r.state in ('cancelled', 'blocked', 'restart_pending'))::int as other,
        round(100.0 * count(*) filter (where r.state in ('installed', 'current')) / nullif(count(*) filter (where r.state not in ('cancelled', 'blocked')), 0), 1)::float as success_pct
      from install_reports r join packages p on p.id = r.package_id join applications a on a.id = p.application_id
      where r.received_at > now() - make_interval(days => ${d})
      group by a.name, p.source_id, r.package_id, r.version order by attempts desc limit 500`;
  }
}

@Module({ imports: [AdminModule], controllers: [UpdatesController, ReportsController, ClientController, AdminClientController] })
export class UpdatesModule {}
