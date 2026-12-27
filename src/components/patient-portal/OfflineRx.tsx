"use client";
import { useEffect, useState } from "react";
import { usePxT, type PxKey } from "@/lib/patient/pxI18n";
import { offlineRxStore, type SavedRx } from "@/lib/patient/offlineRx";
import { Btn, Panel } from "@/components/clinic/ui";

/**
 * Clinic pilot (e) — prescriptions on this phone for when there's no internet (src/lib/patient/offlineRx.ts): the
 * person's own switch, per person (themselves, or each family member they can see), off by default; the saved copy
 * shown when the network is gone. Never anything kept without the switch.
 */
export interface OfflineRxLine { orderId: string; name: string; brand: string | null; strength?: string | null; noStrength?: boolean; dose: string; frequency: string; days: number | null; timing: string | null; instructions: string | null; active: boolean }
export interface OfflineRxVisit { visitId: string; at: string; facility: string; doctor: string; lines: OfflineRxLine[] }

const FREQ = ["OD", "BD", "TDS", "QID", "HS", "SOS", "STAT", "WEEKLY"];
const TIMING = ["BEFORE_FOOD", "AFTER_FOOD", "WITH_FOOD", "EMPTY_STOMACH", "BEDTIME"];

/** The switch, above the list. When on, the list just loaded is kept (sealed) on this phone. */
export function KeepOffline({ who, label, memberName, prescriptions }: { who: string; label: string; memberName: string | null; prescriptions: OfflineRxVisit[] | null }) {
  const { t } = usePxT();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    const s = offlineRxStore();
    if (!s) return;
    void s.isOptedIn(who).then(setOn);
  }, [who]);
  useEffect(() => {
    if (on && prescriptions) void offlineRxStore()?.save(who, label, prescriptions);
  }, [on, prescriptions, who, label]);
  if (on === null) return null;
  async function toggle(next: boolean) {
    const s = offlineRxStore();
    if (!s) return;
    // Shown at once; put back if the phone couldn't store it.
    setOn(next);
    try {
      await s.setOptIn(who, next);
      if (next && prescriptions) await s.save(who, label, prescriptions);
    } catch { setOn(!next); }
  }
  return (
    <div className="rounded-2xl border border-hairline bg-card p-3">
      <label className="flex min-h-12 items-center gap-3 text-[15px]">
        <input type="checkbox" className="h-5 w-5 shrink-0" checked={on} onChange={(e) => void toggle(e.target.checked)} data-testid="keep-offline" />
        {memberName ? t("offline.keepMember", { name: memberName }) : t("offline.keep")}
      </label>
      <p className="mt-1 text-[13px] text-text-secondary">{t("offline.hint")}</p>
    </div>
  );
}

/** A saved copy, read-only. */
export function SavedRxList({ copy }: { copy: SavedRx<OfflineRxVisit[]> }) {
  const { t, lang } = usePxT();
  const day = (iso: string) => new Date(iso).toLocaleDateString(lang === "ur" ? "ur-IN" : `${lang}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
  const words = (l: OfflineRxLine) => [l.dose, FREQ.includes(l.frequency) ? t(`freq.${l.frequency}` as PxKey) : l.frequency, l.timing && TIMING.includes(l.timing) ? t(`timing.${l.timing}` as PxKey) : null, l.days ? t("rx.days", { n: l.days }) : null].filter(Boolean).join(" · ");
  return (
    <section className="flex flex-col gap-2" data-testid="saved-rx">
      <p className="text-[13px] text-text-secondary">{copy.label} · {t("offline.saved", { date: day(copy.savedAt) })}</p>
      {copy.prescriptions.map((p) => (
        <Panel key={p.visitId} title={`${p.facility} · ${day(p.at)}`}>
          <p className="mb-2 text-[13px] text-text-secondary">{p.doctor}</p>
          <ul className="flex flex-col gap-2">
            {p.lines.filter((l) => l.active).map((l) => (
              <li key={l.orderId} className="rounded-2xl border border-hairline p-3" data-testid="saved-rx-line">
                <p className="font-medium" dir="ltr"><bdi>{l.name}</bdi>{l.strength ? ` ${l.strength}` : l.noStrength ? `, ${t("rx.noStrength")}` : ""}{l.brand ? ` (${l.brand})` : ""}</p>
                <p className="text-[14px]">{words(l)}</p>
                {l.instructions ? <p className="text-[13px] text-text-secondary">{l.instructions}</p> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ))}
    </section>
  );
}

/** On every patient screen: when the network goes, a banner opens what this phone has saved. */
export function OfflineBanner() {
  const { t, lang, dir } = usePxT();
  const [offline, setOffline] = useState(false);
  const [copies, setCopies] = useState<SavedRx<OfflineRxVisit[]>[] | null>(null);
  useEffect(() => {
    const sync = () => { setOffline(!navigator.onLine); if (navigator.onLine) setCopies(null); };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    queueMicrotask(sync);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);
  if (!offline) return null;
  return (
    <div lang={lang} dir={dir} className="mx-auto mb-3 max-w-2xl" data-testid="offline-banner">
      <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber/30 bg-amber/5 p-3 text-[15px] text-text-primary">
        <span className="font-medium">{t("offline.banner")}</span>
        {copies === null ? <Btn tone="plain" onClick={() => void (offlineRxStore()?.all<OfflineRxVisit[]>() ?? Promise.resolve([])).then(setCopies)} data-testid="offline-open">{t("offline.open")}</Btn>
          : <Btn tone="plain" onClick={() => setCopies(null)}>{t("offline.close")}</Btn>}
      </div>
      {copies ? (
        <div className="mt-3 flex flex-col gap-4">
          <h2 className="text-[18px] font-semibold">{t("offline.title")}</h2>
          {copies.length ? copies.map((c) => <SavedRxList key={c.who} copy={c} />) : <p className="text-text-secondary">{t("offline.none")}</p>}
        </div>
      ) : null}
    </div>
  );
}
