import { z } from "zod";

export const ItemState = z.enum(["installed", "current", "cancelled", "blocked", "restart_pending", "failed", "unconfirmed"]);
export const Evidence = z.enum(["live", "live-ci", "simulated"]);

export const ItemResult = z.object({
  packageId: z.uuid(),
  sourceId: z.string(),
  state: ItemState,
  detectedVersion: z.string().nullable(),
  exitCode: z.number().int().nullable(),
  reason: z.string(),
  evidence: Evidence,
  at: z.iso.datetime({ offset: true }),
});

export const RunReport = z.object({
  runId: z.string(),
  planId: z.uuid(),
  startedAt: z.iso.datetime({ offset: true }),
  finishedAt: z.iso.datetime({ offset: true }).nullable(),
  items: z.array(ItemResult),
});

export const ReleaseStatus = z.object({
  packageId: z.uuid().nullable(),
  variantId: z.uuid().nullable(),
  approval: z.enum(["candidate", "approved", "withdrawn", "expired", "unknown"]),
});

export type ItemState = z.infer<typeof ItemState>;
export type ItemResult = z.infer<typeof ItemResult>;
export type RunReport = z.infer<typeof RunReport>;
export type ReleaseStatus = z.infer<typeof ReleaseStatus>;
