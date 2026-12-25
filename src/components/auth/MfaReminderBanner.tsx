import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { MFA_DUE_COOKIE, mfaBannerFor } from "@/lib/auth/mfaReminders";
import { MfaReminderText } from "./MfaReminderText";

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
  return (
    <div role="status" data-testid="mfa-reminder-banner" className={`border-b px-4 py-2 text-sm ${urgent ? "border-red-300 bg-red-700 text-white" : "border-amber-300 bg-amber-100 text-amber-950"}`}>
      <MfaReminderText daysLeft={b.daysLeft} dueBy={new Date(b.dueBy).toISOString()} reminder={b.reminder ? { id: b.reminder.id, kind: b.reminder.kind } : null} />
    </div>
  );
}
