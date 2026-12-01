import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "crypto";

/**
 * Password hashing for every account (staff, patients, students, administrators): Node's built-in scrypt, a standard,
 * memory-hard KDF.
 *
 * OWASP ASVS 4.0.3 V2.4 (RAG Phase 7b, step 3): the parameters are OWASP's scrypt minimum equivalent, N = 2^15, r = 8,
 * p = 3 (32 MiB, three lanes), a 128-bit random salt per password (V2.4.2) and a 512-bit key, written into the hash
 * itself — "scrypt$15$8$3$<salt hex>$<key hex>" — so they can be raised later without guessing (V2.4.1, V2.4.4's intent).
 * A hash from before (the "salt:key" form, at Node's defaults N = 2^14, r = 8, p = 1) still verifies, and is replaced
 * at the next successful sign-in (needsRehash, scholar-auth/login).
 */
export const SCRYPT_PARAMS = { logN: 15, r: 8, p: 3, keyLength: 64, saltBytes: 16 } as const;
const LEGACY = { logN: 14, r: 8, p: 1, keyLength: 64 } as const;

function derive(password: string, salt: string, p: { logN: number; r: number; p: number; keyLength: number }): Promise<Buffer> {
  const N = 2 ** p.logN;
  const opts: ScryptOptions = { N, r: p.r, p: p.p, maxmem: 256 * N * p.r + 1024 * 1024 };
  return new Promise((resolve, reject) => scryptCallback(password, salt, p.keyLength, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const { logN, r, p, keyLength, saltBytes } = SCRYPT_PARAMS;
  const salt = randomBytes(saltBytes).toString("hex");
  const key = await derive(password, salt, { logN, r, p, keyLength });
  return `scrypt$${logN}$${r}$${p}$${salt}$${key.toString("hex")}`;
}

function parse(stored: string): { salt: string; key: string; params: { logN: number; r: number; p: number; keyLength: number } } | null {
  if (stored.startsWith("scrypt$")) {
    const [, logN, r, p, salt, key] = stored.split("$");
    const n = [Number(logN), Number(r), Number(p)];
    if (!salt || !key || n.some((x) => !Number.isInteger(x) || x < 1) || n[0] > 20 || n[1] > 32 || n[2] > 16) return null;
    return { salt, key, params: { logN: n[0], r: n[1], p: n[2], keyLength: key.length / 2 } };
  }
  const [salt, key] = stored.split(":");
  return salt && key ? { salt, key, params: LEGACY } : null;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const h = parse(stored);
  if (!h) return false;
  const derived = await derive(password, h.salt, h.params);
  const storedBuf = Buffer.from(h.key, "hex");
  if (storedBuf.length !== derived.length) return false;
  return timingSafeEqual(derived, storedBuf);
}

/** True for a hash at weaker parameters than SCRYPT_PARAMS (replace it after a successful sign-in). */
export function needsRehash(stored: string): boolean {
  const h = parse(stored);
  if (!h) return false;
  const { logN, r, p, keyLength } = SCRYPT_PARAMS;
  return h.params.logN < logN || h.params.r < r || h.params.p < p || h.params.keyLength < keyLength || !stored.startsWith("scrypt$");
}
