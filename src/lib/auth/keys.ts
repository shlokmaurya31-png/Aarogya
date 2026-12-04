import { hkdfSync } from "node:crypto";

/**
 * Security wave 1: one key per purpose, derived with HKDF from AUTH_SECRET (or, for download links, from
 * STORAGE_SIGNING_KEY when it is set), so a token made for one purpose can never pass for another, and the download-link
 * key can be rotated on its own. A KMS-held root key is the next step (pre-launch checklist).
 *
 * The authenticator secrets' legacy key (version NULL, src/lib/auth/mfaKeys.ts) keeps its own derivation: changing it
 * would lock those authenticators out.
 */
export type KeyPurpose = "session" | "mfa-challenge" | "password-reset" | "linking" | "merge" | "storage-download" | "mfa-recovery" | "ward-device";

export function purposeKey(purpose: KeyPurpose, env: Record<string, string | undefined> = process.env): Buffer {
  const root = purpose === "storage-download" && env.STORAGE_SIGNING_KEY ? env.STORAGE_SIGNING_KEY : env.AUTH_SECRET;
  if (!root) throw new Error(purpose === "storage-download" ? "STORAGE_SIGNING_KEY or AUTH_SECRET is not configured." : "AUTH_SECRET is not configured.");
  return Buffer.from(hkdfSync("sha256", root, "aarogya", `aarogya-${purpose}-v1`, 32));
}
