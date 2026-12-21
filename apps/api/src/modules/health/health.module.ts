import { Controller, Get, Module, ServiceUnavailableException } from "@nestjs/common";
import { InjectSql, type Sql } from "../../db/db.module.js";

@Controller()
class HealthController {
  constructor(@InjectSql() private readonly sql: Sql) {}
  @Get("healthz") healthz() { return { ok: true }; }
  @Get("readyz") async readyz() {
    try { await this.sql`select 1`; return { ok: true }; } catch { throw new ServiceUnavailableException({ ok: false }); }
  }
}
@Module({ controllers: [HealthController] })
export class HealthModule {}
