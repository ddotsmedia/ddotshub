"use client";
/** Same-origin JSON call that throws the API's message. 401 on `nullOn401` paths resolves to null (signed-out). */
export async function call<T>(path: string, method = "GET", body?: unknown, nullOn401 = false): Promise<T> {
  const r = await fetch(path, { method, credentials: "same-origin", headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401 && nullOn401) return null as T;
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message ?? `Request failed (${r.status})`);
  return r.json() as Promise<T>;
}
