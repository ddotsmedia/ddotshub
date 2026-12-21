import { Controller, Get, Module, NotFoundException, Param } from "@nestjs/common";
import { InjectSql, type Sql } from "../../db/db.module.js";
import { newToken, normaliseHandoffCode, sha256 } from "../../lib/tokens.js";
import { addMinutes, TOKEN_TTL_MIN } from "../../lib/time.js";

@Controller("v1/handoff")
class HandoffController {
  constructor(@InjectSql() private readonly sql: Sql) {}
  /** Exchanges a handoff code for a plan id + fresh token, exactly once. The code is matched via a unique index. */
  @Get(":code") async exchange(@Param("code") raw: string) {
    const code = normaliseHandoffCode(raw);
    if (!code) throw new NotFoundException("invalid or expired code");
    const token = newToken(), tokenExpiresAt = addMinutes(new Date(), TOKEN_TTL_MIN);
    const [row] = await this.sql`update plans set handoff_used = true, token_hash = ${sha256(token)}, token_expires_at = ${tokenExpiresAt.toISOString()}::timestamptz
      where handoff_code = ${code} and handoff_used = false and revoked_at is null and token_expires_at > now() and expires_at > now() returning id, expires_at`;
    if (!row) throw new NotFoundException("invalid or expired code");
    // Technician jobs: a job token lets the PC upload results to the job until handover or revocation.
    let job: { jobId: string; jobToken: string } | undefined;
    const jobToken = newToken();
    const [j] = await this.sql`update tech_jobs set job_token_hash = ${sha256(jobToken)} where plan_id = ${row.id} and status = 'approved' returning id`;
    if (j) job = { jobId: j.id, jobToken };
    return { ...job, planId: row.id, accessToken: token, tokenExpiresAt: tokenExpiresAt.toISOString(), expiresAt: new Date(row.expires_at).toISOString() };
  }
}
@Module({ controllers: [HandoffController] })
export class HandoffModule {}
