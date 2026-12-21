// Seeds 100 approved synthetic apps into the database at DATABASE_URL, which MUST be a dedicated load-test DB.
import { makeDb } from "../src/db/client.js";
const url = process.env.DATABASE_URL ?? "";
if (!/ddotshub[_-]load/.test(url)) { console.error("seed-load only runs against a database named ddotshub_load"); process.exit(1); }
const { sql } = makeDb(url);
const cats = ["Browsers", "Developer", "Media", "Utilities", "Communication", "Productivity", "Security", "Games"];
const words = ["zip", "browser", "editor", "player", "tool", "sync", "notes", "capture", "terminal", "studio"];
for (let i = 0; i < 100; i++) {
  const name = `Load ${words[i % words.length]} app ${i}`;
  const [a] = await sql`insert into applications (slug, name, publisher, category, summary, aliases) values (${"load-" + i}, ${name}, ${"Publisher " + (i % 20)}, ${cats[i % cats.length]}, ${"Synthetic load-test entry " + i}, ${[words[(i + 3) % words.length]]}) on conflict (slug) do update set name = excluded.name returning id`;
  const [p] = await sql`insert into packages (application_id, source_id) values (${a.id}, ${"Load.App" + i}) on conflict (source, source_id) do update set source_id = excluded.source_id returning id`;
  const [r] = await sql`insert into releases (package_id, version) values (${p.id}, '1.0.0') on conflict (package_id, version) do nothing returning id`;
  if (r) await sql`insert into variants (release_id, arch, scope, publisher, approval, approval_expires_at, download_bytes) values (${r.id}, 'x64', 'machine', ${"Publisher " + (i % 20)}, 'approved', now() + interval '30 days', ${(i + 1) * 1048576})`;
}
console.log("load dataset: 100 apps");
await sql.end();
