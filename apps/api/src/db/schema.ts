import { pgTable, uuid, text, timestamp, jsonb, pgEnum, integer, uniqueIndex, index, boolean } from "drizzle-orm/pg-core";

export const approval = pgEnum("approval", ["candidate", "approved", "withdrawn", "expired"]);
export const role = pgEnum("role", ["reviewer", "admin"]);

// search_tsv (generated tsvector) + trigram indexes are added in drizzle/0001_search_and_guards.sql
export const applications = pgTable("applications", {
  id: uuid().primaryKey().defaultRandom(),
  slug: text().notNull().unique(),
  name: text().notNull(),
  aliases: text().array().notNull().default([]),
  publisher: text().notNull(),
  category: text().notNull(),
  summary: text().notNull().default(""),
  licenceUrl: text(),
  homepage: text(),
});

export const packages = pgTable("packages", {
  id: uuid().primaryKey().defaultRandom(),
  applicationId: uuid().notNull().references(() => applications.id),
  source: text().notNull().default("winget"),
  sourceId: text().notNull(),
}, (t) => [uniqueIndex().on(t.source, t.sourceId)]);

// Immutable: a DB trigger rejects UPDATE/DELETE.
export const releases = pgTable("releases", {
  id: uuid().primaryKey().defaultRandom(),
  packageId: uuid().notNull().references(() => packages.id),
  version: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.packageId, t.version)]);

export const variants = pgTable("variants", {
  id: uuid().primaryKey().defaultRandom(),
  releaseId: uuid().notNull().references(() => releases.id),
  arch: text().notNull(),
  scope: text().notNull(),
  publisher: text().notNull(),
  expectedSha256: text(),
  knownPrompts: text().array().notNull().default([]),
  downloadBytes: integer(),
  approval: approval().notNull().default("candidate"),
  approvalExpiresAt: timestamp({ withTimezone: true }),
  lastTestedAt: timestamp({ withTimezone: true }),
  testEvidence: jsonb().notNull().default([]),
}, (t) => [index().on(t.approval), uniqueIndex().on(t.releaseId, t.arch, t.scope)]);

export const packs = pgTable("packs", {
  id: uuid().primaryKey().defaultRandom(),
  slug: text().notNull().unique(),
  name: text().notNull(),
  summary: text().notNull().default(""),
});

export const packRevisions = pgTable("pack_revisions", {
  id: uuid().primaryKey().defaultRandom(),
  packId: uuid().notNull().references(() => packs.id),
  rev: integer().notNull(),
  packageIds: uuid().array().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.packId, t.rev)]);

export const plans = pgTable("plans", {
  id: uuid().primaryKey().defaultRandom(),
  clientRequestId: uuid().notNull().unique(),
  requestHash: text().notNull(),
  payload: text().notNull(),
  sig: text().notNull(),
  keyId: text().notNull(),
  tokenHash: text().notNull(),
  handoffCode: text().unique(),
  handoffUsed: boolean().notNull().default(false),
  tokenExpiresAt: timestamp({ withTimezone: true }).notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  // Phase 4: a revoked plan can no longer be fetched, exchanged or run (the engine checks it live).
  revokedAt: timestamp({ withTimezone: true }),
});

export const users = pgTable("users", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  pwHash: text().notNull(),
  role: role().notNull(),
});

export const sessions = pgTable("sessions", {
  idHash: text().primaryKey(),
  userId: uuid().notNull().references(() => users.id),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

// Append-only: a DB trigger rejects UPDATE/DELETE.
export const auditLog = pgTable("audit_log", {
  id: uuid().primaryKey().defaultRandom(),
  actor: text().notNull(),
  action: text().notNull(),
  target: text().notNull(),
  data: jsonb().notNull().default({}),
  at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  orgId: uuid(), // Phase 5: set for organisation events so each org can export its own trail
}, (t) => [index().on(t.orgId, t.at)]);

export const clientChannel = pgEnum("client_channel", ["beta", "stable"]);

// Signed client release manifests served by GET /v1/client/latest. Rows are never deleted; withdrawal is a flag.
export const clientReleases = pgTable("client_releases", {
  id: uuid().primaryKey().defaultRandom(),
  channel: clientChannel().notNull(),
  version: text().notNull(),
  payload: text().notNull(),
  sig: text().notNull(),
  keyId: text().notNull(),
  withdrawn: boolean().notNull().default(false),
  createdBy: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.channel, t.version)]);

// Opt-in anonymous install results: no IP, run id, plan id, machine or user data is stored.
export const installReports = pgTable("install_reports", {
  id: uuid().primaryKey().defaultRandom(),
  packageId: uuid().notNull().references(() => packages.id),
  version: text(),
  state: text().notNull(),
  exitCode: integer(),
  evidence: text().notNull(),
  clientVersion: text().notNull(),
  receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.packageId, t.version)]);

