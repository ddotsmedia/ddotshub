import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { DB_URL, testKeys } from "./helpers.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-mail-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "1000";
process.env.MAIL_DEV_OUTBOX = "true"; process.env.PUBLIC_BASE_URL = "https://ddh.test"; delete process.env.SMTP_URL;
testKeys();
let app: any, sql: postgres.Sql;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const req = (method: string, url: string, payload?: unknown, cookie = "") => inject({ method, url, payload, headers: cookie ? { cookie } : {} });
const PW = "correct horse battery staple";
const cookieOf = (r: any) => String(r.headers["set-cookie"]).split(";")[0];
async function signup() {
  const email = `m-${randomUUID().slice(0, 8)}@t.local`;
  const r = await req("POST", "/v1/account/register", { email, password: PW });
  expect(r.statusCode).toBe(201);
  return { email, cookie: cookieOf(r) };
}
async function lastLink(email: string, kind: "verify" | "reset") {
  const box = (await req("GET", `/v1/account/dev-outbox?to=${encodeURIComponent(email)}`)).json();
  const m = box.map((e: any) => e.text.match(new RegExp(`https://ddh\\.test/account/${kind}\\?t=([\\w-]+)`))).find(Boolean);
  expect(m).toBeTruthy();
  return m![1] as string;
}

beforeAll(async () => {
  sql = postgres(DB_URL, { onnotice: () => {} });
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); await sql?.end(); });

describe("email verification", () => {
  it("sign-up mails a one-time verify link; it works once and only for verify", async () => {
    const { email, cookie } = await signup();
    expect((await req("GET", "/v1/account/me", undefined, cookie)).json()).toMatchObject({ email, emailVerified: false });
    const t = await lastLink(email, "verify");
    expect((await req("POST", "/v1/account/password/reset", { token: t, password: "another good password" })).statusCode).toBe(410); // wrong kind
    expect((await req("POST", "/v1/account/verify", { token: t })).statusCode).toBe(200);
    expect((await req("POST", "/v1/account/verify", { token: t })).statusCode).toBe(410); // used
    expect((await req("GET", "/v1/account/me", undefined, cookie)).json().emailVerified).toBe(true);
    expect((await req("POST", "/v1/account/verify/send", {}, cookie)).json()).toMatchObject({ verified: true });
    const [row] = await sql`select token_hash from account_tokens t join accounts a on a.id = t.account_id where a.email = ${email}`;
    expect(row.token_hash).not.toBe(t); expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("resend is throttled to 3 per hour; expired links are refused", async () => {
    const { email, cookie } = await signup(); // 1 sent at sign-up
    expect((await req("POST", "/v1/account/verify/send", {}, cookie)).statusCode).toBe(200);
    expect((await req("POST", "/v1/account/verify/send", {}, cookie)).statusCode).toBe(200);
    expect((await req("POST", "/v1/account/verify/send", {}, cookie)).statusCode).toBe(429);
    const t = await lastLink(email, "verify");
    await sql`update account_tokens set expires_at = now() - interval '1 minute' from accounts a where a.id = account_tokens.account_id and a.email = ${email}`;
    expect((await req("POST", "/v1/account/verify", { token: t })).statusCode).toBe(410);
  });
});

describe("password reset and change", () => {
  it("forgot answers the same for unknown emails and mails nothing", async () => {
    const r = await req("POST", "/v1/account/password/forgot", { email: "nobody-here@t.local" });
    expect(r.statusCode).toBe(200);
    const { email } = await signup();
    expect((await req("POST", "/v1/account/password/forgot", { email: email.toUpperCase() })).json()).toEqual(r.json());
    expect((await req("GET", "/v1/account/dev-outbox?to=nobody-here@t.local")).json()).toEqual([]);
  });

  it("reset sets the password, signs out everywhere, voids other links and verifies the email", async () => {
    const { email, cookie } = await signup();
    await req("POST", "/v1/account/password/forgot", { email });
    const older = await lastLink(email, "reset");
    await req("POST", "/v1/account/password/forgot", { email });
    const t = await lastLink(email, "reset");
    expect(t).not.toBe(older);
    expect((await req("POST", "/v1/account/password/reset", { token: t, password: "short" })).statusCode).toBe(400);
    expect((await req("POST", "/v1/account/password/reset", { token: t, password: "a brand new passphrase" })).statusCode).toBe(200);
    expect((await req("GET", "/v1/account/me", undefined, cookie)).statusCode).toBe(401);
    expect((await req("POST", "/v1/account/password/reset", { token: older, password: "yet another passphrase" })).statusCode).toBe(410);
    expect((await req("POST", "/v1/account/login", { email, password: PW })).statusCode).toBe(401);
    const li = await req("POST", "/v1/account/login", { email, password: "a brand new passphrase" });
    expect(li.json()).toMatchObject({ emailVerified: true });
  });

  it("change needs the current password and signs out other sessions only", async () => {
    const { email, cookie } = await signup();
    const other = cookieOf(await req("POST", "/v1/account/login", { email, password: PW }));
    expect((await req("POST", "/v1/account/password/change", { current: "wrong", password: "changed passphrase 1" }, cookie)).statusCode).toBe(401);
    expect((await req("POST", "/v1/account/password/change", { current: PW, password: "changed passphrase 1" }, cookie)).statusCode).toBe(200);
    expect((await req("GET", "/v1/account/me", undefined, cookie)).statusCode).toBe(200);
    expect((await req("GET", "/v1/account/me", undefined, other)).statusCode).toBe(401);
  });

  it("one-time links never reach the application log", async () => {
    const { email } = await signup();
    const t = await lastLink(email, "verify");
    await req("POST", "/v1/account/verify", { token: t });
    expect(readFileSync(process.env.LOG_FILE!, "utf8")).not.toContain(t);
  });
});

describe("dev outbox", () => {
  it("is closed in production even when enabled", async () => {
    process.env.NODE_ENV = "production";
    try { expect((await req("GET", "/v1/account/dev-outbox")).statusCode).toBe(404); }
    finally { delete process.env.NODE_ENV; }
  });
});
