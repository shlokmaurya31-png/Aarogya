"use client";
import Link from "next/link";
import { mfaBannerText } from "@/lib/auth/mfaBannerText";
import { useDeviceLanguage } from "@/hooks/useDeviceLanguage";
import { DismissMfaReminder } from "./DismissMfaReminder";

/** The reminder's words in the app language (English in the server's HTML: the language is kept on the device). */
export function MfaReminderText({ daysLeft, dueBy, reminder }: { daysLeft: number; dueBy: string; reminder: { id: string; kind: string } | null }) {
  const { lang, dir } = useDeviceLanguage();
  const t = mfaBannerText(lang, daysLeft, dueBy);
  return (
    <div lang={lang} dir={dir}>
      <p>
        <strong>{t.left}</strong> {t.rest}{" "}
        <Link href="/account/authenticator" className="font-semibold underline">{t.link}</Link>
      </p>
      {reminder ? (
        <p className="mt-1" data-testid="mfa-reminder-notice">
          {reminder.kind === "D1" ? t.tomorrow : t.week} <DismissMfaReminder id={reminder.id} />
        </p>
      ) : null}
    </div>
  );
}
