import postgres from "postgres";
import { execFileSync } from "node:child_process";
import { DB_URL } from "./helpers.js";

export default async function setup() {
  const u = new URL(DB_URL), name = u.pathname.slice(1);
  const admin = postgres({ host: u.hostname, port: Number(u.port || 5432), username: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: "postgres", onnotice: () => {} });
  const [exists] = await admin`select 1 from pg_database where datname = ${name}`;
  if (!exists) await admin.unsafe(`create database "${name}"`);
  await admin.end();
  execFileSync("node", ["dist/scripts/migrate.js"], { env: { ...process.env, DATABASE_URL: DB_URL }, stdio: "inherit" });
}
