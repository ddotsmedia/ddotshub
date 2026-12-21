import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID, createPublicKey, verify } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import postgres from "postgres";
import argon2 from "argon2";
import { PlanPayload, SignedPlan } from "@ddotshub/contracts";
import { DB_URL, addApp, testKeys } from "./helpers.js";

const LOG = `/tmp/ddh-api-test-${process.pid}.log`;
process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = LOG; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000";
const pub = testKeys();
let app: any, sql: postgres.Sql;
let ok1: Awaited<ReturnType<typeof addApp>>, ok2: Awaited<ReturnType<typeof addApp>>, cand: Awaited<ReturnType<typeof addApp>>, wd: Awaited<ReturnType<typeof addApp>>, exp: Awaited<ReturnType<typeof addApp>>;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => inject({ method: "POST", url, payload, headers });
const get = (url: string, headers: Record<string, string> = {}) => inject({ method: "GET", url, headers });

beforeAll(async () => {
  sql = postgres(DB_URL, { onnotice: () => {} });
  ok1 = await addApp(sql, "Alpha Zip", "approved"); ok2 = await addApp(sql, "Beta Player", "approved");
  cand = await addApp(sql, "Gamma Candidate", "candidate"); wd = await addApp(sql, "Delta Withdrawn", "withdrawn");
  exp = await addApp(sql, "Epsilon Expired", "approved", { expiresAt: new Date(Date.now() - 1000) });
  const pw = await argon2.hash("correct horse battery", { type: argon2.argon2id });
  for (const [email, role] of [["admin@t.local", "admin"], ["rev@t.local", "reviewer"]])
    await sql`insert into users (email, pw_hash, role) values (${email}, ${pw}, ${role}::role) on conflict (email) do update set pw_hash = excluded.pw_hash`;
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await sql?.end(); });

describe("health + catalogue", () => {
  it("healthz/readyz", async () => { expect((await get("/healthz")).statusCode).toBe(200); expect((await get("/readyz")).statusCode).toBe(200); });
  it("search matches name, alias and publisher; hides candidates", async () => {
    const byName = (await get("/v1/apps?q=alpha")).json(); expect(byName.items.some((i: any) => i.packageId === ok1.packageId)).toBe(true);
    const byAlias = (await get("/v1/apps?q=alias-beta")).json(); expect(byAlias.items.some((i: any) => i.packageId === ok2.packageId)).toBe(true);
    const byPub = (await get("/v1/apps?q=Alpha%20Zip%20Inc")).json(); expect(byPub.items.length).toBeGreaterThan(0);
    const all = (await get("/v1/apps?limit=100")).json(); expect(all.items.some((i: any) => i.packageId === cand.packageId)).toBe(false);
    const w = all.items.find((i: any) => i.packageId === wd.packageId); expect(w?.installable).toBe(false);
  });
  it("cursor pagination", async () => {
    const p1 = (await get("/v1/apps?limit=1")).json(); expect(p1.items).toHaveLength(1); expect(p1.nextCursor).toBeTruthy();
    const p2 = (await get(`/v1/apps?limit=1&cursor=${p1.nextCursor}`)).json(); expect(p2.items[0].id).not.toBe(p1.items[0].id);
  });
  it("detail 404s for candidate-only apps", async () => { expect((await get(`/v1/apps/${cand.slug}`)).statusCode).toBe(404); expect((await get(`/v1/apps/${ok1.slug}`)).json().installable).toBe(true); });
});

describe("plans", () => {
  it("creates a signed plan; identical repeat returns same plan id", async () => {
    const body = { clientRequestId: randomUUID(), packageIds: [ok1.packageId, ok2.packageId, ok1.packageId] };
    const a = await post("/v1/plans", body); expect(a.statusCode).toBe(201);
    const b = await post("/v1/plans", { ...body, packageIds: [ok2.packageId, ok1.packageId] }); expect(b.statusCode).toBe(201);
    expect(b.json().planId).toBe(a.json().planId);
    expect(b.json().accessToken).not.toBe(a.json().accessToken);
    const s = await get(`/v1/plans/${a.json().planId}/signed`, { authorization: `Bearer ${b.json().accessToken}` });
    expect(s.statusCode).toBe(200);
    const sp = SignedPlan.parse(s.json());
    expect(verify("sha256", Buffer.from(sp.payload, "base64"), { key: createPublicKey(pub), dsaEncoding: "ieee-p1363" }, Buffer.from(sp.sig, "base64"))).toBe(true);
    const payload = PlanPayload.parse(JSON.parse(Buffer.from(sp.payload, "base64").toString()));
    expect(payload.items).toHaveLength(2); // duplicate merged
    expect(payload.items.every((i) => i.variant.approval === "approved")).toBe(true);
  });
  it("reusing clientRequestId with a different body -> 409", async () => {
    const id = randomUUID();
    expect((await post("/v1/plans", { clientRequestId: id, packageIds: [ok1.packageId] })).statusCode).toBe(201);
    expect((await post("/v1/plans", { clientRequestId: id, packageIds: [ok2.packageId] })).statusCode).toBe(409);
  });
  it("unknown, candidate, withdrawn and expired ids -> 422 listing each", async () => {
    const r = await post("/v1/plans", { clientRequestId: randomUUID(), packageIds: [ok1.packageId, randomUUID(), cand.packageId, wd.packageId, exp.packageId] });
    expect(r.statusCode).toBe(422);
    expect(r.json().rejected).toHaveLength(4);
  });
  it("invalid body -> 400", async () => { expect((await post("/v1/plans", { clientRequestId: "x", packageIds: [] })).statusCode).toBe(400); });
  it("requires a valid, unexpired bearer token", async () => {
    const c = (await post("/v1/plans", { clientRequestId: randomUUID(), packageIds: [ok1.packageId] })).json();
    expect((await get(`/v1/plans/${c.planId}`)).statusCode).toBe(401);
    expect((await get(`/v1/plans/${c.planId}`, { authorization: "Bearer nope" })).statusCode).toBe(401);
    expect((await get(`/v1/plans/${c.planId}`, { authorization: `Bearer ${c.accessToken}` })).statusCode).toBe(200);
    await sql`update plans set token_expires_at = now() - interval '1 minute' where id = ${c.planId}`;
    expect((await get(`/v1/plans/${c.planId}`, { authorization: `Bearer ${c.accessToken}` })).statusCode).toBe(401);
  });
  it("handoff code works exactly once and rotates the token", async () => {
    const c = (await post("/v1/plans", { clientRequestId: randomUUID(), packageIds: [ok2.packageId] })).json();
    expect(c.handoffCode).toMatch(/^[2-9A-HJKMNP-TV-Z]{8}$/);
    const h = await get(`/v1/handoff/${c.handoffCode.slice(0, 4)}-${c.handoffCode.slice(4).toLowerCase()}`);
    if (h.statusCode !== 200) console.log("HANDOFF", h.body); expect(h.statusCode).toBe(200); expect(h.json().planId).toBe(c.planId);
    expect((await get(`/v1/handoff/${c.handoffCode}`)).statusCode).toBe(404);
    expect((await get(`/v1/plans/${c.planId}/signed`, { authorization: `Bearer ${h.json().accessToken}` })).statusCode).toBe(200);
  });
  it("release status reports withdrawal and expiry", async () => {
    const s = (await get(`/v1/releases/status?ids=${ok1.variantId},${wd.variantId},${exp.variantId},${randomUUID()}`)).json();
    expect(s.map((x: any) => x.approval)).toEqual(["approved", "withdrawn", "expired", "unknown"]);
  });
});

