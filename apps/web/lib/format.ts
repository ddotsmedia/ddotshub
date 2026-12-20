export function formatBytes(n: number | null | undefined) {
  if (n == null) return "size unknown";
  const mb = n / (1 << 20);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}
export function totalSize(items: { downloadBytes: number | null }[]) {
  const known = items.filter((i) => i.downloadBytes != null);
  return { bytes: known.reduce((a, i) => a + (i.downloadBytes ?? 0), 0), unknown: items.length - known.length };
}
export const monogram = (name: string) => name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export const formatCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
