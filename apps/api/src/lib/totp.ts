// Time-based one-time codes (RFC 6238): 6 digits, 30 seconds, SHA-1 — what
// every authenticator app expects.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "crypto";
import { env } from "../env";

const STEP_SECONDS = 30;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(data: Buffer): string {
  let bits = "";
  for (const byte of data) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => ALPHABET[parseInt(chunk.padEnd(5, "0"), 2)]).join("");
}

export function base32Decode(text: string): Buffer {
  const bits = [...text.toUpperCase()]
    .map((c) => ALPHABET.indexOf(c))
    .filter((i) => i >= 0)
    .map((i) => i.toString(2).padStart(5, "0"))
    .join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

export function newSecret(): string {
  return base32Encode(randomBytes(20));
}

export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export function currentStep(now = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS);
}

// The time step a code belongs to, or null. One step either side allows for
// clocks that are slightly out.
export function matchStep(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = currentStep(now);
  return [step, step - 1, step + 1].find((s) => timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) ?? null;
}

// Secrets are encrypted at rest. The key comes from JWT_REFRESH_SECRET, so
// changing that means everyone has to set up 2FA again (recovery codes still
// work, since they are only hashed).
function key(): Buffer {
  return Buffer.from(hkdfSync("sha256", env.JWT_REFRESH_SECRET, "", "totp-secret", 32));
}

export function seal(text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function open(sealed: string): string | null {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
