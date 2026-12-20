import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { api } from "@/lib/api";

/** Only approved (installable) app pages and packs are listed. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const base = process.env.PUBLIC_BASE_URL ?? "https://ddotshub.example";
  const apps = (await api.apps("?limit=100"))?.items.filter((a) => a.installable) ?? [];
  const packs = (await api.packs()) ?? [];
  return [{ url: `${base}/` }, { url: `${base}/apps` }, ...apps.map((a) => ({ url: `${base}/apps/${a.slug}` })), ...packs.map((p) => ({ url: `${base}/packs/${p.slug}` }))];
}
