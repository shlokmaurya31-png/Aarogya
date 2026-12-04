import { openField, sealField } from "@/lib/crypto/field";

/**
 * Week 5c — member and policy numbers on insurance cards, encrypted at rest
 * (docs/PATIENT_INSURANCE_DESIGN.md §2): AES-256-GCM, a fresh IV per value,
 * its own key purpose (INSURANCE_CARD_KEY_<version>, 32 bytes base64, the
 * version in INSURANCE_CARD_KEY_VERSION). No key: cards can't be stored
 * (never in plain text). Format: base64(iv | tag | ciphertext).
 */
export function keyFor(version: number, env: Record<string, string | undefined>): Buffer | null {
  if (!Number.isInteger(version) || version < 1) return null;
  const raw = env[`INSURANCE_CARD_KEY_${version}`];
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

export function currentCardKey(env: Record<string, string | undefined> = process.env): { version: number; key: Buffer } | null {
  const version = Number(env.INSURANCE_CARD_KEY_VERSION ?? "1");
  const key = keyFor(version, env);
  return key ? { version, key } : null;
}

/** `aad`: fieldAad("InsuranceCard", column, id) (security wave 2); without it, the older unbound format. */
export function encryptCardValue(plain: string, key: Buffer, aad?: Buffer): string {
  return sealField(Buffer.from(plain, "utf8"), key, aad);
}

export function decryptCardValue(cipher: string, version: number, env: Record<string, string | undefined> = process.env, aad?: Buffer): string {
  const key = keyFor(version, env);
  if (!key) throw new Error(`No key for card key version ${version}.`);
  return openField(cipher, key, aad, env).toString("utf8");
}

/** "••••1234": the last 4 only. */
export function maskLast4(last4: string | null | undefined): string | null {
  return last4 ? `••••${last4}` : null;
}

/** The key for a stored version (security wave 2's re-binding tool re-seals with the same version). */
export const cardKeyFor = (version: number, env: Record<string, string | undefined> = process.env) => keyFor(version, env);
