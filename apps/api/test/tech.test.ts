import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { DB_URL, addApp, testKeys } from "./helpers.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-tech-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000"; process.env.MAIL_DEV_OUTBOX = "true";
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

describe("technician logo", () => {
  const png = (w: number, h: number) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "ascii"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b.toString("base64"); };
  it("accepts small PNGs only, serves them inertly to the technician and the customer, and can be removed", async () => {
    const h = await tech();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>').toString("base64");
    expect((await req("PUT", "/v1/tech/profile/logo", { data: svg }, h)).statusCode).toBe(422);
    expect((await req("PUT", "/v1/tech/profile/logo", { data: png(4000, 10) }, h)).statusCode).toBe(422);
    expect((await req("PUT", "/v1/tech/profile/logo", { data: Buffer.alloc(41 * 1024, 1).toString("base64") }, h)).statusCode).toBe(422);
    expect((await req("PUT", "/v1/tech/profile/logo", { data: png(200, 60) }, h)).json()).toMatchObject({ type: "image/png", width: 200, height: 60 });
    const prof = (await req("GET", "/v1/tech/profile", undefined, h)).json();
    expect(prof.hasLogo).toBe(true); expect(prof.logoData).toBeUndefined();
    const own = await req("GET", "/v1/tech/profile/logo", undefined, h);
    expect(own.headers["content-type"]).toBe("image/png"); expect(own.headers["x-content-type-options"]).toBe("nosniff");
    expect(String(own.headers["content-security-policy"])).toContain("sandbox");
    const j = await job(h);
    expect((await req("GET", `/v1/approve/${j.token}`)).json().business.hasLogo).toBe(true);
    expect((await req("GET", `/v1/approve/${j.token}/logo`)).statusCode).toBe(200);
    expect((await req("GET", `/v1/approve/${"x".repeat(43)}/logo`)).statusCode).toBe(404);
    expect((await req("DELETE", "/v1/tech/profile/logo", undefined, h)).statusCode).toBe(200);
    expect((await req("GET", `/v1/approve/${j.token}/logo`)).statusCode).toBe(404);
  });
});

describe("technician logo in the PDF report", () => {
  it("embeds a real PNG and still renders when the logo can't be decoded", async () => {
    const h = await tech();
    const real = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    expect((await req("PUT", "/v1/tech/profile/logo", { data: real }, h)).statusCode).toBe(200);
    const j = await job(h);
    const pdf = await req("GET", `/v1/tech/jobs/${j.id}/report.pdf`, undefined, h);
    expect(pdf.statusCode).toBe(200); expect(pdf.rawPayload.toString("latin1")).toContain("/Subtype /Image");
    const broken = Buffer.alloc(40); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(broken); broken.write("IHDR", 12, "ascii"); broken.writeUInt32BE(8, 16); broken.writeUInt32BE(8, 20);
    await req("PUT", "/v1/tech/profile/logo", { data: broken.toString("base64") }, h);
    expect((await req("GET", `/v1/tech/jobs/${j.id}/report.pdf`, undefined, h)).statusCode).toBe(200);
  });
});
