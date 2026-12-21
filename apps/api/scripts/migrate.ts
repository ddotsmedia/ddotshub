// Applies drizzle/ migrations under a Postgres advisory lock so concurrent api containers never race.
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { join } from "node:path";
import { makeDb } from "../src/db/client.js";

const LOCK = 74_100_341; // arbitrary, ddotshub-specific
const { sql, db } = makeDb();
try {
  await sql`select pg_advisory_lock(${LOCK})`;
  await migrate(db, { migrationsFolder: join(import.meta.dirname, "../../drizzle") });
  console.log("migrations applied");
} finally {
  await sql`select pg_advisory_unlock(${LOCK})`.catch(() => {});
  await sql.end();
}
