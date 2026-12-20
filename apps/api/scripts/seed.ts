// DEV ONLY. Approves 3 proof apps with a dev-fixture evidence row, adds the simulated-unavailable package and starter packs.
import { and, eq, inArray } from "drizzle-orm";
import { makeDb } from "../src/db/client.js";
import { applications, packRevisions, packages, packs, releases, variants } from "../src/db/schema.js";
import { PACKS, UNAVAILABLE } from "./catalog-data.js";

if (process.env.NODE_ENV === "production") { console.error("seed.ts refuses to run in production"); process.exit(1); }
const { sql, db } = makeDb();
const in90d = new Date(Date.now() + 90 * 864e5);
const evidence = [{ type: "dev-fixture", note: "seeded for local development; not real test evidence" }];

for (const id of ["7zip.7zip", "Notepad++.Notepad++", "VideoLAN.VLC"]) {
  const pkg = await db.query.packages.findFirst({ where: eq(packages.sourceId, id) });
  if (!pkg) { console.error(`missing ${id}; run import:candidates first`); continue; }
  const rels = await db.select({ id: releases.id }).from(releases).where(eq(releases.packageId, pkg.id));
  await db.update(variants).set({ approval: "approved", approvalExpiresAt: in90d, testEvidence: evidence, lastTestedAt: new Date() })
    .where(and(inArray(variants.releaseId, rels.map((r) => r.id)), eq(variants.arch, "x64")));
}

// Simulated package: approved in dev, absent from the WinGet source -> engine must report `blocked`.
const [app] = await db.insert(applications).values({ slug: UNAVAILABLE.slug, name: "Unavailable (simulated)", publisher: "ddotshub", category: UNAVAILABLE.category,
  summary: "Test fixture that does not exist in the WinGet source. Proves the 'approved version unavailable' path." }).onConflictDoNothing().returning();
const appId = app?.id ?? (await db.query.applications.findFirst({ where: eq(applications.slug, UNAVAILABLE.slug) }))!.id;
const [p] = await db.insert(packages).values({ applicationId: appId, sourceId: UNAVAILABLE.id }).onConflictDoNothing().returning();
const pkgId = p?.id ?? (await db.query.packages.findFirst({ where: eq(packages.sourceId, UNAVAILABLE.id) }))!.id;
const [rel] = await db.insert(releases).values({ packageId: pkgId, version: UNAVAILABLE.version }).onConflictDoNothing().returning();
if (rel) await db.insert(variants).values({ releaseId: rel.id, arch: "x64", scope: "machine", publisher: "ddotshub", approval: "approved", approvalExpiresAt: in90d, testEvidence: evidence });

for (const pk of PACKS) {
  const [row] = await db.insert(packs).values({ slug: pk.slug, name: pk.name, summary: pk.summary }).onConflictDoNothing().returning();
  const packId = row?.id ?? (await db.query.packs.findFirst({ where: eq(packs.slug, pk.slug) }))!.id;
  const ids = (await db.select({ id: packages.id }).from(packages).where(inArray(packages.sourceId, pk.ids))).map((r) => r.id);
  const existing = await db.query.packRevisions.findFirst({ where: eq(packRevisions.packId, packId) });
  if (!existing) await db.insert(packRevisions).values({ packId, rev: 1, packageIds: ids });
}
console.log("dev seed applied");
await sql.end();
