import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { DB_URL, addApp, testKeys } from "./helpers.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-fleet-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000"; process.env.MAIL_DEV_OUTBOX = "true";
testKeys();
let app: any, sql: postgres.Sql;
let a1: Awaited<ReturnType<typeof addApp>>, a2: Awaited<ReturnType<typeof addApp>>;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const req = (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => inject({ method, url, payload, headers });
const srcId = (slug: string) => "Test." + slug.replace(/-/g, "");
async function user() {
  const email = `f-${randomUUID().slice(0, 8)}@t.local`;
  const r = await req("POST", "/v1/account/register", { email, password: "correct horse battery staple" });
  await sql`update accounts set email_verified_at = now() where email = ${email}`;
  return { email, h: { cookie: String(r.headers["set-cookie"]).split(";")[0] } };
}
async function org(h: Record<string, string>) { return (await req("POST", "/v1/orgs", { name: "Acme Fleet" }, h)).json().id as string; }
async function enroll(orgId: string, h: Record<string, string>, ring = "broad") {
  const t = (await req("POST", `/v1/orgs/${orgId}/enrollment`, { ring, maxUses: 10 }, h)).json().token;
  const e = await req("POST", "/v1/fleet/enroll", { token: t, label: `PC-${ring}` });
  expect(e.statusCode).toBe(201);
  return { id: e.json().deviceId as string, auth: { authorization: `Bearer ${e.json().deviceToken}` } };
}

beforeAll(async () => {
  sql = postgres(DB_URL, { onnotice: () => {} });
  a1 = await addApp(sql, "Fleet Alpha", "approved"); a2 = await addApp(sql, "Fleet Beta", "approved");
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await sql?.end(); });
afterEach(() => { delete process.env.FLEET_REMOTE_INSTALL; });

describe("org boundaries", () => {
  it("non-members get 404 on every org route; viewers can't administer", async () => {
    const owner = await user(), outsider = await user(), viewer = await user();
    const id = await org(owner.h);
    await req("POST", `/v1/orgs/${id}/members`, { email: viewer.email, role: "viewer" }, owner.h);
    for (const [m, u, b] of [["GET", ""], ["GET", "/members"], ["GET", "/devices"], ["GET", "/policies"], ["GET", "/rollout"], ["GET", "/billing"], ["GET", "/audit.csv"],
      ["POST", "/members", { email: outsider.email, role: "owner" }], ["POST", "/enrollment", {}], ["POST", "/policies", { packageIds: [a1.packageId] }],
      ["POST", "/remote-install", { enabled: false }], ["POST", "/billing/plan", { plan: "team" }]] as const)
      expect((await req(m, `/v1/orgs/${id}${u}`, b, outsider.h)).statusCode).toBe(404);
    expect((await req("GET", "/v1/orgs", undefined, outsider.h)).json()).toEqual([]);
    expect((await req("GET", `/v1/orgs/${id}/devices`, undefined, viewer.h)).statusCode).toBe(200);
    expect((await req("POST", `/v1/orgs/${id}/enrollment`, {}, viewer.h)).statusCode).toBe(403);
    expect((await req("POST", `/v1/orgs/${id}/members/${(await sql`select id from accounts where email = ${owner.email}`)[0].id}/remove`, {}, owner.h)).statusCode).toBe(409);
  });

  it("a device token only sees its own org", async () => {
    const o1 = await user(), o2 = await user();
    const id1 = await org(o1.h), id2 = await org(o2.h);
    const d1 = await enroll(id1, o1.h);
    await req("POST", `/v1/orgs/${id2}/policies`, { packageIds: [a2.packageId] }, o2.h);
    await req("POST", `/v1/orgs/${id2}/policies/1/approve`, {}, o2.h);
    const want = (await req("GET", "/v1/fleet/device/desired", undefined, d1.auth)).json();
    expect(want.items).toEqual([]); expect(want.orgName).toBe("Acme Fleet");
    expect((await req("GET", `/v1/orgs/${id1}/devices`, undefined, o2.h)).statusCode).toBe(404);
  });
});

describe("members", () => {
  it("only accounts with a confirmed email can be added", async () => {
    const o = await user(); const id = await org(o.h);
    const email = `nv-${randomUUID().slice(0, 8)}@t.local`;
    await req("POST", "/v1/account/register", { email, password: "correct horse battery staple" });
    expect((await req("POST", `/v1/orgs/${id}/members`, { email, role: "admin" }, o.h)).statusCode).toBe(409);
    await sql`update accounts set email_verified_at = now() where email = ${email}`;
    expect((await req("POST", `/v1/orgs/${id}/members`, { email, role: "admin" }, o.h)).statusCode).toBe(201);
  });
});

describe("enrollment, seats and retire", () => {
  it("free launch: billing off by default, so no seat limit and no billing routes", async () => {
    delete process.env.BILLING_ENABLED;
    const o = await user(); const id = await org(o.h);
    const t = (await req("POST", `/v1/orgs/${id}/enrollment`, { maxUses: 7 }, o.h)).json();
    for (let i = 0; i < 7; i++) expect((await req("POST", "/v1/fleet/enroll", { token: t.token, label: `PC${i}` })).statusCode).toBe(201);
    expect((await req("GET", `/v1/orgs/${id}`, undefined, o.h)).json()).toMatchObject({ billingEnabled: false });
    expect((await req("GET", `/v1/orgs/${id}/billing`, undefined, o.h)).statusCode).toBe(404);
    expect((await req("POST", `/v1/orgs/${id}/billing/plan`, { plan: "team" }, o.h)).statusCode).toBe(404);
  });

  it("enforces seat limits (test-mode billing), max uses, revoke and retire", async () => {
    process.env.BILLING_ENABLED = "true";
    const o = await user(); const id = await org(o.h);
    const t = (await req("POST", `/v1/orgs/${id}/enrollment`, { maxUses: 6 }, o.h)).json();
    for (let i = 0; i < 5; i++) expect((await req("POST", "/v1/fleet/enroll", { token: t.token, label: `PC${i}` })).statusCode).toBe(201);
    expect((await req("POST", "/v1/fleet/enroll", { token: t.token, label: "PC6" })).statusCode).toBe(409); // free plan: 5 seats
    const bill = (await req("GET", `/v1/orgs/${id}/billing`, undefined, o.h)).json();
    expect(bill).toMatchObject({ mode: "test", plan: "free", seats: 5, devices: 5 });
    expect((await req("POST", `/v1/orgs/${id}/billing/plan`, { plan: "team" }, o.h)).json()).toMatchObject({ plan: "team", mode: "test" });
    expect((await req("POST", "/v1/fleet/enroll", { token: t.token, label: "PC6" })).statusCode).toBe(201);
    expect((await req("POST", "/v1/fleet/enroll", { token: t.token, label: "PC7" })).statusCode).toBe(401); // max uses
    const t2 = (await req("POST", `/v1/orgs/${id}/enrollment`, {}, o.h)).json();
    await req("POST", `/v1/orgs/${id}/enrollment/${t2.id}/revoke`, {}, o.h);
    expect((await req("POST", "/v1/fleet/enroll", { token: t2.token, label: "X" })).statusCode).toBe(401);
    const d = await enroll(id, o.h);
    expect((await req("POST", `/v1/orgs/${id}/devices/${d.id}/retire`, {}, o.h)).statusCode).toBe(200);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, d.auth)).statusCode).toBe(401);
    delete process.env.BILLING_ENABLED;
  });
});

