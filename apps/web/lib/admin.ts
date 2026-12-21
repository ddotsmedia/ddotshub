"use client";
export async function adminFetch<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/v1/admin${path}`, body === undefined ? { credentials: "same-origin" }
    : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (r.status === 401) throw new Error("Please sign in.");
  if (r.status === 403) throw new Error("Your role cannot do this.");
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? `Request failed (${r.status})`);
  return r.json() as Promise<T>;
}
