// Generates a P-256 plan-signing pair. Private PEM -> .env.local (gitignored); public PEM -> engine embedded keys.
import { generateKeyPairSync } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../../..");
const keyId = process.argv[2] ?? process.env.PLAN_SIGNING_KEY_ID ?? `ddh-${new Date().toISOString().slice(0, 7)}`;
const envPath = join(root, ".env.local");
if (existsSync(envPath) && readFileSync(envPath, "utf8").includes("PLAN_SIGNING_KEY_PEM=")) {
  console.log(".env.local already has a signing key; refusing to overwrite"); process.exit(0);
}
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const priv = privateKey.export({ type: "pkcs8", format: "pem" }).toString().replace(/\n/g, "\\n");
appendFileSync(envPath, `PLAN_SIGNING_KEY_ID=${keyId}\nPLAN_SIGNING_KEY_PEM="${priv}"\n`, { mode: 0o600 });
const keysDir = join(root, "windows/engine/Crypto/keys");
mkdirSync(keysDir, { recursive: true });
writeFileSync(join(keysDir, `${keyId}.pem`), publicKey.export({ type: "spki", format: "pem" }));
console.log(`generated ${keyId}; public key at windows/engine/Crypto/keys/${keyId}.pem`);
