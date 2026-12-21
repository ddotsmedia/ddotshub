import { Controller, Get, Module, Query } from "@nestjs/common";
import { InjectSql, type Sql } from "../../db/db.module.js";

@Controller("v1/releases")
class ReleasesController {
  constructor(@InjectSql() private readonly sql: Sql) {}
  /** Live withdrawal check used by the Windows client. ids = variant ids from the signed plan. */
  @Get("status") async status(@Query("ids") ids = "") {
    const list = [...new Set(ids.split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[0-9a-f-]{36}$/.test(s)))].slice(0, 50);
    if (!list.length) return [];
    const rows = await this.sql`select v.id, r.package_id, case when v.approval = 'approved' and v.approval_expires_at is not null and v.approval_expires_at <= now() then 'expired' else v.approval::text end as approval
      from variants v join releases r on r.id = v.release_id where v.id = any(${list}::uuid[])`;
    const byId = new Map(rows.map((r) => [r.id as string, r]));
    return list.map((id) => { const r = byId.get(id); return r ? { packageId: r.package_id, variantId: id, approval: r.approval } : { packageId: null, variantId: id, approval: "unknown" }; });
  }
}
@Module({ controllers: [ReleasesController] })
export class ReleasesModule {}
