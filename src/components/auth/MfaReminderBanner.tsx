import Link from "next/link";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { MFA_DUE_COOKIE, mfaBannerFor } from "@/lib/auth/mfaReminders";
import { DismissMfaReminder } from "./DismissMfaReminder";

/**
 * Decision 3b: on every screen, while your role's authenticator app isn't set up yet, the days left until sign-in needs
 * it. Looks the account up only when sign-in left the due-date hint, so other pages cost nothing.
 */
export async function MfaReminderBanner() {
  if (!(await cookies()).get(MFA_DUE_COOKIE)) return null;
  const s = await getSession();
  if (!s) return null;
  const b = await mfaBannerFor(s.userId);
  if (!b) return null;
  const urgent = b.daysLeft <= 1;
  const due = new Date(b.dueBy).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return (
    <div role="status" data-testid="mfa-reminder-banner" className={`border-b px-4 py-2 text-sm ${urgent ? "border-red-300 bg-red-700 text-white" : "border-amber-300 bg-amber-100 text-amber-950"}`}>
      <p>
        <strong>{b.daysLeft === 1 ? "1 day left" : `${b.daysLeft} days left`}</strong> to set up your authenticator app: from {due}, sign-in will need it.{" "}
        <Link href="/account/authenticator" className="font-semibold underline">Set it up now</Link>
      </p>
      {b.reminder ? (
        <p className="mt-1" data-testid="mfa-reminder-notice">
          Reminder: {b.reminder.kind === "D1" ? "it's required from tomorrow." : "it's required within a week."} <DismissMfaReminder id={b.reminder.id} />
        </p>
      ) : null}
    </div>
  );
}
