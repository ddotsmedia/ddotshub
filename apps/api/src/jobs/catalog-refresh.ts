import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { packages, releases, variants } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { latestManifest, type ManifestInfo } from "../lib/winget-manifests.js";

/** Inserts the newest winget-pkgs release for each tracked package. New rows are ALWAYS candidates. */
export async function refreshCatalog(db: Db, fetchManifest: (id: string) => Promise<ManifestInfo | null> = latestManifest) {
  const pkgs = await db.select().from(packages).where(eq(packages.source, "winget"));
  let added = 0;
  for (const p of pkgs) {
    let m: ManifestInfo | null;
    try { m = await fetchManifest(p.sourceId); } catch { continue; }
    if (!m) continue;
    const existing = await db.query.releases.findFirst({ where: and(eq(releases.packageId, p.id), eq(releases.version, m.version)) });
    if (existing) continue;
    const [rel] = await db.insert(releases).values({ packageId: p.id, version: m.version }).returning();
    for (const v of variantRows(m)) await db.insert(variants).values({ ...v, releaseId: rel.id, approval: "candidate" }).onConflictDoNothing();
    await audit(db, "system", "catalog.candidate", `package:${p.id}`, { version: m.version });
    added++;
  }
  return added;
}

/** One variant per (arch, scope); x64 only in Phase 1. */
export function variantRows(m: ManifestInfo) {
  const seen = new Set<string>();
  return m.installers.filter((i) => i.arch === "x64").flatMap((i) => {
    const scope = i.scope === "user" ? "user" : "machine";
    if (seen.has(scope)) return [];
    seen.add(scope);
    return [{ arch: "x64", scope, publisher: m.publisher, expectedSha256: /^[a-f0-9]{64}$/.test(i.sha256) ? i.sha256 : null, knownPrompts: knownPrompts(i) }];
  });
}
const knownPrompts = (i: ManifestInfo["installers"][number]) => {
  const p: string[] = [];
  if (i.scope !== "user" && i.elevation !== "elevationProhibited") p.push("Windows may ask for administrator permission (UAC).");
  if (i.type === "msix" || i.type === "appx") p.push("Installs as a Store-style package.");
  return p;
};