describe("policy approval and staged rollout", () => {
  it("second approver, pilot first, promote only when pilot is healthy", async () => {
    const owner = await user(), admin = await user();
    const id = await org(owner.h);
    await req("POST", `/v1/orgs/${id}/members`, { email: admin.email, role: "admin" }, owner.h);
    const pilot = await enroll(id, owner.h, "pilot"), broad = await enroll(id, owner.h, "broad");
    // rev 1 approved by the other admin
    await req("POST", `/v1/orgs/${id}/policies`, { packageIds: [a1.packageId] }, owner.h);
    expect((await req("POST", `/v1/orgs/${id}/policies/1/approve`, {}, owner.h)).statusCode).toBe(403);
    expect((await req("POST", `/v1/orgs/${id}/policies/1/approve`, {}, admin.h)).json()).toMatchObject({ approved: true, selfApproved: false });
    expect((await req("GET", "/v1/fleet/device/desired", undefined, pilot.auth)).json().policyRev).toBe(1);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, broad.auth)).json().policyRev).toBeNull();
    // pilot not reported yet -> refuse; then failing -> refuse; then healthy -> promote
    expect((await req("POST", `/v1/orgs/${id}/rollout/promote`, {}, owner.h)).statusCode).toBe(409);
    const bad = { runId: "r", planId: randomUUID(), startedAt: new Date().toISOString(), finishedAt: null, items: [{ packageId: a1.packageId, sourceId: srcId(a1.slug), state: "failed", detectedVersion: null, exitCode: 1, reason: "x", evidence: "live", at: new Date().toISOString() }] };
    await req("POST", "/v1/fleet/device/report", { inventory: [], results: bad }, pilot.auth);
    expect((await req("POST", `/v1/orgs/${id}/rollout/promote`, {}, owner.h)).statusCode).toBe(409);
    const good = { ...bad, items: [{ ...bad.items[0], state: "installed", detectedVersion: "1.2.3", exitCode: 0 }] };
    await req("POST", "/v1/fleet/device/report", { inventory: [{ sourceId: srcId(a1.slug), version: "1.2.3" }], results: good }, pilot.auth);
    const r = (await req("GET", `/v1/orgs/${id}/rollout`, undefined, owner.h)).json();
    expect(r.pilot).toMatchObject({ devices: 1, reported: 1, compliant: 1, failed: 0 });
    expect((await req("POST", `/v1/orgs/${id}/rollout/promote`, {}, owner.h)).json().stage).toBe("broad");
    expect((await req("GET", "/v1/fleet/device/desired", undefined, broad.auth)).json().policyRev).toBe(1);
    // rev 2: broad stays on rev 1 while pilot gets rev 2; pause/resume
    await req("POST", `/v1/orgs/${id}/policies`, { packageIds: [a1.packageId, a2.packageId] }, admin.h);
    await req("POST", `/v1/orgs/${id}/policies/2/approve`, {}, owner.h);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, broad.auth)).json().policyRev).toBe(1);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, pilot.auth)).json().items).toHaveLength(2);
    expect((await req("POST", `/v1/orgs/${id}/rollout/pause`, {}, owner.h)).json().stage).toBe("paused");
    expect((await req("POST", `/v1/orgs/${id}/rollout/promote`, { force: true }, owner.h)).json().stage).toBe("broad");
    const devs = (await req("GET", `/v1/orgs/${id}/devices`, undefined, owner.h)).json();
    expect(devs.find((d: any) => d.id === pilot.id)).toMatchObject({ policyRev: 2, missing: 1, ok: 1, compliant: false });
  });

  it("a sole admin may self-approve, recorded as such", async () => {
    const o = await user(); const id = await org(o.h);
    await req("POST", `/v1/orgs/${id}/policies`, { packageIds: [a1.packageId] }, o.h);
    expect((await req("POST", `/v1/orgs/${id}/policies/1/approve`, {}, o.h)).json().selfApproved).toBe(true);
  });
});

