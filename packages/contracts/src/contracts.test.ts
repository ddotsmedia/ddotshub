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
