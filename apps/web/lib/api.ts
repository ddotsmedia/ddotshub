import "server-only";
import type { AppDetail, AppsPage, Category, Pack, PackSummary } from "./types";

const BASE = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3411";

/** Server-side fetch with a 300 s data cache. Returns null when the API is unreachable so pages degrade instead of crashing. */
async function get<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${BASE}${path}`, { next: { revalidate: 300 } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    console.error(`api ${path} failed: ${(e as Error).message}`);
    return null;
  }
}

export const api = {
  apps: (qs = "") => get<AppsPage>(`/v1/apps${qs}`),
  categories: () => get<Category[]>("/v1/apps/categories"),
  app: (slug: string) => get<AppDetail>(`/v1/apps/${encodeURIComponent(slug)}`),
  packs: () => get<PackSummary[]>("/v1/packs"),
  pack: (slug: string) => get<Pack>(`/v1/packs/${encodeURIComponent(slug)}`),
};
