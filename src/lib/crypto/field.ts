import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Security wave 2: field encryption (AES-256-GCM) bound to its row. A value is sealed with associated data naming its
 * table, column and row id, so a ciphertext copied to another row (or column) fails to open. Format "v2.<base64 iv |
 * tag | body>"; a value without the prefix is the older, unbound format: still read until `npm run crypto:rebind`
 * has re-sealed every stored value (`npm run crypto:rebind:check` confirms none remain), and refused once
 * FIELD_AAD_REQUIRED=1 is set after that.
 */
export const BOUND_PREFIX = "v2.";
export type Env = Record<string, string | undefined>;
export const fieldAad = (table: string, column: string, id: string) => Buffer.from(`aarogya:${table}.${column}:${id}`, "utf8");
export const isBound = (cipher: string) => cipher.startsWith(BOUND_PREFIX);

export class FieldCryptoError extends Error { constructor(readonly code: "UNBOUND_REFUSED" | "NO_AAD" | "OPEN_FAILED") { super(`Field decryption failed (${code}).`); } }

export function sealField(plain: Buffer, key: Buffer, aad?: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  if (aad) c.setAAD(aad);
  const body = Buffer.concat([c.update(plain), c.final()]);
  const out = Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
  return aad ? BOUND_PREFIX + out : out;
}

export function openField(cipher: string, key: Buffer, aad?: Buffer, env: Env = process.env): Buffer {
  const bound = isBound(cipher);
  if (bound && !aad) throw new FieldCryptoError("NO_AAD");
  if (!bound && env.FIELD_AAD_REQUIRED === "1") throw new FieldCryptoError("UNBOUND_REFUSED");
  const buf = Buffer.from(bound ? cipher.slice(BOUND_PREFIX.length) : cipher, "base64");
  try {
    const d = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12), { authTagLength: 16 }); // a shorter tag is refused
    if (bound) d.setAAD(aad!);
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
  } catch { throw new FieldCryptoError("OPEN_FAILED"); }
}