describe("remote installs stay off until the security review", () => {
  it("cannot be enabled without the server flag; device plans are refused", async () => {
    const o = await user(); const id = await org(o.h);
    const d = await enroll(id, o.h, "pilot");
    await req("POST", `/v1/orgs/${id}/policies`, { packageIds: [a1.packageId] }, o.h);
    await req("POST", `/v1/orgs/${id}/policies/1/approve`, {}, o.h);
    expect((await req("POST", `/v1/orgs/${id}/remote-install`, { enabled: true }, o.h)).statusCode).toBe(409);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, d.auth)).json().remoteInstall).toBe(false);
    expect((await req("POST", "/v1/fleet/device/plan", {}, d.auth)).statusCode).toBe(403);
    process.env.FLEET_REMOTE_INSTALL = "true";
    expect((await req("POST", `/v1/orgs/${id}/remote-install`, { enabled: true }, o.h)).statusCode).toBe(200);
    const plan = await req("POST", "/v1/fleet/device/plan", {}, d.auth);
    expect(plan.statusCode).toBe(201); expect(plan.json().sig).toBeTruthy();
    delete process.env.FLEET_REMOTE_INSTALL;
    expect((await req("POST", "/v1/fleet/device/plan", {}, d.auth)).statusCode).toBe(403); // server switch wins over the org setting
  });
});

