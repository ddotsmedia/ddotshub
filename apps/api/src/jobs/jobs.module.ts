import { Injectable, Logger, Module, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { PgBoss } from "pg-boss";
import { InjectDb, InjectSql, type Db, type Sql } from "../db/db.module.js";
import { refreshCatalog } from "./catalog-refresh.js";
import { expireApprovals } from "./approval-expire.js";

@Injectable()
class JobsService implements OnModuleInit, OnApplicationShutdown {
  private boss?: PgBoss;
  private readonly log = new Logger("jobs");
  constructor(@InjectDb() private readonly db: Db, @InjectSql() private readonly sql: Sql) {}
  async onModuleInit() {
    if (process.env.WORKER_ENABLED !== "true") return;
    this.boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, schema: "pgboss" });
    this.boss.on("error", (e) => this.log.error(e.message));
    await this.boss.start();
    for (const q of ["catalog.refresh", "approval.expire"]) await this.boss.createQueue(q);
    await this.boss.schedule("catalog.refresh", "17 3 * * *"); // daily
    await this.boss.schedule("approval.expire", "5 * * * *"); // hourly
    await this.boss.work("catalog.refresh", async () => { this.log.log(`catalog.refresh added ${await refreshCatalog(this.db)}`); });
    await this.boss.work("approval.expire", async () => { this.log.log(`approval.expire expired ${await expireApprovals(this.sql)}`); });
  }
  async onApplicationShutdown() { await this.boss?.stop({ graceful: true }); }
}

@Module({ providers: [JobsService] })
export class JobsModule {}
