import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_URL, testKeys } from "./helpers.js";
import { httpUrl } from "../dist/src/lib/winget-manifests.js";

process.env.DATABASE_URL = DB_URL; process.env.LOG_FILE = `/tmp/ddh-api-rl-${process.pid}.log`; process.env.WORKER_ENABLED = "false"; process.env.RATE_LIMIT_MAX = "3";
testKeys();
let app: any;
const inject = (o: any) => app.getHttpAdapter().getInstance().inject(o);
const login = (xff: string) => inject({ method: "POST", url: "/v1/admin/login", payload: { email: "nobody@t.local", password: "x" }, headers: { "x-forwarded-for": xff } });

beforeAll(async () => {
  const { createApp } = await import("../dist/src/app.js");
  app = await createApp(); await app.init(); await app.getHttpAdapter().getInstance().ready();
});
afterAll(async () => { await app?.close(); });

describe("security review fixes: proxy trust, rate limits, docs, URLs", () => {
  it("staff sign-in is rate limited and a client-supplied X-Forwarded-For cannot dodge it", async () => {
    for (const fake of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) expect((await login(`${fake}, 203.0.113.9`)).statusCode).toBe(401);
    expect((await login("4.4.4.4, 203.0.113.9")).statusCode).toBe(429);
    expect((await login("4.4.4.4, 198.51.100.7")).statusCode).toBe(401); // a different real client has its own budget
  });

  it("OpenAPI docs are off in production unless API_DOCS=true", async () => {
    expect((await inject({ method: "GET", url: "/v1/docs" })).statusCode).not.toBe(404); // dev
    process.env.NODE_ENV = "production";
    const { createApp } = await import("../dist/src/app.js");
    const prod = await createApp(); await prod.init(); await prod.getHttpAdapter().getInstance().ready();
    try { expect((await prod.getHttpAdapter().getInstance().inject({ method: "GET", url: "/v1/docs" })).statusCode).toBe(404); }
    finally { await prod.close(); delete process.env.NODE_ENV; }
  });

  it("upstream URLs are kept only when they are http(s)", () => {
    expect(httpUrl("https://example.com/licence")).toBe("https://example.com/licence");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "/relative", "", 42, null]) expect(httpUrl(bad)).toBeNull();
  });
});
