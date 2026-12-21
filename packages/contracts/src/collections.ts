import { z } from "zod";
import { InstalledItem } from "./updates.js";

/** Phase 3: opt-in accounts hold software selections only — never passwords, licence keys or personal files. */
export const RegisterReq = z.object({ email: z.email().max(200), password: z.string().min(12).max(200) });
export const LoginReq = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });
export const DeleteAccountReq = z.object({ password: z.string().min(1).max(200) });
export const ForgotPasswordReq = z.object({ email: z.email().max(200) });
export const ResetPasswordReq = z.object({ token: z.string().min(20).max(100), password: z.string().min(12).max(200) });
export const VerifyEmailReq = z.object({ token: z.string().min(20).max(100) });
export const ChangePasswordReq = z.object({ current: z.string().min(1).max(200), password: z.string().min(12).max(200) });

export const CollectionName = z.string().trim().min(1).max(80);
export const CreateCollectionReq = z.object({ name: CollectionName, packageIds: z.array(z.uuid()).min(1).max(50), note: z.string().max(200).default("") });
export const RenameCollectionReq = z.object({ name: CollectionName });
export const CollectionRevisionReq = z.object({ packageIds: z.array(z.uuid()).min(1).max(50), note: z.string().max(200).default("") });

/** Migration: the old PC's WinGet inventory becomes a collection of catalogue apps. */
export const ImportCollectionReq = z.object({ name: CollectionName, items: z.array(InstalledItem).min(1).max(500) });
/** Comparison: a PC's inventory against the newest revision. */
export const CompareDeviceReq = z.object({ items: z.array(InstalledItem).max(500) });

export const CollectionItemStatus = z.enum(["missing", "update_available", "current", "newer_installed", "unavailable"]);

export type RegisterReq = z.infer<typeof RegisterReq>;
export type LoginReq = z.infer<typeof LoginReq>;
export type DeleteAccountReq = z.infer<typeof DeleteAccountReq>;
export type ForgotPasswordReq = z.infer<typeof ForgotPasswordReq>;
export type ResetPasswordReq = z.infer<typeof ResetPasswordReq>;
export type VerifyEmailReq = z.infer<typeof VerifyEmailReq>;
export type ChangePasswordReq = z.infer<typeof ChangePasswordReq>;
export type CreateCollectionReq = z.infer<typeof CreateCollectionReq>;
export type RenameCollectionReq = z.infer<typeof RenameCollectionReq>;
export type CollectionRevisionReq = z.infer<typeof CollectionRevisionReq>;
export type ImportCollectionReq = z.infer<typeof ImportCollectionReq>;
export type CompareDeviceReq = z.infer<typeof CompareDeviceReq>;
export type CollectionItemStatus = z.infer<typeof CollectionItemStatus>;
