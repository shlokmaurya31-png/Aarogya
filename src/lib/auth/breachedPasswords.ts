import { gunzipSync } from "node:zlib";
import { BREACHED_PASSWORDS_GZ_BASE64 } from "./breachedPasswordsData";

/**
 * Security wave 1 (OWASP ASVS V2.1.7): is this (lower-cased) password on the bundled list of the 100,000 most used
 * breached passwords? Decompressed once, on first use; no network call.
 */
let set: Set<string> | null = null;
export function isBreachedPassword(lower: string): boolean {
  set ??= new Set(gunzipSync(Buffer.from(BREACHED_PASSWORDS_GZ_BASE64, "base64")).toString("utf8").split("\n"));
  return set.has(lower);
}
