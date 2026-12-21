import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { DB_URL, addApp, testKeys } from "./helpers.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-tech-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000";
testKeys();
let app: any, sql: postgres.Sql;
let a1: Awaited<ReturnType<typeof addApp>>, a2: Awaited<ReturnType<typeof addApp>>;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const req = (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => inject({ method, url, payload, headers });
async function tech() {
  const r = await req("POST", "/v1/account/register", { email: `tech-${randomUUID().slice(0, 8)}@t.local`, password: "correct horse battery staple" });
  const h = { cookie: String(r.headers["set-cookie"]).split(";")[0] };
  expect((await req("PUT", "/v1/tech/profile", { businessName: "Fix-It Computers", contact: "+971 4 000 0000", brandColor: "#0f766e" }, h)).statusCode).toBe(200);
  return h;
}
async function job(h: Record<string, string>, ids = [a1.packageId, a2.packageId]) {
  const r = await req("POST", "/v1/tech/jobs", { customerName: "Sara", packageIds: ids }, h);
  expect(r.statusCode).toBe(201);
  return { id: r.json().id as string, token: (r.json().approvalPath as string).split("/").pop()! };
}
const run = (planId: string) => ({ runId: "r1", planId, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
  items: [{ packageId: a1.packageId, sourceId: "Test.x", state: "installed", detectedVersion: "1.2.3", exitCode: 0, reason: "ok", evidence: "live", at: new Date().toISOString() }] });

beforeAll(async () => {
  sql = postgres(DB_URL, { onnotice: () => {} });
  a1 = await addApp(sql, "Tech Alpha", "approved"); a2 = await addApp(sql, "Tech Beta", "approved");
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await sql?.end(); });

describe("technician jobs", () => {
  it("needs a profile, then a customer approval before any plan", async () => {
    const r = await req("POST", "/v1/account/register", { email: `np-${randomUUID().slice(0, 8)}@t.local`, password: "correct horse battery staple" });
    const noProfile = { cookie: String(r.headers["set-cookie"]).split(";")[0] };
    expect((await req("POST", "/v1/tech/jobs", { customerName: "X", packageIds: [a1.packageId] }, noProfile)).statusCode).toBe(403);
    const h = await tech(); const j = await job(h);
    expect((await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).statusCode).toBe(409);
    const view = (await req("GET", `/v1/approve/${j.token}`)).json();
    expect(view).toMatchObject({ business: { name: "Fix-It Computers" }, customerName: "Sara", status: "pending", canRevoke: true });
    expect(view.items.map((i: any) => i.version)).toEqual(["1.2.3", "1.2.3"]);
  });

  it("full flow: approve, plan, handoff with job token, results, handover ends access, PDF", async () => {
    const h = await tech(); const j = await job(h);
    expect((await req("POST", `/v1/approve/${j.token}`, { decision: "approve", name: "Sara A." })).json().status).toBe("approved");
    expect((await req("POST", `/v1/approve/${j.token}`, { decision: "decline", name: "x" })).statusCode).toBe(409);
    const p = (await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).json();
    const again = (await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).json();
    expect(again.planId).toBe(p.planId);
    const hand = (await req("GET", `/v1/handoff/${again.handoffCode}`)).json();
    expect(hand).toMatchObject({ planId: p.planId, jobId: j.id }); expect(hand.jobToken).toBeTruthy();
    expect((await req("POST", `/v1/jobs/${j.id}/results`, run(p.planId), { authorization: "Bearer wrong" })).statusCode).toBe(401);
    expect((await req("POST", `/v1/jobs/${j.id}/results`, run(p.planId), { authorization: `Bearer ${hand.jobToken}` })).statusCode).toBe(202);
    expect((await req("GET", `/v1/plans/${p.planId}/revoked`)).json().revoked).toBe(false);

    expect((await req("POST", `/v1/tech/jobs/${j.id}/handover`, {}, h)).statusCode).toBe(200);
    // Handover ends every kind of access.
    expect((await req("GET", `/v1/plans/${p.planId}/revoked`)).json().revoked).toBe(true);
    expect((await req("GET", `/v1/plans/${p.planId}/signed`, undefined, { authorization: `Bearer ${hand.accessToken}` })).statusCode).toBe(410);
    expect((await req("POST", `/v1/jobs/${j.id}/results`, run(p.planId), { authorization: `Bearer ${hand.jobToken}` })).statusCode).toBe(401);
    expect((await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).statusCode).toBe(409);
    expect((await req("POST", `/v1/approve/${j.token}/revoke`)).statusCode).toBe(409);
    const [row] = await sql`select handoff_code from plans where id = ${p.planId}`; expect(row.handoff_code).toBeNull();

    const pdf = await req("GET", `/v1/tech/jobs/${j.id}/report.pdf`, undefined, h);
    expect(pdf.statusCode).toBe(200); expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    const audit = (await sql`select action from audit_log where target = ${"job:" + j.id}`).map((r) => r.action);
    expect(audit).toEqual(expect.arrayContaining(["job.create", "job.approve", "job.handed_over"]));
  });

  it("the customer can revoke an approved job; the code then stops working", async () => {
    const h = await tech(); const j = await job(h);
    await req("POST", `/v1/approve/${j.token}`, { decision: "approve", name: "Sara" });
    const p = (await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).json();
    expect((await req("POST", `/v1/approve/${j.token}/revoke`)).json().status).toBe("revoked");
    expect((await req("GET", `/v1/handoff/${p.handoffCode}`)).statusCode).toBe(404);
    expect((await req("GET", `/v1/tech/jobs/${j.id}`, undefined, h)).json()).toMatchObject({ status: "revoked", revokedBy: "customer" });
  });

  it("refuses a plan when the catalogue changed after approval", async () => {
    const h = await tech(); const j = await job(h, [a1.packageId]);
    await req("POST", `/v1/approve/${j.token}`, { decision: "approve", name: "Sara" });
    await sql`update tech_jobs set approved_items = jsonb_set(approved_items, '{0,version}', '"0.9"') where id = ${j.id}`;
    const r = await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h);
    expect(r.statusCode).toBe(409); expect(r.json().message).toMatch(/catalogue changed/);
  });

  it("declines, expiry, other technicians and bad tokens", async () => {
    const h = await tech(); const j = await job(h);
    expect((await req("POST", `/v1/approve/${j.token}`, { decision: "decline", name: "Sara" })).json().status).toBe("declined");
    const other = await tech();
    expect((await req("GET", `/v1/tech/jobs/${j.id}`, undefined, other)).statusCode).toBe(404);
    expect((await req("GET", `/v1/approve/${"x".repeat(43)}`)).statusCode).toBe(404);
    const k = await job(h);
    await sql`update tech_jobs set approval_expires_at = now() - interval '1 minute' where id = ${k.id}`;
    expect((await req("GET", `/v1/approve/${k.token}`)).json().status).toBe("expired");
    expect((await req("POST", `/v1/approve/${k.token}`, { decision: "approve", name: "Sara" })).statusCode).toBe(409);
  });
});

describe("security review fixes", () => {
  it("the job id is not a key to the job's plan through the public plans endpoint", async () => {
    const h = await tech(); const j = await job(h);
    await req("POST", `/v1/approve/${j.token}`, { decision: "approve", name: "Sara" });
    const p1 = (await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).json();
    const pub = await req("POST", "/v1/plans", { clientRequestId: j.id, packageIds: [a1.packageId, a2.packageId] });
    expect(pub.json().planId).not.toBe(p1.planId);
    const p2 = (await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).json();
    expect(p2.planId).toBe(p1.planId); expect(p2.accessToken).not.toBe(p1.accessToken);
    await req("POST", `/v1/tech/jobs/${j.id}/revoke`, {}, h);
    expect((await req("POST", `/v1/tech/jobs/${j.id}/plan`, {}, h)).statusCode).toBe(409);
  });
});
