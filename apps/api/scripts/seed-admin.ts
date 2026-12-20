// Creates/updates the admin user from ADMIN_EMAIL / ADMIN_PASSWORD (argon2id).
import argon2 from "argon2";
import { makeDb } from "../src/db/client.js";
import { users } from "../src/db/schema.js";

const email = process.env.ADMIN_EMAIL?.toLowerCase(), password = process.env.ADMIN_PASSWORD;
if (!email || !password || password.length < 12) { console.error("ADMIN_EMAIL and ADMIN_PASSWORD (12+ chars) are required"); process.exit(1); }
const role = process.env.ADMIN_ROLE === "reviewer" ? "reviewer" : "admin";
const { sql, db } = makeDb();
const pwHash = await argon2.hash(password, { type: argon2.argon2id });
await db.insert(users).values({ email, pwHash, role }).onConflictDoUpdate({ target: users.email, set: { pwHash, role } });
console.log(`${role} user ready`);
await sql.end();
