import { ConflictError } from "@/lib/auth/rbac";
import { fieldAad, openField, sealField } from "@/lib/crypto/field";

/**
 * Labs — a home-collection address (docs/LAB_DESIGN.md §4): AES-256-GCM sealed to its LabBooking row (the associated
 * data names the table, column and row), under its own key purpose LAB_ADDRESS_KEY_<version> (32 bytes, base64;
 * the version in LAB_ADDRESS_KEY_VERSION). No key: home collection is refused, never stored in plain text.
 */
function keyFor(version: number, env: Record<string, string | undefined> = process.env): Buffer | null {
  const raw = env[`LAB_ADDRESS_KEY_${version}`];
  if (!raw) return null;
  const k = Buffer.from(raw, "base64");
  return k.length === 32 ? k : null;
}

export function sealAddress(bookingId: string, address: string): { cipher: string; version: number } {
  const version = Number(process.env.LAB_ADDRESS_KEY_VERSION ?? "1");
  const key = keyFor(version);
  if (!key) throw new ConflictError("Home collection isn't available yet. Book a visit to the lab instead.");
  return { cipher: sealField(Buffer.from(address, "utf8"), key, fieldAad("LabBooking", "addressCipher", bookingId)), version };
}

export function openAddress(bookingId: string, cipher: string, version: number): string {
  const key = keyFor(version);
  if (!key) throw new ConflictError("The address key isn't configured.");
  return openField(cipher, key, fieldAad("LabBooking", "addressCipher", bookingId)).toString("utf8");
}
