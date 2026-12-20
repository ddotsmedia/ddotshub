import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

// Crockford base32 minus ambiguous characters (0/O, 1/I/L, U).
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newHandoffCode() {
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}
/** Accepts "abcd-efgh", lower case, spaces; returns canonical 8 chars or null. */
export function normaliseHandoffCode(input: string) {
  const s = input.toUpperCase().replace(/[\s-]/g, "");
  return s.length === 8 && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}
export const formatHandoffCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;

export function safeEqualHex(a: string, b: string) {
  const ba = Buffer.from(a, "hex"), bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
