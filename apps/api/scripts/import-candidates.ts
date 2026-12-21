// Phase 0: checks the 20 candidates against winget-pkgs, writes docs/CATALOG_FEASIBILITY.md and (unless --no-db)
// upserts them as `candidate` rows. Never approves anything.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { latestManifest, type ManifestInfo } from "../src/lib/winget-manifests.js";
import { variantRows } from "../src/jobs/catalog-refresh.js";
import { CANDIDATES } from "./catalog-data.js";

type Row = { c: (typeof CANDIDATES)[number]; m: ManifestInfo | null; decision: string; reason: string };
const SUPPORTED_TYPES = new Set(["exe", "msi", "wix", "inno", "nullsoft", "burn", "msix", "appx", "zip"]);

function decide(m: ManifestInfo | null): Pick<Row, "decision" | "reason"> {
  if (!m) return { decision: "exclude", reason: "ID not found in winget-pkgs" };
  const x64 = m.installers.filter((i) => i.arch === "x64");
  if (!x64.length) return { decision: "exclude", reason: "no x64 installer" };
  if (!x64.some((i) => SUPPORTED_TYPES.has(i.type))) return { decision: "exclude", reason: `unsupported installer type ${x64[0].type}` };
  const notes: string[] = [];
  const scopes = new Set(x64.map((i) => i.scope ?? "undeclared"));
  if (scopes.size === 1 && scopes.has("user")) notes.push("user scope only");
  if (scopes.has("undeclared")) notes.push("scope not declared in manifest; engine passes --scope machine (verify in Sandbox)");
  if (x64.some((i) => i.elevation === "elevationProhibited")) notes.push("refuses elevated install → user scope");
  if (x64.some((i) => i.type === "msix" || i.type === "appx")) notes.push("MSIX: needs App Installer deps in Sandbox");
  if (x64.some((i) => i.type === "zip")) notes.push("zip/portable installer");
  if (!m.licenceUrl) notes.push("no licence URL in manifest");
  if (/proprietary|freeware|adobe|eula/i.test(m.licence ?? "")) notes.push(`licence: ${m.licence}; link only, never redistribute`);
  return { decision: "include", reason: notes.join("; ") || "ok" };
}

const rows: Row[] = [];
for (const c of CANDIDATES) {
  let m: ManifestInfo | null = null;
  try { m = await latestManifest(c.id); } catch (e) { console.error(`${c.id}: ${(e as Error).message}`); }
  rows.push({ c, m, ...decide(m) });
}

const cell = (s: unknown) => String(s ?? "—").replace(/\|/g, "\\|");
const lines = [
  "# Catalogue feasibility (Phase 0)", "",
  `Source: microsoft/winget-pkgs manifests (the data behind \`winget show --source winget\`), read ${new Date().toISOString().slice(0, 10)} by \`apps/api/scripts/import-candidates.ts\`.`,
  "Evidence: **live** manifest data. `winget show` itself was not run (no Windows host in the build container); the Sandbox proof re-checks the three proof apps on Windows.", "",
  "| WinGet ID | Latest version | Installer type (x64) | Scope | Elevation | Licence | SHA-256 (x64) | Decision | Reason |",
  "|---|---|---|---|---|---|---|---|---|",
  ...rows.map(({ c, m, decision, reason }) => {
    const x = m?.installers.filter((i) => i.arch === "x64") ?? [];
    return `| ${cell(c.id)} | ${cell(m?.version)} | ${cell([...new Set(x.map((i) => i.type))].join(", "))} | ${cell([...new Set(x.map((i) => i.scope ?? "undeclared"))].join(", "))} | ${cell([...new Set(x.map((i) => i.elevation ?? "unspecified"))].join(", "))} | ${m?.licenceUrl ? `[${cell(m.licence)}](${m.licenceUrl})` : cell(m?.licence)} | ${x[0]?.sha256 ? `\`${x[0].sha256.slice(0, 12)}…\`` : "—"} | **${decision}** | ${cell(reason)} |`;
  }),
  "", `Included: ${rows.filter((r) => r.decision === "include").length} / ${rows.length}. All rows enter the database as **candidate**; nothing is approved without reviewer evidence.`, "",
];
writeFileSync(resolve(import.meta.dirname, "../../../../docs/CATALOG_FEASIBILITY.md"), lines.join("\n"));
console.log(`feasibility: ${rows.filter((r) => r.decision === "include").length}/${rows.length} include`);

if (!process.argv.includes("--no-db")) {
  const { makeDb } = await import("../src/db/client.js");
  const { applications, packages, releases, variants } = await import("../src/db/schema.js");
  const { sql, db } = makeDb();
  for (const { c, m, decision } of rows) {
    if (!m || decision !== "include") continue;
    const [app] = await db.insert(applications).values({ slug: c.slug, name: m.name, aliases: c.aliases, publisher: m.publisher, category: c.category,
      summary: m.description.slice(0, 280), licenceUrl: m.licenceUrl, homepage: m.homepage })
      .onConflictDoUpdate({ target: applications.slug, set: { name: m.name, publisher: m.publisher, summary: m.description.slice(0, 280), licenceUrl: m.licenceUrl } }).returning();
    const [pkg] = await db.insert(packages).values({ applicationId: app.id, sourceId: c.id }).onConflictDoNothing().returning();
    const pkgId = pkg?.id ?? (await db.query.packages.findFirst({ where: eq(packages.sourceId, c.id) }))!.id;
    const [rel] = await db.insert(releases).values({ packageId: pkgId, version: m.version }).onConflictDoNothing().returning();
    if (rel) for (const v of variantRows(m)) await db.insert(variants).values({ ...v, releaseId: rel.id }).onConflictDoNothing();
  }
  console.log("candidates upserted");
  await sql.end();
}
