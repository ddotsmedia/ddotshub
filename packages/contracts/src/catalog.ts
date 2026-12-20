import { z } from "zod";

export const Arch = z.enum(["x64", "arm64"]);
export const Scope = z.enum(["user", "machine"]);
export const ApprovalState = z.enum(["candidate", "approved", "withdrawn", "expired"]);

/** WinGet PackageIdentifier only; never a path or URL. */
export const SOURCE_ID_RE = /^[A-Za-z0-9.+_-]+$/;

export const Variant = z.object({
  id: z.uuid(),
  arch: Arch,
  source: z.literal("winget"),
  sourceId: z.string().min(1).max(128).regex(SOURCE_ID_RE),
  version: z.string().min(1).max(64),
  publisher: z.string(),
  scope: Scope,
  expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  approval: ApprovalState,
  approvalExpiresAt: z.iso.datetime({ offset: true }).nullable(),
});

export type Arch = z.infer<typeof Arch>;
export type Scope = z.infer<typeof Scope>;
export type ApprovalState = z.infer<typeof ApprovalState>;
export type Variant = z.infer<typeof Variant>;

/** Public catalogue entry as served by GET /v1/apps. */
export const AppSummary = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  publisher: z.string(),
  category: z.string(),
  summary: z.string(),
  packageId: z.uuid(),
  sourceId: z.string(),
  version: z.string().nullable(),
  installable: z.boolean(),
  downloadBytes: z.number().int().nullable(),
});
export type AppSummary = z.infer<typeof AppSummary>;

export const AppsQuery = z.object({
  q: z.string().max(100).optional(),
  category: z.string().max(50).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type AppsQuery = z.infer<typeof AppsQuery>;
