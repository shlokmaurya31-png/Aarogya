import { openField, sealField } from "@/lib/crypto/field";

/**
 * Week 4b — application-level encryption of retained AI question and answer
 * text (docs/RAG_DESIGN.md §4.3): AES-256-GCM, a fresh 96-bit IV per value,
 * the key from the environment (AI_TEXT_KEY_<version>: 32 bytes, base64; in
 * production from the KMS that populates the environment) and the current
 * version in AI_TEXT_KEY_VERSION, so keys rotate: old rows decrypt with the
 * version they name. No key configured: nothing is retained (metadata only).
 * Ciphertext format: base64(iv | tag | ciphertext).
 */
export function currentTextKey(env: Record<string, string | undefined> = process.env): { version: number; key: Buffer } | null {
  const version = Number(env.AI_TEXT_KEY_VERSION ?? "1");
  const key = keyFor(version, env);
  return key ? { version, key } : null;
}

export function keyFor(version: number, env: Record<string, string | undefined> = process.env): Buffer | null {
  if (!Number.isInteger(version) || version < 1) return null;
  const raw = env[`AI_TEXT_KEY_${version}`];
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

/** `aad`: fieldAad("AiInteraction", column, id) (security wave 2); without it, the older unbound format. */
export function encryptText(plain: string, key: Buffer, aad?: Buffer): string {
  return sealField(Buffer.from(plain, "utf8"), key, aad);
}

export function decryptText(cipher: string, version: number, env: Record<string, string | undefined> = process.env, aad?: Buffer): string {
  const key = keyFor(version, env);
  if (!key) throw new Error(`No key for text key version ${version}.`);
  return openField(cipher, key, aad, env).toString("utf8");
}

/** The key for a stored version (security wave 2's re-binding tool re-seals with the same version). */
export const textKeyFor = (version: number, env: Record<string, string | undefined> = process.env) => keyFor(version, env);
