import { z } from "zod";
import { Variant } from "./catalog.js";

export const PlanItem = z.object({
  packageId: z.uuid(),
  name: z.string(),
  variant: Variant,
  licenceUrl: z.url().nullable(),
  knownPrompts: z.array(z.string()),
});

export const PlanPayload = z.object({
  v: z.literal(1),
  planId: z.uuid(),
  issuedAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  keyId: z.string(),
  items: z.array(PlanItem).min(1).max(50),
});

export const SignedPlan = z.object({
  payload: z.string(), // base64 of the exact JSON bytes that were signed
  sig: z.string(), // base64 IEEE P1363 (r||s) ECDSA P-256/SHA-256
  keyId: z.string(),
});

export const CreatePlanReq = z.object({
  clientRequestId: z.uuid(),
  packageIds: z.array(z.uuid()).min(1).max(50),
});

export const CreatePlanRes = z.object({
  planId: z.uuid(),
  accessToken: z.string(),
  handoffCode: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  tokenExpiresAt: z.iso.datetime({ offset: true }),
});

export type PlanItem = z.infer<typeof PlanItem>;
export type PlanPayload = z.infer<typeof PlanPayload>;
export type SignedPlan = z.infer<typeof SignedPlan>;
export type CreatePlanReq = z.infer<typeof CreatePlanReq>;
export type CreatePlanRes = z.infer<typeof CreatePlanRes>;
