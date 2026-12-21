import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPublicKey, randomUUID, verify } from "node:crypto";
import postgres from "postgres";
import argon2 from "argon2";
import { ClientReleasePayload, SignedPlan, UpdateCheckRes } from "@ddotshub/contracts";
import { DB_URL, addApp, testKeys } from "./helpers.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-updates-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000";
const pub = testKeys();
let app: any, sql: postgres.Sql;
let ok: Awaited<ReturnType<typeof addApp>>, cand: Awaited<ReturnType<typeof addApp>>, wd: Awaited<ReturnType<typeof addApp>>;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) => inject({ method: "POST", url, payload, headers });
const get = (url: string, headers: Record<string, string> = {}) => inject({ method: "GET", url, headers });
const srcId = (slug: string) => "Test." + slug.replace(/-/g, "");
const login = async (email: string) => ({ cookie: String((await post("/v1/admin/login", { email, password: "correct horse battery" })).headers["set-cookie"]).split(";")[0] });

beforeAll(async () => {
  sql = postgres(DB_URL, { onnotice: () => {} });
  ok = await addApp(sql, "Upd Alpha", "approved"); cand = await addApp(sql, "Upd Cand", "candidate"); wd = await addApp(sql, "Upd Withdrawn", "withdrawn");
  const pw = await argon2.hash("correct horse battery", { type: argon2.argon2id });
  for (const [email, role] of [["upd-admin@t.local", "admin"], ["upd-rev@t.local", "reviewer"]])
    await sql`insert into users (email, pw_hash, role) values (${email}, ${pw}, ${role}::role) on conflict (email) do update set pw_hash = excluded.pw_hash`;
  await sql`delete from client_releases`; // the only test file that publishes client releases
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await sql?.end(); });

describe("update checks", () => {
  it("offers only approved newer releases and never a downgrade", async () => {
    const r = await post("/v1/updates/check", { items: [
      { sourceId: srcId(ok.slug).toUpperCase(), version: "1.0.0" }, // case-insensitive match
      { sourceId: srcId(cand.slug), version: "0.1" }, { sourceId: srcId(wd.slug), version: "0.1" },
      { sourceId: "Unknown.App", version: "1" } ] });
    expect(r.statusCode).toBe(200);
    const res = UpdateCheckRes.parse(r.json());
    expect(res.items[0]).toMatchObject({ status: "update_available", packageId: ok.packageId, approvedVersion: "1.2.3", installedVersion: "1.0.0" });
    for (const s of [srcId(cand.slug), srcId(wd.slug), "Unknown.App"]) expect(res.items.find((i) => i.sourceId === s)?.status).toBe("not_in_catalogue");
    const cur = (await post("/v1/updates/check", { items: [{ sourceId: srcId(ok.slug), version: "1.2.3" }] })).json();
    expect(cur.items[0].status).toBe("current");
    const newer = (await post("/v1/updates/check", { items: [{ sourceId: srcId(ok.slug), version: "1.10.0" }] })).json();
    expect(newer.items[0].status).toBe("newer_installed");
  });
  it("rejects paths and empty lists", async () => {
    expect((await post("/v1/updates/check", { items: [] })).statusCode).toBe(400);
    expect((await post("/v1/updates/check", { items: [{ sourceId: "C:\\Users\\x\\a.exe", version: "1" }] })).statusCode).toBe(400);
  });
  it("an update becomes a normal signed plan", async () => {
    const p = await post("/v1/plans", { clientRequestId: randomUUID(), packageIds: [ok.packageId] });
    expect(p.statusCode).toBe(201);
  });
});

