import { generateKeyPairSync, randomUUID } from "node:crypto";
import postgres from "postgres";

export const DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgres://ddotshub:ddotshub@127.0.0.1:5432/ddotshub_test";

export function testKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  process.env.PLAN_SIGNING_KEY_PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  process.env.PLAN_SIGNING_KEY_ID = "ddh-test-run";
  return publicKey.export({ type: "spki", format: "pem" }).toString();
}

/** Inserts an app with one release + x64 variant in the given approval state. Returns ids. */
export async function addApp(sql: postgres.Sql, name: string, approval: "candidate" | "approved" | "withdrawn" | "expired", opts: { expiresAt?: Date; category?: string } = {}) {
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${randomUUID().slice(0, 6)}`;
  const [a] = await sql`insert into applications (slug, name, publisher, category, summary, aliases) values (${slug}, ${name}, ${name + " Inc"}, ${opts.category ?? "Utilities"}, ${"About " + name}, ${["alias-" + name.toLowerCase()]}) returning id`;
  const [p] = await sql`insert into packages (application_id, source_id) values (${a.id}, ${"Test." + slug.replace(/-/g, "")}) returning id`;
  const [r] = await sql`insert into releases (package_id, version) values (${p.id}, '1.2.3') returning id`;
  const exp = opts.expiresAt ?? new Date(Date.now() + 864e5);
  const [v] = await sql`insert into variants (release_id, arch, scope, publisher, approval, approval_expires_at) values (${r.id}, 'x64', 'machine', ${name + " Inc"}, ${approval}::approval, ${exp}) returning id`;
  return { slug, appId: a.id as string, packageId: p.id as string, releaseId: r.id as string, variantId: v.id as string };
}
