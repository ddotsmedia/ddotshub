import type { Sql } from "../db/db.module.js";

/** Moves approved variants past their expiry to `expired` and records each in the audit log. */
export async function expireApprovals(sql: Sql) {
  return sql.begin(async (tx) => {
    const rows = await tx`update variants set approval = 'expired' where approval = 'approved' and approval_expires_at <= now() returning id`;
    for (const r of rows) await tx`insert into audit_log (actor, action, target) values ('system', 'variant.expire', ${"variant:" + r.id})`;
    return rows.length;
  });
}
