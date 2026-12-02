import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { logError } from "@/lib/safeLog";
import { recordAuditEvent } from "@/lib/auth/audit";
import { MFA_ENROLMENT_WINDOW_MS, MFA_REQUIRED_ROLES, mfaRequirement } from "@/lib/auth/mfaPolicy";

/**
 * Decision 3b (RAG Phase 8a): reminding people to set up the authenticator app their role needs (decision 2a).
 *
 *   banner     every screen, while signed in and not yet set up: the days left until it's required
 *   reminders  7 days and 1 day before the due date: an email and an in-app notice (shown in the banner until
 *              dismissed). Once each per due date; if the sweep first sees someone inside the last day, only the 1-day
 *              one is sent. Nobody who has set it up, or whose role only offers it, is reminded.
 *
 * Nothing here carries a code, secret, link token or address beyond the account's own email as recipient.
 */
export const DAY_MS = 86_400_000;
/** A hint cookie (not secret, not httpOnly: the due date only) so the banner looks up the account only when needed. */
export const MFA_DUE_COOKIE = "aarogya_mfa_due";

export type ReminderKind = "D7" | "D1";

/** Which reminder is due now, if any. */
export function reminderKindFor(dueBy: Date, now = new Date()): ReminderKind | null {
  const left = dueBy.getTime() - now.getTime();
  if (left <= 0) return null;
  if (left <= DAY_MS) return "D1";
  if (left <= 7 * DAY_MS) return "D7";
  return null;
}

/** Whole days left, rounded up (13.2 days left → 14; under a day → 1). */
export function daysLeft(dueBy: Date, now = new Date()): number {
  return Math.max(0, Math.ceil((dueBy.getTime() - now.getTime()) / DAY_MS));
}

export function reminderEmail(kind: ReminderKind, dueBy: Date): { subject: string; text: string } {
  const when = dueBy.toISOString().replace("T", " ").slice(0, 16);
  const lead = kind === "D1" ? "Tomorrow" : "In 7 days";
  return {
    subject: kind === "D1" ? "Aarogya: set up your authenticator app by tomorrow" : "Aarogya: set up your authenticator app this week",
    text:
      `${lead} (${when} UTC) your Aarogya role will need an authenticator app at sign-in. Until it's set up, sign-in after that time ` +
      "will only offer the setup step.\n\nTo set it up now: sign in, open the banner at the top of any screen (or go to Account → Authenticator app), " +
      "and add Aarogya to Google Authenticator, Microsoft Authenticator, 1Password or a similar app.\n\nIf you didn't expect this, contact your administrator.",
  };
}

/**
 * The tick's sweep: one reminder per person due one, bounded. The row is written first (its unique key means two sweeps
 * never send twice), then the email; a failed send is logged by kind only and retried by the next sweep.
 */
export async function sweepMfaReminders(opts: { now?: Date; batchSize?: number } = {}): Promise<{ created: number; emailed: number }> {
  const now = opts.now ?? new Date();
  const take = opts.batchSize ?? 200;
  // Due within 7 days: the window started between 14 and 7 days ago.
  const users = await prisma.user.findMany({
    where: {
      role: { in: [...MFA_REQUIRED_ROLES] }, mfaEnabledAt: null,
      mfaRequiredSince: { gt: new Date(now.getTime() - MFA_ENROLMENT_WINDOW_MS), lte: new Date(now.getTime() - MFA_ENROLMENT_WINDOW_MS + 7 * DAY_MS) },
    },
    select: { id: true, role: true, mfaEnabledAt: true, mfaRequiredSince: true },
    orderBy: { mfaRequiredSince: "asc" },
    take,
  });
  let created = 0;
  for (const u of users) {
    const need = mfaRequirement(u, now);
    if (need.kind !== "GRACE") continue;
    const kind = reminderKindFor(need.dueBy, now);
    if (!kind) continue;
    if (await queueMfaReminder(u.id, kind, need.dueBy)) created += 1;
  }
  const emailed = await sendPendingMfaReminderEmails(now, take);
  return { created, emailed };
}

/** The reminder's row (the in-app notice); false when it already exists. Audited. */
export async function queueMfaReminder(userId: string, kind: ReminderKind, dueBy: Date): Promise<boolean> {
  try {
    await prisma.mfaReminder.create({ data: { userId, kind, dueBy } });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return false;
    throw err;
  }
  await recordAuditEvent("security.mfa.reminderQueued", userId, { kind });
  return true;
}

/** Emails for reminders not yet sent (and still relevant: not set up since). */
export async function sendPendingMfaReminderEmails(now = new Date(), take = 200): Promise<number> {
  const rows = await prisma.mfaReminder.findMany({
    where: { emailSentAt: null, dueBy: { gt: now }, user: { mfaEnabledAt: null } },
    select: { id: true, kind: true, dueBy: true, user: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
    take,
  });
  let sent = 0;
  for (const r of rows) {
    try {
      const out = await sendEmail({ to: r.user.email, ...reminderEmail(r.kind as ReminderKind, r.dueBy) });
      if (out.delivered) {
        await prisma.mfaReminder.updateMany({ where: { id: r.id, emailSentAt: null }, data: { emailSentAt: new Date() } });
        sent += 1;
      } else if (out.reason === "failed") logError("auth.mfaReminder", new Error("send failed"));
    } catch (err) {
      logError("auth.mfaReminder", err);
    }
  }
  return sent;
}

/** What the banner shows for this account, or null (not required, already set up, or past due: sign-in handles it). */
export async function mfaBannerFor(userId: string, now = new Date()): Promise<{ dueBy: string; daysLeft: number; reminder: { id: string; kind: ReminderKind } | null } | null> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, mfaEnabledAt: true, mfaRequiredSince: true } });
  if (!u) return null;
  const need = mfaRequirement(u, now);
  if (need.kind !== "GRACE") return null;
  const r = await prisma.mfaReminder.findFirst({ where: { userId, dismissedAt: null, dueBy: need.dueBy }, orderBy: { createdAt: "desc" }, select: { id: true, kind: true } });
  return { dueBy: need.dueBy.toISOString(), daysLeft: daysLeft(need.dueBy, now), reminder: r ? { id: r.id, kind: r.kind as ReminderKind } : null };
}

/** The person dismisses their in-app reminder (the banner itself stays until they set the app up). Their own only. */
export async function dismissMfaReminder(userId: string, reminderId: string): Promise<boolean> {
  const r = await prisma.mfaReminder.updateMany({ where: { id: reminderId, userId, dismissedAt: null }, data: { dismissedAt: new Date() } });
  return r.count === 1;
}
