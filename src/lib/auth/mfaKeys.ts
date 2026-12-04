import { hkdfSync } from "node:crypto";
import { openField, sealField } from "@/lib/crypto/field";

/**
 * RAG Phase 8b, decision 2a: the key that encrypts authenticator (TOTP) secrets at rest, separate from AUTH_SECRET.
 *
 *   MFA_ENCRYPTION_KEY_<n>        32 bytes, base64 (in production from the KMS that populates the environment)
 *   MFA_ENCRYPTION_KEY_VERSION    the version new secrets are sealed with (default 1)
 *
 * Every sealed secret's row names the version that sealed it (User.mfaTotpKeyVersion / mfaTotpPendingKeyVersion), so
 * keys rotate: `npm run mfa:rekey` moves rows to a new version, and old versions can be removed once nothing uses them.
 * Rotating AUTH_SECRET no longer touches authenticators.
 *
 * LEGACY (version null): secrets sealed before this change, under a key derived from AUTH_SECRET. They still open (with
 * the AUTH_SECRET in use) until `mfa:rekey` moves them; new ones are never sealed that way.
 *
 * No key configured: in production (NODE_ENV or VERCEL_ENV production) that's an error. Elsewhere (development, the
 * local gates and e2e) version 1 is a fixed, well-known development key, so every local process agrees; it protects
 * nothing and must never be used with real data. Local production-mode servers get it through localTestKeys().
 */
const DEV_KEY_V1 = Buffer.from(hkdfSync("sha256", "aarogya-development-only-mfa-key", "aarogya", "not-for-production", 32));

type Env = Record<string, string | undefined>;
const isProduction = (env: Env) => env.NODE_ENV === "production" || env.VERCEL_ENV === "production";

export class MfaKeyError extends Error {}

export function currentMfaKeyVersion(env: Env = process.env): number {
  const v = Number(env.MFA_ENCRYPTION_KEY_VERSION ?? "1");
  if (!Number.isInteger(v) || v < 1) throw new MfaKeyError("MFA_ENCRYPTION_KEY_VERSION must be a whole number of 1 or more.");
  return v;
}

export function mfaKeyFor(version: number | null, env: Env = process.env): Buffer {
  if (version === null) {
    const s = env.AUTH_SECRET;
    if (!s) throw new MfaKeyError("A legacy authenticator secret needs AUTH_SECRET (run npm run mfa:rekey to move it off).");
    return Buffer.from(hkdfSync("sha256", s, "aarogya", "aarogya-mfa-totp-v1", 32));
  }
  const raw = env[`MFA_ENCRYPTION_KEY_${version}`];
  if (raw) {
    const key = Buffer.from(raw, "base64");
    if (key.length !== 32) throw new MfaKeyError(`MFA_ENCRYPTION_KEY_${version} must be 32 bytes, base64.`);
    return key;
  }
  if (version === 1 && !isProduction(env)) return DEV_KEY_V1;
  throw new MfaKeyError(`MFA_ENCRYPTION_KEY_${version} is not configured.`);
}

/** Seal a secret with the current key: the ciphertext and the version to store beside it. `aad`: the User row's
 *  fieldAad("User", "mfaTotp", userId) (security wave 2). */
export function sealMfaSecret(secret: Buffer, env: Env = process.env, aad?: Buffer): { sealed: string; version: number } {
  const version = currentMfaKeyVersion(env);
  return { sealed: sealWith(secret, mfaKeyFor(version, env), aad), version };
}

export function openMfaSecret(sealed: string, version: number | null, env: Env = process.env, aad?: Buffer): Buffer {
  return openField(sealed, mfaKeyFor(version, env), aad, env);
}

export function sealWith(secret: Buffer, key: Buffer, aad?: Buffer): string {
  return sealField(secret, key, aad);
}

/**
 * For local production-mode servers (gates, e2e, perf, ZAP): the development key as version 1 when none is set, so
 * they open what the local, non-production processes sealed; and the Scan-and-Share QR secret's development value
 * (a production server has no fallback for it), so codes signed by local processes verify. Refuses outside this
 * machine's databases.
 */
export function localTestKeys(env: Env = process.env): Env {
  const qr: Env = env.SCAN_SHARE_QR_SECRET ? {} : { SCAN_SHARE_QR_SECRET: "aarogya-scan-share-dev" };
  if (env.MFA_ENCRYPTION_KEY_1) return qr;
  const url = env.DATABASE_URL ?? "";
  if (url && !/@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url)) throw new MfaKeyError("localTestKeys is for local databases only.");
  return { MFA_ENCRYPTION_KEY_1: DEV_KEY_V1.toString("base64"), ...qr };
}
