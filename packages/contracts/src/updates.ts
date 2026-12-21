import { z } from "zod";
import { SOURCE_ID_RE } from "./catalog.js";
import { Evidence, ItemState } from "./report.js";

/** One entry of the local inventory (`winget export --include-versions`). Nothing else about the PC is sent. */
export const InstalledItem = z.object({
  sourceId: z.string().min(1).max(128).regex(SOURCE_ID_RE),
  version: z.string().min(1).max(64),
});

export const UpdateCheckReq = z.object({ items: z.array(InstalledItem).min(1).max(500) });

export const UpdateStatus = z.enum(["update_available", "current", "newer_installed", "not_in_catalogue"]);

export const UpdateCheckItem = z.object({
  sourceId: z.string(),
  installedVersion: z.string(),
  status: UpdateStatus,
  packageId: z.uuid().nullable(),
  name: z.string().nullable(),
  approvedVersion: z.string().nullable(),
});

export const UpdateCheckRes = z.object({
  checkedAt: z.iso.datetime({ offset: true }),
  items: z.array(UpdateCheckItem),
});

/** Opt-in anonymous result: package id, version, state and error code only (plan §4 Privacy). */
export const ReportItem = z.object({
  packageId: z.uuid(),
  version: z.string().max(64).nullable(),
  state: ItemState,
  exitCode: z.number().int().nullable(),
});

export const InstallReport = z.object({
  clientVersion: z.string().min(1).max(32).regex(/^[0-9A-Za-z.+-]+$/),
  evidence: Evidence,
  items: z.array(ReportItem).min(1).max(50),
});

export const ClientChannel = z.enum(["beta", "stable"]);

/** Signed with the plan key, same envelope as SignedPlan; `kind` stops a plan and a client release being swapped. */
export const ClientReleasePayload = z.object({
  v: z.literal(1),
  kind: z.literal("client-release"),
  channel: ClientChannel,
  version: z.string().min(1).max(32).regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
  url: z.url({ protocol: /^https$/ }),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  publishedAt: z.iso.datetime({ offset: true }),
  keyId: z.string(),
  notes: z.string().max(2000),
});

export const CreateClientReleaseReq = ClientReleasePayload.pick({ channel: true, version: true, url: true, sha256: true }).extend({
  notes: z.string().max(2000).default(""),
});

export type InstalledItem = z.infer<typeof InstalledItem>;
export type UpdateCheckReq = z.infer<typeof UpdateCheckReq>;
export type UpdateStatus = z.infer<typeof UpdateStatus>;
export type UpdateCheckItem = z.infer<typeof UpdateCheckItem>;
export type UpdateCheckRes = z.infer<typeof UpdateCheckRes>;
export type ReportItem = z.infer<typeof ReportItem>;
export type InstallReport = z.infer<typeof InstallReport>;
export type ClientChannel = z.infer<typeof ClientChannel>;
export type ClientReleasePayload = z.infer<typeof ClientReleasePayload>;
export type CreateClientReleaseReq = z.infer<typeof CreateClientReleaseReq>;
