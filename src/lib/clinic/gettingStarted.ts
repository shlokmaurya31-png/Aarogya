import { prisma } from "@/lib/db";
import type { Letterhead } from "./setup";

/**
 * Clinic pilot (f) — the one-page "Getting started" sheet, in Hindi and English side by side, made from the clinic's
 * own set-up (its name, phone, timings and fee) so it is right for that clinic; printed from /clinic/getting-started.
 * The steps are the clinic's daily round in the app, in the order the doctor does them.
 */
export type Lang = "en" | "hi";
const DAYS: Record<Lang, string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hi: ["रवि", "सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि"],
};
export const SHEET: Record<Lang, { title: string; clinic: string; phone: string; timings: string; fee: string; steps: string[]; patients: string; help: string }> = {
  en: {
    title: "Getting started with Aarogya", clinic: "Clinic", phone: "Phone", timings: "Timings", fee: "Consultation fee",
    steps: [
      "Open Aarogya on your phone and sign in. Today shows the patients waiting.",
      "A patient walks in: type their mobile number or name. If they're new, add them; they get a token.",
      "Tap the token to start the visit. Write the complaint, the diagnosis and the medicines.",
      "Sign the prescription. The patient gets it on their phone; print it if they want paper.",
      "Need a test? Order it from the visit. A critical result alerts you at once.",
      "Follow-ups shows who is due back. Day close shows the day's visits and money.",
    ],
    patients: "Patients: your prescriptions and reports come to your phone. Ask at the desk if you don't get them.",
    help: "Stuck, or something could be better? Tap \"Send feedback\" at the top of any screen.",
  },
  hi: {
    title: "Aarogya के साथ शुरुआत", clinic: "क्लिनिक", phone: "फ़ोन", timings: "समय", fee: "परामर्श फ़ीस",
    steps: [
      "अपने फ़ोन पर Aarogya खोलें और साइन इन करें। \"आज\" टैब में इंतज़ार कर रहे मरीज़ दिखते हैं।",
      "मरीज़ आए: उनका मोबाइल नंबर या नाम लिखें। नए हों तो जोड़ें; उन्हें टोकन मिलता है।",
      "विज़िट शुरू करने के लिए टोकन पर टैप करें। शिकायत, निदान और दवाइयाँ लिखें।",
      "पर्ची पर साइन करें। मरीज़ को यह उनके फ़ोन पर मिलती है; कागज़ चाहिए तो प्रिंट करें।",
      "जाँच चाहिए? विज़िट से ऑर्डर करें। गंभीर नतीजा आते ही आपको सूचना मिलती है।",
      "\"फ़ॉलो-अप\" में दिखता है कि किसे दोबारा आना है। \"दिन का हिसाब\" टैब में दिन की विज़िट और पैसे दिखते हैं।",
    ],
    patients: "मरीज़: आपकी पर्चियाँ और रिपोर्ट आपके फ़ोन पर आती हैं। न मिलें तो काउंटर पर पूछें।",
    help: "कहीं अटके, या कुछ बेहतर हो सकता है? किसी भी स्क्रीन पर ऊपर \"सुझाव भेजें\" पर टैप करें।",
  },
};

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** "Mon, Tue 10:00–13:00" lines: sessions with the same hours grouped, days in week order. */
export function timingLines(blocks: { dayOfWeek: number | null; startMinute: number; endMinute: number }[], lang: Lang): string[] {
  const byHours = new Map<string, number[]>();
  for (const b of blocks) if (b.dayOfWeek !== null) {
    const k = `${hhmm(b.startMinute)}–${hhmm(b.endMinute)}`;
    byHours.set(k, [...new Set([...(byHours.get(k) ?? []), b.dayOfWeek])].sort());
  }
  return [...byHours.entries()].sort((a, b) => a[1][0] - b[1][0] || a[0].localeCompare(b[0])).map(([h, days]) => `${days.map((d) => DAYS[lang][d]).join(", ")} ${h}`);
}

export async function gettingStarted(facilityId: string) {
  const [facility, settings, blocks, location] = await Promise.all([
    prisma.facility.findUniqueOrThrow({ where: { id: facilityId }, select: { name: true } }),
    prisma.clinicSettings.findUnique({ where: { facilityId }, select: { letterhead: true } }),
    prisma.doctorScheduleBlock.findMany({ where: { facilityId, specificDate: null }, select: { dayOfWeek: true, startMinute: true, endMinute: true } }),
    prisma.practiceLocation.findFirst({ where: { facilityId }, orderBy: { createdAt: "asc" }, select: { feeMinor: true } }),
  ]);
  const lh = settings?.letterhead as unknown as Letterhead | undefined;
  return {
    name: lh?.name ?? facility.name,
    address: lh?.addressLines ?? [],
    phone: lh?.phone ?? null,
    fee: location?.feeMinor ? `₹${Math.round(location.feeMinor / 100)}` : null,
    timings: { en: timingLines(blocks, "en"), hi: timingLines(blocks, "hi") },
  };
}
