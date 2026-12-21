import { Controller, Get, Injectable, Module, NotFoundException, Param, Query } from "@nestjs/common";
import { AppsQuery } from "@ddotshub/contracts";
import { InjectSql, type Sql } from "../../db/db.module.js";
import { ZodPipe } from "../../lib/zod-pipe.js";

// Latest approved, unexpired x64 variant per package; null when none (install disabled).
export const INSTALLABLE_CTE = (sql: Sql) => sql`
  select distinct on (r.package_id) r.package_id, r.version, v.id as variant_id, v.download_bytes, v.scope, v.known_prompts, v.last_tested_at, v.expected_sha256, v.publisher as v_publisher, v.approval_expires_at
  from variants v join releases r on r.id = v.release_id
  where v.approval = 'approved' and v.arch = 'x64' and (v.approval_expires_at is null or v.approval_expires_at > now())
  order by r.package_id, r.created_at desc, v.scope = 'user' desc`;

const tsq = (q: string) => q.toLowerCase().split(/[^a-z0-9+#]+/).filter(Boolean).slice(0, 8).map((t) => `${t.replace(/[^a-z0-9]/g, "") || "x"}:*`).join(" & ");
const encCursor = (o: number) => Buffer.from(JSON.stringify({ o })).toString("base64url");
const decCursor = (c?: string) => { try { return c ? Math.max(0, Number(JSON.parse(Buffer.from(c, "base64url").toString()).o) || 0) : 0; } catch { return 0; } };

@Injectable()
export class AppsService {
  constructor(@InjectSql() private readonly sql: Sql) {}

  async list(q: AppsQuery) {
    const sql = this.sql, offset = decCursor(q.cursor), term = q.q?.trim();
    const query = term ? tsq(term) : "";
    const rows = await sql`
      with inst as (${INSTALLABLE_CTE(sql)}),
      visible as (select distinct r.package_id from variants v join releases r on r.id = v.release_id where v.approval <> 'candidate')
      select a.id, a.slug, a.name, a.publisher, a.category, a.summary, p.id as package_id, p.source_id,
             inst.version, (inst.variant_id is not null) as installable, inst.download_bytes
             ${term ? sql`, ts_rank(a.search_tsv, to_tsquery('simple', ${query})) + similarity(a.name, ${term}) as rank` : sql``}
      from applications a join packages p on p.application_id = a.id
      join visible on visible.package_id = p.id
      left join inst on inst.package_id = p.id
      where true
      ${q.category ? sql`and a.category = ${q.category}` : sql``}
      ${term ? sql`and (a.search_tsv @@ to_tsquery('simple', ${query}) or a.name % ${term} or a.publisher % ${term} or a.name ilike ${"%" + term + "%"})` : sql``}
      order by ${term ? sql`rank desc,` : sql``} a.name, a.id
      limit ${q.limit + 1} offset ${offset}`;
    const items = rows.slice(0, q.limit).map((r) => ({
      id: r.id, slug: r.slug, name: r.name, publisher: r.publisher, category: r.category, summary: r.summary,
      packageId: r.package_id, sourceId: r.source_id, version: r.version ?? null, installable: r.installable, downloadBytes: r.download_bytes ?? null,
    }));
    return { items, nextCursor: rows.length > q.limit ? encCursor(offset + q.limit) : null };
  }

  async categories() {
    const rows = await this.sql`select a.category, count(*)::int as n from applications a join packages p on p.application_id = a.id
      where exists (select 1 from variants v join releases r on r.id = v.release_id where r.package_id = p.id and v.approval <> 'candidate')
      group by a.category order by a.category`;
    return rows.map((r) => ({ category: r.category, count: r.n }));
  }

  async detail(slug: string) {
    const sql = this.sql;
    const [a] = await sql`select a.*, p.id as package_id, p.source_id from applications a join packages p on p.application_id = a.id where a.slug = ${slug}`;
    if (!a) throw new NotFoundException();
    const variants = await sql`select v.id, r.version, v.arch, v.scope, v.publisher, v.approval, v.approval_expires_at, v.last_tested_at, v.known_prompts, v.download_bytes, v.expected_sha256
      from variants v join releases r on r.id = v.release_id where r.package_id = ${a.package_id} and v.approval <> 'candidate' order by r.created_at desc limit 10`;
    if (!variants.length) throw new NotFoundException(); // candidates are not public
    const [inst] = await sql`with inst as (${INSTALLABLE_CTE(sql)}) select * from inst where package_id = ${a.package_id}`;
    return {
      id: a.id, slug: a.slug, name: a.name, aliases: a.aliases, publisher: a.publisher, category: a.category, summary: a.summary,
      licenceUrl: a.licence_url, homepage: a.homepage, packageId: a.package_id, source: "winget", sourceId: a.source_id,
      supportedOs: "Windows 11 x64", installable: !!inst, current: inst ? { variantId: inst.variant_id, version: inst.version, scope: inst.scope, knownPrompts: inst.known_prompts, lastTestedAt: inst.last_tested_at, downloadBytes: inst.download_bytes } : null,
      variants: variants.map((v) => ({ id: v.id, version: v.version, arch: v.arch, scope: v.scope, approval: v.approval, approvalExpiresAt: v.approval_expires_at, lastTestedAt: v.last_tested_at, knownPrompts: v.known_prompts })),
    };
  }

  async byPackageIds(ids: string[]) {
    if (!ids.length) return [];
    const sql = this.sql;
    const rows = await sql`with inst as (${INSTALLABLE_CTE(sql)})
      select a.slug, a.name, a.publisher, a.category, a.summary, a.licence_url, p.id as package_id, p.source_id, inst.version, inst.download_bytes, inst.scope, inst.known_prompts, (inst.variant_id is not null) as installable
      from packages p join applications a on a.id = p.application_id left join inst on inst.package_id = p.id where p.id = any(${ids}::uuid[])`;
    return rows.map((r) => ({ packageId: r.package_id, slug: r.slug, name: r.name, publisher: r.publisher, category: r.category, summary: r.summary,
      licenceUrl: r.licence_url, sourceId: r.source_id, version: r.version ?? null, downloadBytes: r.download_bytes ?? null, scope: r.scope ?? null, knownPrompts: r.known_prompts ?? [], installable: r.installable }));
  }
}

@Controller("v1/apps")
class AppsController {
  constructor(private readonly apps: AppsService) {}
  @Get() list(@Query(new ZodPipe(AppsQuery)) q: AppsQuery) { return this.apps.list(q); }
  @Get("categories") categories() { return this.apps.categories(); }
  @Get("lookup") lookup(@Query("ids") ids = "") {
    const list = ids.split(",").filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 100);
    return this.apps.byPackageIds(list);
  }
  @Get(":slug") detail(@Param("slug") slug: string) { return this.apps.detail(slug); }
}

@Module({ controllers: [AppsController], providers: [AppsService], exports: [AppsService] })
export class AppsModule {}
