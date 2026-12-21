import "reflect-metadata";
import { HttpException } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { pino } from "pino";
import { AppModule } from "./app.module.js";

export const REDACT = ["req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']", "*.token", "*.password", "*.accessToken", "*.handoffCode"];

/** Number of reverse-proxy hops in front of the API (TRUST_PROXY_HOPS, default 1 for Nginx; 0 when exposed directly). */
export const trustedHops = () => { const n = Number(process.env.TRUST_PROXY_HOPS ?? 1); return Number.isInteger(n) && n >= 0 && n <= 5 ? n : 1; };
/** OpenAPI docs are a map of the attack surface: off in production unless API_DOCS=true. */
export const apiDocsEnabled = () => process.env.API_DOCS === "true" || process.env.NODE_ENV !== "production";

export function makeLogger() {
  const opts = { level: process.env.LOG_LEVEL ?? "info", redact: { paths: REDACT, censor: "[redacted]" },
    serializers: { req: (r: any) => ({ method: r.method, url: String(r.url).replace(/([?&]t=)[^&]+/, "$1[redacted]").replace(/\/v1\/handoff\/[^/?]+/, "/v1/handoff/[redacted]").replace(/\/v1\/approve\/[^/?]+/, "/v1/approve/[redacted]"), headers: r.headers }) } };
  return process.env.LOG_FILE ? pino(opts, pino.destination({ dest: process.env.LOG_FILE, sync: true })) : pino(opts);
}

// Staff sign-in, plan creation, update checks, reports, account sign-in, customer approvals, job results and handoff exchange are rate limited (20/min/IP by default).
const limited = (method: string, url: string) => (method === "POST" && (url === "/v1/admin/login" || url.startsWith("/v1/plans") || url.startsWith("/v1/reports") || url.startsWith("/v1/updates") || url.startsWith("/v1/account/") || url.startsWith("/v1/approve/") || url.startsWith("/v1/jobs/") || url === "/v1/fleet/enroll")) || url.startsWith("/v1/handoff");

export async function createApp() {
  // Trust only the proxy hops we run (Nginx = 1), so the client IP is the address Nginx saw, not a client-supplied X-Forwarded-For.
  const adapter = new FastifyAdapter({ loggerInstance: makeLogger(), trustProxy: (_addr: string, hop: number) => hop < trustedHops(), bodyLimit: 64 * 1024 });
  // Registered on the adapter before Nest adds its routes so the global onRoute hook covers them.
  await adapter.register(cookie as any);
  await adapter.register(rateLimit as any, { global: true, max: Number(process.env.RATE_LIMIT_MAX ?? 20), timeWindow: "1 minute",
    allowList: (req: { method: string; url: string }) => !limited(req.method, req.url),
    // Nest's exception layer would turn the plugin's plain error into a 500; throw an HttpException instead.
    errorResponseBuilder: (_req: unknown, ctx: { after: string }) => new HttpException({ statusCode: 429, message: `Too many requests; retry in ${ctx.after}` }, 429) });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, { logger: ["error", "warn", "log"] });
  app.enableShutdownHooks();
  if (apiDocsEnabled()) {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle("ddotshub API").setVersion("1").addBearerAuth().build());
    SwaggerModule.setup("v1/docs", app, doc);
  }
  return app;
}
