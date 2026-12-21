import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createPublicKey, verify } from "node:crypto";
import { join } from "node:path";
import { CreatePlanReq, PlanPayload, SignedPlan, Variant } from "./index.js";

const fx = (n: string) => JSON.parse(readFileSync(join(__dirname, "../fixtures", n), "utf8"));
const pub = createPublicKey(readFileSync(join(__dirname, "../fixtures/test-key.public.pem")));
const check = (sp: { payload: string; sig: string }) =>
  verify("sha256", Buffer.from(sp.payload, "base64"), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sp.sig, "base64"));

describe("contracts", () => {
  it("valid fixture parses and verifies", () => {
    const sp = SignedPlan.parse(fx("plan.valid.json"));
    expect(check(sp)).toBe(true);
    expect(PlanPayload.parse(JSON.parse(Buffer.from(sp.payload, "base64").toString())).items).toHaveLength(1);
  });
  it("tampered fixture fails signature", () => expect(check(fx("plan.tampered.json"))).toBe(false));
  it("rejects path-like sourceId", () => {
    const p = JSON.parse(Buffer.from(fx("plan.badsource.json").payload, "base64").toString());
    expect(PlanPayload.safeParse(p).success).toBe(false);
  });
  it("sourceId regex blocks URLs and paths", () => {
    const base = Variant.shape;
    for (const bad of ["https://x", "C:\\a.exe", "a b", "a;rm"]) expect(base.sourceId.safeParse(bad).success).toBe(false);
    expect(base.sourceId.safeParse("Notepad++.Notepad++").success).toBe(true);
  });
  it("CreatePlanReq caps items at 50", () => {
    const ids = Array.from({ length: 51 }, () => crypto.randomUUID());
    expect(CreatePlanReq.safeParse({ clientRequestId: crypto.randomUUID(), packageIds: ids }).success).toBe(false);
  });
});

describe("phase 2 contracts", async () => {
  const { ClientReleasePayload, InstallReport, UpdateCheckReq } = await import("./index.js");
  const rel = { v: 1, kind: "client-release", channel: "beta", version: "0.2.0", url: "https://ddotshub.com/dl/ddotshub-0.2.0-win-x64.zip", sha256: "a".repeat(64), publishedAt: "2026-12-21T00:00:00Z", keyId: "k", notes: "" };
  it("client release must be https with a hex sha256", () => {
    expect(ClientReleasePayload.safeParse(rel).success).toBe(true);
    expect(ClientReleasePayload.safeParse({ ...rel, url: "http://x.y/z.zip" }).success).toBe(false);
    expect(ClientReleasePayload.safeParse({ ...rel, sha256: "xyz" }).success).toBe(false);
    expect(ClientReleasePayload.safeParse({ ...rel, kind: "plan" }).success).toBe(false);
  });
  it("a plan payload is never a client release", () => {
    const p = JSON.parse(Buffer.from(fx("plan.valid.json").payload, "base64").toString());
    expect(ClientReleasePayload.safeParse(p).success).toBe(false);
  });
  it("update check only accepts WinGet ids", () => {
    expect(UpdateCheckReq.safeParse({ items: [{ sourceId: "7zip.7zip", version: "24.09" }] }).success).toBe(true);
    expect(UpdateCheckReq.safeParse({ items: [{ sourceId: "C:\\Users\\me\\x.exe", version: "1" }] }).success).toBe(false);
  });
  it("install reports carry no free text", () => {
    const r = InstallReport.parse({ clientVersion: "0.2.0", evidence: "live", items: [{ packageId: crypto.randomUUID(), version: "1", state: "installed", exitCode: 0, reason: "C:\\Users\\me" }] });
    expect(Object.keys(r.items[0])).not.toContain("reason");
  });
});
