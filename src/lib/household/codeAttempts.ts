import { prisma } from "@/lib/db";
import { BadRequestError, TooManyRequestsError } from "@/lib/auth/rbac";
import { rateLimit } from "@/lib/auth/rateLimit";
import { recordAuditEvent } from "@/lib/auth/audit";
import { logError } from "@/lib/safeLog";
import { sendSms } from "@/lib/messaging/sms";
import { sendEmail } from "@/lib/email/send";
import { messageText } from "@/lib/notifications/texts";
import { personLanguage } from "@/lib/person/notifications";
import { codeMatches } from "./households";

/**
 * Security wave 1: a household code (a profile claim, an adult's own consent, adding a child) allows 5 wrong tries;
 * the fifth voids it (a new code must be asked for) and tells the person it protects, on their verified contact.
 * Every wrong try counts, in the database, so the limit holds whatever server answers.
 */
export const MAX_CODE_ATTEMPTS = 5;
type CodeTable = "memberClaim" | "dependentConsent" | "parentalConsent";
type CodeRow = { id: string; failedAttempts: number; codeHash: string | null; codeExpiresAt: Date | null };
const VOID_MESSAGE = "This code no longer works after too many wrong tries. Ask for a new one.";

function table(t: CodeTable) {
  return prisma[t] as unknown as {
    updateMany(a: { where: { id: string; failedAttempts: { lt: number } }; data: { failedAttempts: { increment: number } } }): Promise<{ count: number }>;
    findUnique(a: { where: { id: string }; select: { failedAttempts: true } }): Promise<{ failedAttempts: number } | null>;
  };
}

/** Checks `code` against the row; a wrong or expired code counts a try (the fifth voids it and alerts `personId`). */
export async function checkHouseholdCode(t: CodeTable, row: CodeRow, code: unknown, personId: string): Promise<void> {
  if (row.failedAttempts >= MAX_CODE_ATTEMPTS) throw new BadRequestError(VOID_MESSAGE);
  if (row.codeExpiresAt && row.codeExpiresAt >= new Date() && codeMatches(code, row.codeHash)) return;
  const r = await table(t).updateMany({ where: { id: row.id, failedAttempts: { lt: MAX_CODE_ATTEMPTS } }, data: { failedAttempts: { increment: 1 } } });
  const now = (await table(t).findUnique({ where: { id: row.id }, select: { failedAttempts: true } }))?.failedAttempts ?? 0;
  if (r.count === 1 && now >= MAX_CODE_ATTEMPTS) {
    await recordAuditEvent("household.code.voided", null, { table: t, id: row.id });
    await alertPerson(personId).catch((e) => logError("household.code.alert", e));
    throw new BadRequestError(VOID_MESSAGE);
  }
  throw new BadRequestError("That code isn't right or has expired.");
}

/** Tells the person, on their own verified contact, that a code for their record was voided after wrong tries. */
async function alertPerson(personId: string): Promise<void> {
  const contact = await prisma.personContact.findFirst({ where: { personId, status: "ACTIVE", verifiedAt: { not: null } }, orderBy: { verifiedAt: "desc" } });
  if (!contact) return;
  const lang = await personLanguage(personId);
  const text = messageText("code.ATTEMPTS", lang).text;
  if (contact.kind === "PHONE") await sendSms(contact.value, text);
  else await sendEmail({ to: contact.value, subject: messageText("code.ATTEMPTS.subject", lang).text, text });
}

/** 10 tries per key in 15 minutes (per address, per person, per code): over it, 429 before the code is even looked at. */
export const CODE_TRIES_PER_WINDOW = 10;
export async function limitCodeTries(keys: string[]): Promise<void> {
  for (const k of keys) {
    const r = await rateLimit(k, CODE_TRIES_PER_WINDOW, 15 * 60_000);
    if (!r.allowed) throw new TooManyRequestsError(r.retryAfterMs);
  }
}
