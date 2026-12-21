/** Only plain http(s) links from catalogue data are rendered; anything else (javascript:, data:, relative) is dropped. */
export function safeHref(v: string | null | undefined): string | null {
  if (!v) return null;
  try { const u = new URL(v); return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null; } catch { return null; }
}
