/**
 * Minimal, allocation-free image sniffing for small uploaded logos. Only PNG and baseline/progressive JPEG are accepted (never SVG,
 * which can carry script). The type comes from the bytes, not from anything the client says.
 */
export type Sniffed = { type: "image/png" | "image/jpeg"; width: number; height: number };

export function sniffImage(b: Buffer): Sniffed | null {
  if (b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.toString("ascii", 12, 16) === "IHDR")
    return { type: "image/png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1], len = b.readUInt16BE(i + 2);
      if (len < 2) return null;
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { type: "image/jpeg", height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

export const LOGO_MAX_BYTES = 40 * 1024;
export const LOGO_MAX_SIDE = 1024;

/** Decodes and checks a base64 logo; returns the bytes and sniffed type, or an error message. */
export function checkLogo(base64: string): { bytes: Buffer; img: Sniffed } | { error: string } {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { error: "logo must be base64" };
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > LOGO_MAX_BYTES) return { error: `logo must be ${LOGO_MAX_BYTES / 1024} KB or smaller` };
  const img = sniffImage(bytes);
  if (!img) return { error: "logo must be a PNG or JPEG image" };
  if (img.width < 1 || img.height < 1 || img.width > LOGO_MAX_SIDE || img.height > LOGO_MAX_SIDE) return { error: `logo must be at most ${LOGO_MAX_SIDE}×${LOGO_MAX_SIDE} pixels` };
  return { bytes, img };
}
