import type { AppSummary } from "@ddotshub/contracts";
export type { AppSummary };
export type AppsPage = { items: AppSummary[]; nextCursor: string | null };
export type Category = { category: string; count: number };
export type PackSummary = { slug: string; name: string; summary: string; rev: number; count: number };
export type LookupApp = { packageId: string; slug: string; name: string; publisher: string; category: string; summary: string; licenceUrl: string | null;
  sourceId: string; version: string | null; downloadBytes: number | null; scope: string | null; knownPrompts: string[]; installable: boolean };
export type Pack = { slug: string; name: string; summary: string; rev: number; packageIds: string[]; apps: LookupApp[] };
export type AppDetail = {
  id: string; slug: string; name: string; aliases: string[]; publisher: string; category: string; summary: string; licenceUrl: string | null; homepage: string | null;
  packageId: string; source: string; sourceId: string; supportedOs: string; installable: boolean;
  current: { variantId: string; version: string; scope: string; knownPrompts: string[]; lastTestedAt: string | null; downloadBytes: number | null } | null;
  variants: { id: string; version: string; arch: string; scope: string; approval: string; approvalExpiresAt: string | null; lastTestedAt: string | null }[];
};
