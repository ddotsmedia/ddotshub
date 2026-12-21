import { Controller, Get, Injectable, Module, NotFoundException, Param } from "@nestjs/common";
import { InjectSql, type Sql } from "../../db/db.module.js";
import { AppsModule, AppsService } from "../apps/apps.module.js";

@Injectable()
class PacksService {
  constructor(@InjectSql() private readonly sql: Sql, private readonly apps: AppsService) {}
  async list() {
    return this.sql`select p.slug, p.name, p.summary, r.rev, cardinality(r.package_ids)::int as count from packs p
      join lateral (select * from pack_revisions where pack_id = p.id order by rev desc limit 1) r on true order by p.name`;
  }
  async get(slug: string) {
    const [p] = await this.sql`select p.id, p.slug, p.name, p.summary, r.rev, r.package_ids from packs p
      join lateral (select * from pack_revisions where pack_id = p.id order by rev desc limit 1) r on true where p.slug = ${slug}`;
    if (!p) throw new NotFoundException();
    const ids = [...new Set<string>(p.package_ids)]; // duplicates merged once
    return { slug: p.slug, name: p.name, summary: p.summary, rev: p.rev, packageIds: ids, apps: await this.apps.byPackageIds(ids) };
  }
}

@Controller("v1/packs")
class PacksController {
  constructor(private readonly packs: PacksService) {}
  @Get() list() { return this.packs.list(); }
  @Get(":slug") get(@Param("slug") slug: string) { return this.packs.get(slug); }
}

@Module({ imports: [AppsModule], controllers: [PacksController], providers: [PacksService] })
export class PacksModule {}
