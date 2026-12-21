import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { DB_URL, addApp, testKeys } from "./helpers.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-accounts-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000";
testKeys();
let app: any, sql: postgres.Sql;
let a1: Awaited<ReturnType<typeof addApp>>, a2: Awaited<ReturnType<typeof addApp>>, wd: Awaited<ReturnType<typeof addApp>>;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const req = (method: string, url: string, payload?: unknown, cookie = "") => inject({ method, url, payload, headers: cookie ? { cookie } : {} });
const srcId = (slug: string) => "Test." + slug.replace(/-/g, "");
const PW = "correct horse battery staple";
async function signup() {
  const email = `u-${randomUUID().slice(0, 8)}@t.local`;
  const r = await req("POST", "/v1/account/register", { email, password: PW });
  expect(r.statusCode).toBe(201);
  return { email, cookie: String(r.headers["set-cookie"]).split(";")[0] };
}

beforeAll(async () => {
  sql = postgres(DB_URL, { onnotice: () => {} });
  a1 = await addApp(sql, "Col Alpha", "approved"); a2 = await addApp(sql, "Col Beta", "approved"); wd = await addApp(sql, "Col Gone", "withdrawn");
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await sql?.end(); });

describe("accounts", () => {
  it("register, me, logout, login; weak passwords and duplicates refused", async () => {
    expect((await req("POST", "/v1/account/register", { email: "x@t.local", password: "short" })).statusCode).toBe(400);
    const { email, cookie } = await signup();
    expect((await req("POST", "/v1/account/register", { email, password: PW })).statusCode).toBe(409);
    expect((await req("GET", "/v1/account/me", undefined, cookie)).json().email).toBe(email);
    expect((await req("POST", "/v1/account/logout", {}, cookie)).statusCode).toBe(200);
    expect((await req("GET", "/v1/account/me", undefined, cookie)).statusCode).toBe(401);
    expect((await req("POST", "/v1/account/login", { email, password: "wrong password!!" })).statusCode).toBe(401);
    expect((await req("POST", "/v1/account/login", { email: email.toUpperCase(), password: PW })).statusCode).toBe(200);
    const [row] = await sql`select pw_hash from accounts where email = ${email}`;
    expect(row.pw_hash).toMatch(/^\$argon2id\$/);
  });
  it("collections need a session", async () => expect((await req("GET", "/v1/collections")).statusCode).toBe(401));
});

describe("collections", () => {
  it("versioned revisions, diff, no-op saves, immutable rows", async () => {
    const { cookie } = await signup();
    const c = await req("POST", "/v1/collections", { name: "Home PC", packageIds: [a1.packageId, a1.packageId] }, cookie);
    expect(c.statusCode).toBe(201); expect(c.json()).toMatchObject({ rev: 1, packageIds: [a1.packageId] });
    const id = c.json().id;
    const r2 = await req("POST", `/v1/collections/${id}/revisions`, { packageIds: [a1.packageId, a2.packageId, wd.packageId], note: "add beta" }, cookie);
    expect(r2.json()).toMatchObject({ rev: 2, unchanged: false });
    expect((await req("POST", `/v1/collections/${id}/revisions`, { packageIds: [wd.packageId, a2.packageId, a1.packageId] }, cookie)).json()).toMatchObject({ rev: 2, unchanged: true });
    expect((await req("POST", `/v1/collections/${id}/revisions`, { packageIds: [randomUUID()] }, cookie)).statusCode).toBe(422);
    const d = (await req("GET", `/v1/collections/${id}/diff?from=1`, undefined, cookie)).json();
    expect(d.added.sort()).toEqual([a2.packageId, wd.packageId].sort()); expect(d.removed).toEqual([]);
    const full = (await req("GET", `/v1/collections/${id}`, undefined, cookie)).json();
    expect(full.revisions.map((r: any) => r.rev)).toEqual([2, 1]);
    await expect(sql`update collection_revisions set note = 'x' where collection_id = ${id}`).rejects.toThrow(/immutable/);
    const list = (await req("GET", "/v1/collections", undefined, cookie)).json();
    expect(list[0]).toMatchObject({ id, rev: 2, count: 3 });
  });

  it("compare against a PC and plan only installable apps", async () => {
    const { cookie } = await signup();
    const id = (await req("POST", "/v1/collections", { name: "Work", packageIds: [a1.packageId, a2.packageId, wd.packageId] }, cookie)).json().id;
    const cmp = (await req("POST", `/v1/collections/${id}/compare`, { items: [{ sourceId: srcId(a1.slug), version: "1.0" }] }, cookie)).json();
    const by = Object.fromEntries(cmp.items.map((i: any) => [i.packageId, i.status]));
    expect(by).toEqual({ [a1.packageId]: "update_available", [a2.packageId]: "missing", [wd.packageId]: "unavailable" });
    const p = await req("POST", `/v1/collections/${id}/plan`, {}, cookie);
    expect(p.statusCode).toBe(201); expect(p.json().skipped).toEqual([wd.packageId]); expect(p.json().handoffCode).toMatch(/^[A-Z0-9]{8}$/);
  });

  it("migration import maps an inventory to approved catalogue apps", async () => {
    const { cookie } = await signup();
    const r = await req("POST", "/v1/collections/import", { name: "Old laptop", items: [
      { sourceId: srcId(a1.slug), version: "1.0" }, { sourceId: srcId(wd.slug), version: "1" }, { sourceId: "Not.InCatalogue", version: "2" }] }, cookie);
    expect(r.statusCode).toBe(201); expect(r.json()).toMatchObject({ matched: 1, unmatched: 2, packageIds: [a1.packageId] });
    expect((await req("POST", "/v1/collections/import", { name: "x", items: [{ sourceId: "Nope.Nope", version: "1" }] }, cookie)).statusCode).toBe(422);
  });

  it("another account cannot see or change a collection", async () => {
    const owner = await signup(), other = await signup();
    const id = (await req("POST", "/v1/collections", { name: "Mine", packageIds: [a1.packageId] }, owner.cookie)).json().id;
    for (const [m, u, b] of [["GET", `/v1/collections/${id}`], ["DELETE", `/v1/collections/${id}`], ["PATCH", `/v1/collections/${id}`, { name: "x" }],
      ["POST", `/v1/collections/${id}/revisions`, { packageIds: [a2.packageId] }], ["POST", `/v1/collections/${id}/plan`, {}]] as const)
      expect((await req(m, u, b, other.cookie)).statusCode).toBe(404);
    expect((await req("GET", "/v1/collections", undefined, other.cookie)).json()).toEqual([]);
  });

  it("account deletion removes sessions, collections and revisions", async () => {
    const { email, cookie } = await signup();
    const id = (await req("POST", "/v1/collections", { name: "Temp", packageIds: [a1.packageId] }, cookie)).json().id;
    expect((await req("POST", "/v1/account/delete", { password: "wrong password!!" }, cookie)).statusCode).toBe(401);
    expect((await req("POST", "/v1/account/delete", { password: PW }, cookie)).statusCode).toBe(200);
    expect((await sql`select 1 from accounts where email = ${email}`).length).toBe(0);
    expect((await sql`select 1 from collections where id = ${id}`).length).toBe(0);
    expect((await sql`select 1 from collection_revisions where collection_id = ${id}`).length).toBe(0);
    expect((await req("GET", "/v1/account/me", undefined, cookie)).statusCode).toBe(401);
    const [a] = await sql`select data, target from audit_log where action = 'account.delete' order by at desc limit 1`;
    expect(JSON.stringify(a)).not.toContain(email);
  });
});