describe("admin RBAC", () => {
  const login = async (email: string) => {
    const r = await post("/v1/admin/login", { email, password: "correct horse battery" });
    expect(r.statusCode).toBe(200);
    return { cookie: String(r.headers["set-cookie"]).split(";")[0] };
  };
  it("rejects bad credentials and anonymous access", async () => {
    expect((await post("/v1/admin/login", { email: "admin@t.local", password: "wrong" })).statusCode).toBe(401);
    expect((await get("/v1/admin/candidates")).statusCode).toBe(401);
  });
  it("reviewer can read and add evidence but cannot approve", async () => {
    const h = await login("rev@t.local");
    expect((await get("/v1/admin/candidates", h)).statusCode).toBe(200);
    expect((await post(`/v1/admin/variants/${cand.variantId}/evidence`, { evidence: [{ type: "sandbox-run", result: "installed" }] }, h)).statusCode).toBe(200);
    expect((await post(`/v1/admin/variants/${cand.variantId}/approve`, { evidence: [{ type: "x" }] }, h)).statusCode).toBe(403);
  });
  it("admin approve requires evidence; withdraw/restore; all audited", async () => {
    const h = await login("admin@t.local");
    expect((await post(`/v1/admin/variants/${cand.variantId}/approve`, { evidence: [] }, h)).statusCode).toBe(400);
    expect((await post(`/v1/admin/variants/${cand.variantId}/approve`, { evidence: [{ type: "sandbox-run", report: "r.json" }] }, h)).statusCode).toBe(200);
    expect((await post(`/v1/admin/variants/${cand.variantId}/withdraw`, { reason: "bad hash" }, h)).statusCode).toBe(200);
    expect((await post("/v1/plans", { clientRequestId: randomUUID(), packageIds: [cand.packageId] })).statusCode).toBe(422);
    expect((await post(`/v1/admin/variants/${cand.variantId}/restore`, {}, h)).statusCode).toBe(400);
    expect((await post(`/v1/admin/variants/${cand.variantId}/restore`, { evidence: [{ type: "sandbox-run" }] }, h)).statusCode).toBe(200);
    const audit = (await get("/v1/admin/audit", h)).json().map((a: any) => a.action);
    expect(audit).toEqual(expect.arrayContaining(["variant.approve", "variant.withdraw", "variant.restore", "variant.evidence", "admin.login"]));
    await expect(sql`delete from audit_log`).rejects.toThrow(/append-only|immutable/);
    await expect(sql`update releases set version = 'x' where id = ${ok1.releaseId}`).rejects.toThrow(/immutable/);
  });
});

describe("rate limit + log hygiene", () => {
  it("limits POST /v1/plans per IP", async () => {
    const { createApp } = await import("../dist/src/app.js");
    process.env.RATE_LIMIT_MAX = "3";
    const small = await createApp(); await small.init(); const f = small.getHttpAdapter().getInstance(); await f.ready();
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await f.inject({ method: "POST", url: "/v1/plans", payload: { clientRequestId: randomUUID(), packageIds: [ok1.packageId] } })).statusCode);
    expect(codes.filter((c) => c === 429).length).toBe(2);
    expect((await f.inject({ method: "GET", url: "/v1/apps" })).statusCode).toBe(200);
    await small.close();
  });
  it("captured logs contain no tokens, cookies or profile paths", () => {
    const out = execFileSync("node", ["dist/scripts/logscan.js", LOG], { encoding: "utf8" });
    expect(out).toMatch(/0 hit/);
    expect(readFileSync(LOG, "utf8").length).toBeGreaterThan(0);
    if (!process.env.KEEP_LOG) rmSync(LOG, { force: true });
  });
});
