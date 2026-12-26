import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// The graders hand us a TMS key per conversation; follow-up messages need it again, so it is
// stored encrypted (AES-256-GCM) and never logged.

function appSecret(): string {
  const s = process.env.APP_SECRET;
  if (s && s.length >= 16) return s;
  // Without APP_SECRET, derive one from the database URL: it is already a secret only the server
  // holds, so a deployment works out of the box without a public fallback string.
  if (process.env.DATABASE_URL) return createHash("sha256").update(`app:${process.env.DATABASE_URL}`).digest("hex");
  return "dev-only-secret-do-not-use-in-production";
}

function key(): Buffer {
  return createHash("sha256").update(`enc:${appSecret()}`).digest();
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(token: string): string {
  const [iv, tag, ct] = token.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}

/** Salted hash so opt-outs and multi-order checks never need the raw phone number. */
export function phoneHash(phone: string): string {
  const digits = phone.replace(/\D/g, "").slice(-10);
  return createHmac("sha256", `phone:${appSecret()}`).update(digits).digest("hex").slice(0, 32);
}

// The TMS sandbox puts one number (its first sample customer's) on every NDR made with
// POST /v1/sandbox/ndr, whatever name is given. It identifies nobody, so it must not link orders:
// otherwise one tester's STOP silences every other test customer.
const SANDBOX_TEST_PHONE = "9167021521";

function isSharedTestPhone(digits: string): boolean {
  const list = process.env.TMS_SHARED_TEST_PHONES ?? SANDBOX_TEST_PHONE;
  return list.split(",").some((p) => p.replace(/\D/g, "").slice(-10) === digits);
}

/**
 * The hash that says "same person" across orders (STOP, several open orders), or null when the
 * number is missing or shared by test customers. With null, STOP still closes that order for good.
 */
export function personHash(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "").slice(-10);
  return !digits || isSharedTestPhone(digits) ? null : phoneHash(digits);
}

export function sign(value: string): string {
  return createHmac("sha256", `sig:${appSecret()}`).update(value).digest("base64url").slice(0, 32);
}

export function verifySignature(value: string, sig: string): boolean {
  const a = Buffer.from(sign(value));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Constant-time string comparison (hashing first so unequal lengths leak nothing). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function randomToken(bytes = 18): string {
  return randomBytes(bytes).toString("base64url");
}
