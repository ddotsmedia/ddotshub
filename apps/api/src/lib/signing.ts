import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";

let cached: { priv: KeyObject; keyId: string } | undefined;
function key() {
  if (!cached) {
    const pem = process.env.PLAN_SIGNING_KEY_PEM?.replace(/\\n/g, "\n");
    const keyId = process.env.PLAN_SIGNING_KEY_ID;
    if (!pem || !keyId) throw new Error("PLAN_SIGNING_KEY_PEM / PLAN_SIGNING_KEY_ID not set");
    const priv = createPrivateKey(pem); // P-256 PKCS8
    if (priv.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("plan signing key must be P-256");
    cached = { priv, keyId };
  }
  return cached;
}
export const keyId = () => key().keyId;
export const publicKeyPem = () => createPublicKey(key().priv).export({ type: "spki", format: "pem" }).toString();

/** Signs the exact UTF-8 bytes of JSON.stringify(obj); the client verifies those bytes before parsing. */
export function signPayload(obj: unknown) {
  const { priv, keyId } = key();
  const bytes = Buffer.from(JSON.stringify(obj), "utf8");
  const sig = sign("sha256", bytes, { key: priv, dsaEncoding: "ieee-p1363" });
  return { payload: bytes.toString("base64"), sig: sig.toString("base64"), keyId };
}

export function verifySigned(sp: { payload: string; sig: string }, pubPem = publicKeyPem()) {
  return verify("sha256", Buffer.from(sp.payload, "base64"), { key: createPublicKey(pubPem), dsaEncoding: "ieee-p1363" }, Buffer.from(sp.sig, "base64"));
}
