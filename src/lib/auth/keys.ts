import { hkdfSync } from "node:crypto";

/**
 * Security wave 1: one key per purpose, derived with HKDF from AUTH_SECRET (or, for download links, from
 * STORAGE_SIGNING_KEY when it is set), so a token made for one purpose can never pass for another, and the download-link
 * key can be rotated on its own. A KMS-held root key is the next step (pre-launch checklist).
 *
 * The authenticator secrets' legacy key (version NULL, src/lib/auth/mfaKeys.ts) keeps its own derivation: changing it
 * would lock those authenticators out.
 */
export type KeyPurpose = "session" | "mfa-challenge" | "password-reset" | "linking" | "merge" | "storage-download" | "mfa-recovery" | "ward-device" | "erasure-ledger";

export function purposeKey(purpose: KeyPurpose, env: Record<string, string | undefined> = process.env): Buffer {
  const root = purpose === "storage-download" && env.STORAGE_SIGNING_KEY ? env.STORAGE_SIGNING_KEY : env.AUTH_SECRET;
  if (!root) throw new Error(purpose === "storage-download" ? "STORAGE_SIGNING_KEY or AUTH_SECRET is not configured." : "AUTH_SECRET is not configured.");
  return Buffer.from(hkdfSync("sha256", root, "aarogya", `aarogya-${purpose}-v1`, 32));
}

/**
 * Security wave 2: versioned signing keys for sessions, download links, password resets and linking codes, so a key can
 * be rotated without signing everyone out at once (docs/RUNBOOK.md §5):
 *
 *   version 0           AUTH_SECRET (download links: STORAGE_SIGNING_KEY, else AUTH_SECRET), as before
 *   version n ≥ 1       SIGNING_KEY_<n> (download links: STORAGE_SIGNING_KEY_<n>)
 *   current             SIGNING_KEY_VERSION (download links: STORAGE_SIGNING_KEY_VERSION); default 0
 *   rotation window     SIGNING_KEY_PREVIOUS_VERSION (download links: STORAGE_SIGNING_KEY_PREVIOUS_VERSION) is still
 *                       accepted, never used to sign, until SIGNING_KEY_PREVIOUS_UNTIL (an ISO time; the same for both)
 *
 * Each version's key is still derived per purpose with HKDF from its root. npm run keys:rotate:check shows what is
 * configured and which versions live sessions use.
 */
export type VersionedPurpose = "session" | "password-reset" | "linking" | "storage-download";
type Env = Record<string, string | undefined>;
const storageFamily = (p: VersionedPurpose) => p === "storage-download";

export function rootFor(purpose: VersionedPurpose, version: number, env: Env = process.env): string | null {
  if (version === 0) return (storageFamily(purpose) ? env.STORAGE_SIGNING_KEY || env.AUTH_SECRET : env.AUTH_SECRET) || null;
  return (storageFamily(purpose) ? env[`STORAGE_SIGNING_KEY_${version}`] : env[`SIGNING_KEY_${version}`]) || null;
}
const derive = (purpose: VersionedPurpose, root: string) => Buffer.from(hkdfSync("sha256", root, "aarogya", `aarogya-${purpose}-v1`, 32));

export function currentSigningVersion(purpose: VersionedPurpose, env: Env = process.env): number {
  const v = Number((storageFamily(purpose) ? env.STORAGE_SIGNING_KEY_VERSION : env.SIGNING_KEY_VERSION) ?? 0);
  return Number.isInteger(v) && v >= 0 ? v : 0;
}

export function currentSigningKey(purpose: VersionedPurpose, env: Env = process.env): { version: number; key: Buffer } {
  const version = currentSigningVersion(purpose, env);
  const root = rootFor(purpose, version, env);
  if (!root) throw new Error(`The signing key for ${purpose}, version ${version}, is not configured.`);
  return { version, key: derive(purpose, root) };
}

/** The versions a token may carry now: the current one, and the previous one while its window lasts. */
export function acceptedSigningKeys(purpose: VersionedPurpose, env: Env = process.env, now = Date.now()): { version: number; key: Buffer }[] {
  const out = [currentSigningKey(purpose, env)];
  const prev = storageFamily(purpose) ? env.STORAGE_SIGNING_KEY_PREVIOUS_VERSION : env.SIGNING_KEY_PREVIOUS_VERSION;
  const until = Date.parse(env.SIGNING_KEY_PREVIOUS_UNTIL ?? "");
  if (prev !== undefined && prev !== "" && Number.isFinite(until) && now < until) {
    const v = Number(prev), root = rootFor(purpose, v, env);
    if (Number.isInteger(v) && v !== out[0].version && root) out.push({ version: v, key: derive(purpose, root) });
  }
  return out;
}

/** A versioned token: `<body>.<signature>.k<version>`; one without `.k<n>` is version 0 (made before versioning). */
export function splitVersioned(token: string): { body: string; signature: string; version: number } | null {
  const parts = token.split(".");
  if (parts.length === 2) return parts[0] && parts[1] ? { body: parts[0], signature: parts[1], version: 0 } : null;
  if (parts.length === 3 && /^k\d{1,4}$/.test(parts[2])) return parts[0] && parts[1] ? { body: parts[0], signature: parts[1], version: Number(parts[2].slice(1)) } : null;
  return null;
}
export function keyForVersion(purpose: VersionedPurpose, version: number, env: Env = process.env, now = Date.now()): Buffer | null {
  return acceptedSigningKeys(purpose, env, now).find((k) => k.version === version)?.key ?? null;
}
