import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.js";

export type Db = ReturnType<typeof makeDb>["db"];

export function makeDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = postgres(url, { max: Number(process.env.DB_POOL_MAX ?? 10), onnotice: () => {} });
  return { sql, db: drizzle(sql, { schema, casing: "snake_case" }) };
}
export { schema };
