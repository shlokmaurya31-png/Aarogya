import { createHmac, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "./audit";
import { purposeKey } from "./keys";

/**
 * Security wave 2: recovery codes for the second factor. Ten at a time, shown once; only an HMAC of each is kept (a key
 * of their own: purposeKey("mfa-recovery")); each signs in once. Issuing a new set ends the old one.
 */
export const RECOVERY_CODE_COUNT = 10;
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i
const norm = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");
const hash = (code: string) => createHmac("sha256", purposeKey("mfa-recovery")).update(norm(code)).digest("hex");

function newCode(): string {
  const b = randomBytes(10);
  const s = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join("");
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** A fresh set (the previous unused ones stop working). Returned once: the caller shows them and keeps nothing. */
export async function issueRecoveryCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newCode);
  await prisma.$transaction([
    prisma.mfaRecoveryCode.deleteMany({ where: { userId, usedAt: null } }),
    prisma.mfaRecoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hash(c) })) }),
  ]);
  await recordAuditEvent("security.mfa.recoveryCodesIssued", userId, { count: codes.length });
  return codes;
}

/** Uses one code (compare-and-set: two requests with one code can't both pass). */
export async function redeemRecoveryCode(userId: string, code: string): Promise<boolean> {
  if (norm(code).length !== 10) return false;
  const r = await prisma.mfaRecoveryCode.updateMany({ where: { userId, codeHash: hash(code), usedAt: null }, data: { usedAt: new Date() } });
  await recordAuditEvent(r.count === 1 ? "security.mfa.recoveryCodeUsed" : "security.mfa.failed", userId, r.count === 1 ? { remaining: await remainingRecoveryCodes(userId) } : { during: "recovery-code" });
  return r.count === 1;
}

export const remainingRecoveryCodes = (userId: string) => prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } });

/** Issued with the first second factor, if the account has none left. */
export async function recoveryCodesIfNone(userId: string): Promise<string[] | null> {
  return (await remainingRecoveryCodes(userId)) > 0 ? null : issueRecoveryCodes(userId);
}
