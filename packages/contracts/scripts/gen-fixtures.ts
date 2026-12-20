// Regenerates fixtures/*.json, signed with the committed TEST-ONLY key (keyId "ddh-test"). Never used in prod.
import { generateKeyPairSync, createPrivateKey, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const dir = resolve(__dirname, "../fixtures");
const keyPath = join(dir, "test-key.private.pem");
if (!existsSync(keyPath)) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
  writeFileSync(join(dir, "test-key.public.pem"), publicKey.export({ type: "spki", format: "pem" }));
}
const key = createPrivateKey(readFileSync(keyPath));
const variant = (sourceId: string, version: string, approval = "approved") => ({
  id: "6f1d7c1e-8a52-4d3b-9f0e-1a2b3c4d5e6f", arch: "x64", source: "winget", sourceId, version,
  publisher: "Igor Pavlov", scope: "machine", expectedSha256: null, approval, approvalExpiresAt: "2026-06-30T00:00:00.000Z",
});
const payload = (expiresAt: string, approval = "approved", sourceId = "7zip.7zip") => ({
  v: 1, planId: "0b8f9a52-3c1d-4e6f-8a7b-9c0d1e2f3a4b", issuedAt: "2026-01-01T00:00:00.000Z", expiresAt, keyId: "ddh-test",
  items: [{ packageId: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", name: "7-Zip", variant: variant(sourceId, "24.09", approval), licenceUrl: "https://www.7-zip.org/license.txt", knownPrompts: [] }],
});
const signIt = (p: unknown) => {
  const bytes = Buffer.from(JSON.stringify(p), "utf8");
  return { payload: bytes.toString("base64"), sig: sign("sha256", bytes, { key, dsaEncoding: "ieee-p1363" }).toString("base64"), keyId: "ddh-test" };
};
const write = (n: string, o: unknown) => writeFileSync(join(dir, n), JSON.stringify(o, null, 2) + "\n");
write("plan.valid.json", signIt(payload("2026-01-02T00:00:00.000Z")));
write("plan.expired.json", signIt(payload("2025-12-31T00:00:00.000Z")));
write("plan.withdrawn.json", signIt(payload("2026-01-02T00:00:00.000Z", "withdrawn")));
write("plan.badsource.json", signIt(payload("2026-01-02T00:00:00.000Z", "approved", "..\\evil.exe")));
const t = signIt(payload("2026-01-02T00:00:00.000Z"));
const tampered = JSON.parse(Buffer.from(t.payload, "base64").toString("utf8"));
tampered.items[0].variant.sourceId = "Evil.Package"; // signature no longer matches
write("plan.tampered.json", { ...t, payload: Buffer.from(JSON.stringify(tampered), "utf8").toString("base64") });
console.log("fixtures written");