describe("install reports", () => {
  it("stores only package, version, state and code; drops unknown ids", async () => {
    const r = await post("/v1/reports", { clientVersion: "0.2.0", evidence: "simulated", items: [
      { packageId: ok.packageId, version: "1.2.3", state: "installed", exitCode: 0 },
      { packageId: ok.packageId, version: "1.2.3", state: "failed", exitCode: -1978335215 },
      { packageId: randomUUID(), version: "1", state: "installed", exitCode: 0 } ] });
    expect(r.statusCode).toBe(202); expect(r.json().accepted).toBe(2);
    const cols = (await sql`select column_name from information_schema.columns where table_name = 'install_reports'`).map((c) => c.column_name).sort();
    expect(cols).toEqual(["client_version", "evidence", "exit_code", "id", "package_id", "received_at", "state", "version"]);
  });
  it("rejects bad states and free-text client versions", async () => {
    expect((await post("/v1/reports", { clientVersion: "0.2.0", evidence: "live", items: [{ packageId: ok.packageId, version: null, state: "pwned", exitCode: null }] })).statusCode).toBe(400);
    expect((await post("/v1/reports", { clientVersion: "C:\\Users\\me", evidence: "live", items: [{ packageId: ok.packageId, version: null, state: "installed", exitCode: null }] })).statusCode).toBe(400);
  });
  it("summary is admin-only and computes success", async () => {
    expect((await get("/v1/admin/reports/summary")).statusCode).toBe(401);
    const rows = (await get("/v1/admin/reports/summary", await login("upd-rev@t.local"))).json();
    expect(rows.find((x: any) => x.package_id === ok.packageId)).toMatchObject({ attempts: 2, verified: 1, failed: 1, success_pct: 50 });
  });
});

describe("client releases", () => {
  const rel = (version: string, channel = "beta") => ({ channel, version, url: `https://ddotshub.com/dl/ddotshub-${version}-win-x64.zip`, sha256: "ab".repeat(32), notes: "beta" });
  it("404 before anything is published", async () => expect((await get("/v1/client/latest?channel=beta")).statusCode).toBe(404));
  it("only admins publish; reviewers are refused", async () => {
    expect((await post("/v1/admin/client-releases", rel("0.2.0"))).statusCode).toBe(401);
    expect((await post("/v1/admin/client-releases", rel("0.2.0"), await login("upd-rev@t.local"))).statusCode).toBe(403);
    expect((await post("/v1/admin/client-releases", { ...rel("0.2.0"), url: "http://insecure/x.zip" }, await login("upd-admin@t.local"))).statusCode).toBe(400);
  });
  it("publishes a signed manifest; newest wins; withdrawal falls back", async () => {
    const h = await login("upd-admin@t.local");
    expect((await post("/v1/admin/client-releases", rel("0.2.0"), h)).statusCode).toBe(201);
    expect((await post("/v1/admin/client-releases", rel("0.2.0"), h)).statusCode).toBe(409);
    const b = await post("/v1/admin/client-releases", rel("0.10.0"), h); expect(b.statusCode).toBe(201);
    const sp = SignedPlan.parse((await get("/v1/client/latest?channel=beta")).json());
    expect(verify("sha256", Buffer.from(sp.payload, "base64"), { key: createPublicKey(pub), dsaEncoding: "ieee-p1363" }, Buffer.from(sp.sig, "base64"))).toBe(true);
    const m = ClientReleasePayload.parse(JSON.parse(Buffer.from(sp.payload, "base64").toString()));
    expect(m).toMatchObject({ kind: "client-release", version: "0.10.0", channel: "beta" });
    expect((await get("/v1/client/latest?channel=stable")).statusCode).toBe(404); // betas never reach stable users
    expect((await post(`/v1/admin/client-releases/${b.json().id}/withdraw`, {}, h)).statusCode).toBe(200);
    const after = JSON.parse(Buffer.from((await get("/v1/client/latest?channel=beta")).json().payload, "base64").toString());
    expect(after.version).toBe("0.2.0");
    const audit = (await sql`select action from audit_log where action like 'client.%'`).map((r) => r.action);
    expect(audit).toEqual(expect.arrayContaining(["client.publish", "client.withdraw"]));
  });
});