// Phase 3: opt-in personal accounts. Separate from staff `users`. Deleting an account cascades to everything it owns.
export const accounts = pgTable("accounts", {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  pwHash: text().notNull(),
  emailVerifiedAt: timestamp({ withTimezone: true }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** One-time email links (verify address, reset password). Only the SHA-256 of the token is stored. */
export const accountTokens = pgTable("account_tokens", {
  tokenHash: text().primaryKey(),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: "cascade" }),
  kind: text().notNull(), // "verify" | "reset"
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  usedAt: timestamp({ withTimezone: true }),
}, (t) => [index().on(t.accountId, t.kind, t.createdAt)]);

export const accountSessions = pgTable("account_sessions", {
  idHash: text().primaryKey(),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: "cascade" }),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

export const collections = pgTable("collections", {
  id: uuid().primaryKey().defaultRandom(),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: "cascade" }),
  name: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.accountId)]);

// Immutable revisions (a DB trigger rejects UPDATE); removed only with their collection.
export const collectionRevisions = pgTable("collection_revisions", {
  id: uuid().primaryKey().defaultRandom(),
  collectionId: uuid().notNull().references(() => collections.id, { onDelete: "cascade" }),
  rev: integer().notNull(),
  packageIds: uuid().array().notNull(),
  note: text().notNull().default(""),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.collectionId, t.rev)]);

// Phase 4: technician mode. A technician is a personal account with a business profile.
export const technicianProfiles = pgTable("technician_profiles", {
  accountId: uuid().primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  businessName: text().notNull(),
  contact: text().notNull().default(""),
  brandColor: text().notNull().default("#2563eb"),
  logoType: text(), // "image/png" | "image/jpeg", sniffed from the bytes
  logoData: text(), // base64, at most 40 KB decoded
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const jobStatus = pgEnum("job_status", ["pending", "approved", "declined", "handed_over", "revoked", "expired"]);

export const techJobs = pgTable("tech_jobs", {
  id: uuid().primaryKey().defaultRandom(),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: "cascade" }),
  customerName: text().notNull(),
  packageIds: uuid().array().notNull(),
  status: jobStatus().notNull().default("pending"),
  approvalTokenHash: text().notNull().unique(),
  approvalExpiresAt: timestamp({ withTimezone: true }).notNull(),
  approvedAt: timestamp({ withTimezone: true }),
  approvedByName: text(),
  approvedItems: jsonb(), // [{packageId, name, version, scope}] exactly as the customer saw them
  declinedAt: timestamp({ withTimezone: true }),
  planId: uuid().references(() => plans.id),
  jobTokenHash: text(),
  results: jsonb(),
  resultsAt: timestamp({ withTimezone: true }),
  handedOverAt: timestamp({ withTimezone: true }),
  revokedAt: timestamp({ withTimezone: true }),
  revokedBy: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.accountId), index().on(t.planId)]);

// Phase 5: fleet. Every org-scoped row carries org_id and every route checks membership (non-members get 404).
export const orgRole = pgEnum("org_role", ["owner", "admin", "viewer"]);
export const orgPlan = pgEnum("org_plan", ["free", "team"]);
export const deviceRing = pgEnum("device_ring", ["pilot", "broad"]);
export const rolloutStage = pgEnum("rollout_stage", ["pilot", "broad", "paused", "complete"]);

export const orgs = pgTable("orgs", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  plan: orgPlan().notNull().default("free"),
  billingMode: text().notNull().default("test"), // only "test" exists until a payment provider is chosen
  remoteInstall: boolean().notNull().default(false), // also needs FLEET_REMOTE_INSTALL=true on the server
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const orgMembers = pgTable("org_members", {
  orgId: uuid().notNull().references(() => orgs.id, { onDelete: "cascade" }),
  accountId: uuid().notNull().references(() => accounts.id, { onDelete: "cascade" }),
  role: orgRole().notNull(),
  addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.orgId, t.accountId), index().on(t.accountId)]);

export const enrollmentTokens = pgTable("enrollment_tokens", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid().notNull().references(() => orgs.id, { onDelete: "cascade" }),
  tokenHash: text().notNull().unique(),
  ring: deviceRing().notNull().default("broad"),
  maxUses: integer().notNull(),
  uses: integer().notNull().default(0),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  revoked: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const devices = pgTable("devices", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid().notNull().references(() => orgs.id, { onDelete: "cascade" }),
  label: text().notNull(),
  tokenHash: text().notNull().unique(),
  prevTokenHash: text().unique(), // previous token after a rotation; valid only until the new token is first used
  ring: deviceRing().notNull().default("broad"),
  inventory: jsonb().notNull().default([]),
  lastResults: jsonb(),
  enrolledAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp({ withTimezone: true }),
  retiredAt: timestamp({ withTimezone: true }),
}, (t) => [index().on(t.orgId)]);

// Immutable once approved; a new revision supersedes it.
export const orgPolicies = pgTable("org_policies", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid().notNull().references(() => orgs.id, { onDelete: "cascade" }),
  rev: integer().notNull(),
  packageIds: uuid().array().notNull(),
  note: text().notNull().default(""),
  createdBy: uuid().notNull(),
  approvedBy: uuid(),
  approvedAt: timestamp({ withTimezone: true }),
  selfApproved: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.orgId, t.rev)]);

export const orgRollouts = pgTable("org_rollouts", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: uuid().notNull().references(() => orgs.id, { onDelete: "cascade" }),
  policyRev: integer().notNull(),
  previousRev: integer(),
  stage: rolloutStage().notNull().default("pilot"),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (t) => [index().on(t.orgId)]);