describe("audit export", () => {
  it("exports only this org's events, CSV-injection safe", async () => {
    const o = await user(); const id = await org(o.h);
    await req("POST", `/v1/orgs/${id}/enrollment`, {}, o.h);
    const other = await user(); const id2 = await org(other.h);
    await req("POST", `/v1/orgs/${id2}/enrollment`, {}, other.h);
    await enroll(id, o.h).then(() => 0);
    await sql`insert into audit_log (actor, action, target, data, org_id) values ('=cmd', 'test.inject', 'x', '{}', ${id})`;
    const r = await req("GET", `/v1/orgs/${id}/audit.csv`, undefined, o.h);
    expect(r.headers["content-type"]).toMatch(/text\/csv/);
    expect(r.body).toContain("org.create"); expect(r.body).toContain("device.enroll");
    expect(r.body).not.toContain(id2);
    expect(r.body).toContain(`"'=cmd"`);
  });
});

describe("account and org deletion", () => {
  it("a sole owner must delete the org first; deleting it kills device tokens", async () => {
    const o = await user(); const id = await org(o.h);
    const d = await enroll(id, o.h);
    expect((await req("POST", "/v1/account/delete", { password: "correct horse battery staple" }, o.h)).statusCode).toBe(409);
    expect((await req("POST", `/v1/orgs/${id}/delete`, {}, o.h)).statusCode).toBe(200);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, d.auth)).statusCode).toBe(401);
    expect((await req("POST", "/v1/account/delete", { password: "correct horse battery staple" }, o.h)).statusCode).toBe(200);
  });
});

describe("security review fixes", () => {
  it("an admin cannot demote an owner, and the last owner cannot be demoted", async () => {
    const o = await user(), adm = await user(), o2 = await user(); const id = await org(o.h);
    expect((await req("POST", `/v1/orgs/${id}/members`, { email: adm.email, role: "admin" }, o.h)).statusCode).toBe(201);
    expect((await req("POST", `/v1/orgs/${id}/members`, { email: o2.email, role: "owner" }, o.h)).statusCode).toBe(201);
    expect((await req("POST", `/v1/orgs/${id}/members`, { email: o2.email, role: "viewer" }, adm.h)).statusCode).toBe(403);
    expect((await req("POST", `/v1/orgs/${id}/members`, { email: o.email, role: "admin" }, adm.h)).statusCode).toBe(403);
    expect((await req("POST", `/v1/orgs/${id}/members`, { email: o2.email, role: "admin" }, o.h)).statusCode).toBe(201); // owner may
    expect((await req("POST", `/v1/orgs/${id}/members`, { email: o.email, role: "admin" }, o.h)).statusCode).toBe(409); // last owner
  });

  it("pausing a rollout stops remote installs; device plans carry no handoff code", async () => {
    process.env.FLEET_REMOTE_INSTALL = "true";
    const o = await user(); const id = await org(o.h);
    const d = await enroll(id, o.h, "pilot");
    await req("POST", `/v1/orgs/${id}/policies`, { packageIds: [a1.packageId] }, o.h);
    expect((await req("POST", `/v1/orgs/${id}/policies/abc/approve`, {}, o.h)).statusCode).toBe(404);
    await req("POST", `/v1/orgs/${id}/policies/1/approve`, {}, o.h);
    await req("POST", `/v1/orgs/${id}/remote-install`, { enabled: true }, o.h);
    const plan = await req("POST", "/v1/fleet/device/plan", {}, d.auth);
    expect(plan.statusCode).toBe(201);
    const planId = JSON.parse(Buffer.from(plan.json().payload, "base64").toString()).planId;
    expect((await sql`select handoff_code from plans where id = ${planId}`)[0].handoff_code).toBeNull();
    expect((await req("POST", `/v1/orgs/${id}/rollout/pause`, {}, o.h)).statusCode).toBe(200);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, d.auth)).json().remoteInstall).toBe(false);
    expect((await req("POST", "/v1/fleet/device/plan", {}, d.auth)).statusCode).toBe(403);
    await req("POST", `/v1/orgs/${id}/rollout/resume`, {}, o.h);
    expect((await req("POST", "/v1/fleet/device/plan", {}, d.auth)).statusCode).toBe(201);
  });
});

