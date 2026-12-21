// Reads WinGet manifests from github.com/microsoft/winget-pkgs (the source of the `winget` community repo).
import { parse } from "yaml";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Upstream manifests are third-party input: keep a URL only if it is plain http(s), so it can never become a javascript: or data: link. */
export function httpUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 2048) return null;
  try { const u = new URL(v); return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null; } catch { return null; }
}

// Optional local checkout of winget-pkgs (sparse clone) instead of the GitHub API.
const LOCAL = () => process.env.WINGET_PKGS_DIR;

const API = "https://api.github.com/repos/microsoft/winget-pkgs";
const RAW = "https://raw.githubusercontent.com/microsoft/winget-pkgs/master";

export interface ManifestInfo {
  id: string; version: string; publisher: string; name: string; licence: string | null; licenceUrl: string | null;
  homepage: string | null; description: string; tags: string[];
  installers: { arch: string; type: string; scope: string | null; sha256: string; url: string; elevation: string | null }[];
}

const headers = () => ({ "User-Agent": "ddotshub-catalog", Accept: "application/vnd.github+json",
  ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) });

export const manifestDir = (id: string) => `manifests/${id[0].toLowerCase()}/${id.split(".").join("/")}`;

/** Numeric-aware version compare (WinGet versions are dotted, sometimes with suffixes). */
export function compareVersions(a: string, b: string) {
  const pa = a.split(/[.\-+]/), pb = b.split(/[.\-+]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0", y = pb[i] ?? "0";
    const nx = /^\d+$/.test(x) ? Number(x) : NaN, ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!isNaN(nx) && !isNaN(ny)) { if (nx !== ny) return nx - ny; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export async function listVersions(id: string, f = fetch): Promise<string[]> {
  const local = LOCAL();
  if (local) {
    const dir = join(local, manifestDir(id));
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d/.test(e.name) && existsSync(join(dir, e.name, `${id}.installer.yaml`))).map((e) => e.name).sort(compareVersions);
  }
  const r = await f(`${API}/contents/${manifestDir(id)}`, { headers: headers() });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`GitHub ${r.status} for ${id}`);
  const entries = (await r.json()) as { name: string; type: string }[];
  // Version folders start with a digit; sibling sub-package folders (e.g. "Insiders") do not.
  return entries.filter((e) => e.type === "dir" && /^\d/.test(e.name)).map((e) => e.name).sort(compareVersions);
}

export async function readManifest(id: string, version: string, f = fetch): Promise<ManifestInfo> {
  const base = `${RAW}/${manifestDir(id)}/${version}/${id}`;
  const local = LOCAL();
  const get = async (suffix: string) => {
    if (local) return parse(readFileSync(join(local, manifestDir(id), version, `${id}${suffix}`), "utf8"));
    const r = await f(`${base}${suffix}`); if (!r.ok) throw new Error(`manifest ${suffix} ${r.status} for ${id}@${version}`); return parse(await r.text()); };
  const inst = await get(".installer.yaml");
  const loc = await get(".locale.en-US.yaml").catch(() => ({}));
  const installers = (inst.Installers ?? []).map((i: any) => ({
    arch: i.Architecture, type: i.InstallerType ?? inst.InstallerType ?? "unknown", scope: i.Scope ?? inst.Scope ?? null,
    sha256: String(i.InstallerSha256 ?? "").toLowerCase(), url: i.InstallerUrl, elevation: i.ElevationRequirement ?? inst.ElevationRequirement ?? null,
  }));
  return { id, version, publisher: loc.Publisher ?? id.split(".")[0], name: loc.PackageName ?? id, licence: loc.License ?? null,
    licenceUrl: httpUrl(loc.LicenseUrl), homepage: httpUrl(loc.PublisherUrl) ?? httpUrl(loc.PackageUrl),
    description: String(loc.ShortDescription ?? "").trim(), tags: loc.Tags ?? [], installers };
}

export async function latestManifest(id: string, f = fetch) {
  const versions = await listVersions(id, f);
  if (!versions.length) return null;
  return readManifest(id, versions[versions.length - 1], f);
}
