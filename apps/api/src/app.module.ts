import { Module } from "@nestjs/common";
import { DbModule } from "./db/db.module.js";
import { HealthModule } from "./modules/health/health.module.js";
import { AppsModule } from "./modules/apps/apps.module.js";
import { PacksModule } from "./modules/packs/packs.module.js";
import { PlansModule } from "./modules/plans/plans.module.js";
import { HandoffModule } from "./modules/handoff/handoff.module.js";
import { ReleasesModule } from "./modules/releases/releases.module.js";
import { AdminModule } from "./modules/admin/admin.module.js";
import { JobsModule } from "./jobs/jobs.module.js";
import { UpdatesModule } from "./modules/updates/updates.module.js";
import { AccountsModule } from "./modules/accounts/accounts.module.js";
import { TechModule } from "./modules/tech/tech.module.js";
import { FleetModule } from "./modules/fleet/fleet.module.js";

@Module({ imports: [DbModule, HealthModule, AppsModule, PacksModule, PlansModule, HandoffModule, ReleasesModule, AdminModule, UpdatesModule, AccountsModule, TechModule, FleetModule, JobsModule] })
export class AppModule {}