describe("device token rotation", () => {
  it("the old token works until the new one is used; a lost answer never locks the device out", async () => {
    const o = await user(); const id = await org(o.h);
    const d = await enroll(id, o.h);
    const rot = async (auth: Record<string, string>) => (await req("POST", "/v1/fleet/device/rotate", {}, auth)).json().deviceToken as string;
    const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
    const t1 = await rot(d.auth);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, d.auth)).statusCode).toBe(200); // old still valid (answer may be lost)
    const t2 = await rot(d.auth); // retry with the old token replaces the unused t1
    expect((await req("GET", "/v1/fleet/device/desired", undefined, bearer(t1))).statusCode).toBe(401);
    expect((await req("GET", "/v1/fleet/device/desired", undefined, bearer(t2))).statusCode).toBe(200); // first use of the new token...
    expect((await req("GET", "/v1/fleet/device/desired", undefined, d.auth)).statusCode).toBe(401); // ...retires the old one
    await req("POST", `/v1/orgs/${id}/devices/${d.id}/retire`, {}, o.h);
    expect((await req("POST", "/v1/fleet/device/rotate", {}, bearer(t2))).statusCode).toBe(401);
  });
});

describe("org notifications", () => {
  it("emails other owners and admins about new admins, policies awaiting approval, approvals and remote installs", async () => {
    process.env.FLEET_REMOTE_INSTALL = "true";
    const o = await user(), adm = await user(); const id = await org(o.h);
    const box = async (email: string) => ((await req("GET", `/v1/account/dev-outbox?to=${encodeURIComponent(email)}`)).json() as { subject: string }[]).map((m) => m.subject);
    await req("POST", `/v1/orgs/${id}/members`, { email: adm.email, role: "admin" }, o.h);
    expect((await box(adm.email)).some((s) => s.includes("You now have the admin role"))).toBe(true);
    await req("POST", `/v1/orgs/${id}/policies`, { packageIds: [a1.packageId] }, adm.h);
    expect((await box(o.email)).some((s) => s.includes("Policy revision 1 needs approval"))).toBe(true);
    await req("POST", `/v1/orgs/${id}/policies/1/approve`, {}, o.h);
    expect((await box(adm.email)).some((s) => s.includes("Policy revision 1 approved"))).toBe(true);
    await req("POST", `/v1/orgs/${id}/remote-install`, { enabled: true }, o.h);
    expect((await box(adm.email)).some((s) => s.includes("Remote installs turned on"))).toBe(true);
    expect((await box(o.email)).some((s) => s.includes("Remote installs"))).toBe(false); // not to the person who did it
  });
});
