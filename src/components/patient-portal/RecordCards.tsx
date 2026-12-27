"use client";

import { BedDouble, FlaskConical, Pill as PillIcon, Stethoscope } from "lucide-react";
import type { ReactNode } from "react";
import { HealthTimeline } from "@/components/kit/HealthTimeline";
import { KitCard, Quiet, TrendCard } from "@/components/kit";
import { usePxT } from "@/lib/patient/pxI18n";
import { VITAL_KEYS, type Trend, type VitalKey } from "@/lib/patient/trends";
import type { TimelineItem } from "@/lib/patient/personSnapshot";

/** The trends and the timeline, on the home and on Records: every clinic and hospital linked to the person. */
const TZ = "Asia/Kolkata";
// English here is Indian English: day before month.
const loc = (lang: string) => (lang === "en" ? "en-IN" : lang);
export const day = (iso: string, lang: string) => new Date(iso).toLocaleDateString(loc(lang), { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
export const clock = (iso: string, lang: string) => new Date(iso).toLocaleTimeString(loc(lang), { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const KIND_ICON = { VISIT: Stethoscope, LAB: FlaskConical, PRESCRIPTION: PillIcon, ADMISSION: BedDouble } as const;

export function TrendGrid({ trends }: { trends: Trend[] }) {
  const { t, lang } = usePxT();
  if (!trends.length) return <KitCard label={t("trend.title")}><Quiet>{t("trend.empty")}</Quiet></KitCard>;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3 sm:gap-4">
      {trends.slice(0, 8).map((x, i) => (
        <TrendCard key={x.key} trend={x} rise={i} first={t("trend.first")} when={day(x.latestAt, lang)}
          name={x.kind === "VITAL" && (VITAL_KEYS as readonly string[]).includes(x.name) ? t(`trend.${x.name as VitalKey}`) : x.name} />
      ))}
    </div>
  );
}

export function TimelineCard({ items, max, action, rise }: { items: ReactNode | TimelineItem[]; max: number; action?: ReactNode; rise?: number }) {
  const { t, lang } = usePxT();
  return (
    <KitCard label={t("tl.title")} rise={rise} action={action}>
      {!Array.isArray(items) ? items : items.length === 0 ? <Quiet>{t("tl.empty")}</Quiet>
        : <HealthTimeline label={t("tl.title")} items={(items as TimelineItem[]).slice(0, max).map((i) => ({ id: i.id, icon: KIND_ICON[i.kind], title: t(`tl.${i.kind}`), date: day(i.at, lang), place: i.facility, detail: i.detail }))} />}
    </KitCard>
  );
}
