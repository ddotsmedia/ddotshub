import type { Db } from "../db/client.js";
import { auditLog } from "../db/schema.js";

export async function audit(db: Pick<Db, "insert">, actor: string, action: string, target: string, data: Record<string, unknown> = {}, orgId?: string) {
  await db.insert(auditLog).values({ actor, action, target, data, orgId });
}
