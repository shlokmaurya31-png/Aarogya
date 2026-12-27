"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useClinicT, type ClinicKey } from "@/lib/clinic/i18n";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { useLanguageStore } from "@/store/useLanguageStore";
import { api, Btn, Field, Note, Panel, Pick, TextIn } from "./ui";
import { IdleWatch, SignOut } from "./SignOut";

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + (m || 0); };

export function SetupForm() {
  const { t, lang, dir } = useClinicT();
  const router = useRouter();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const [f, setF] = useState({ name: "", address: "", city: "New Delhi", pincode: "", phone: "", fee: "300", from: "10:00", to: "14:00", rooms: "Room 1", paper: "A5" });
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [loc, setLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [manual, setManual] = useState({ lat: "", lng: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = dir; }, [lang, dir]);
  // "Use my location" needs this page's own Permissions-Policy, which a client-side navigation from another page doesn't
  // bring: arriving that way, load the page afresh once, before anything is typed (src/lib/security/devicePolicy.ts).
  useEffect(() => {
    const fp = (document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
    if (fp && !fp.allowsFeature("geolocation") && !sessionStorage.getItem("clinic-setup-reloaded")) {
      sessionStorage.setItem("clinic-setup-reloaded", "1");
      window.location.reload();
    }
  }, []);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  function locate() {
    navigator.geolocation?.getCurrentPosition((p) => setLoc({ lat: Number(p.coords.latitude.toFixed(5)), lng: Number(p.coords.longitude.toFixed(5)) }), () => setErr(t("common.error")), { timeout: 10_000 });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const at = loc ?? (manual.lat && manual.lng ? { lat: Number(manual.lat), lng: Number(manual.lng) } : null);
    if (!at) { setErr(t("setup.location")); return; }
    setBusy(true);
    try {
      await api("/api/clinic/setup", {
        body: {
          name: f.name, addressLines: f.address.split(/\n|,\s*/).map((x) => x.trim()).filter(Boolean).slice(0, 3), city: f.city, pincode: f.pincode,
          ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), lat: at.lat, lng: at.lng, feeMinor: Math.round(Number(f.fee || 0) * 100),
          timings: [{ days, startMinute: toMin(f.from), endMinute: toMin(f.to) }], rooms: f.rooms.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 10), paperSize: f.paper,
        },
      });
      router.push("/clinic");
      router.refresh();
    } catch (x) {
      setErr((x as Error).message || t("common.error"));
      setBusy(false);
    }
  }

  return (
    <main id="main" lang={lang} dir={dir} className="mx-auto max-w-xl p-3">
      <IdleWatch />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-[22px] font-semibold">{t("setup.title")}</h1>
        <select aria-label={t("shell.language")} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} className="min-h-10 rounded-md border border-hairline bg-card px-2">
          {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
        </select>
        <SignOut />
      </div>
      <p className="mb-4 text-text-secondary">{t("setup.lead")}</p>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Panel>
          <div className="flex flex-col gap-3">
            <Field label={t("setup.name")}><TextIn name="name" required minLength={2} value={f.name} onChange={set("name")} /></Field>
            <Field label={t("setup.address")}><textarea name="address" required rows={2} value={f.address} onChange={set("address")} className="w-full rounded-lg border border-hairline bg-card p-3 text-[16px]" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("setup.city")}><TextIn name="city" required value={f.city} onChange={set("city")} /></Field>
              <Field label={t("setup.pincode")}><TextIn name="pincode" required inputMode="numeric" pattern="\d{6}" value={f.pincode} onChange={set("pincode")} /></Field>
            </div>
            <Field label={t("setup.phone")}><TextIn name="phone" inputMode="tel" value={f.phone} onChange={set("phone")} /></Field>
            <div className="flex flex-col gap-2">
              <span className="text-[14px] text-text-secondary">{t("setup.location")}</span>
              <div className="flex flex-wrap items-center gap-2">
                <Btn type="button" tone="plain" onClick={locate}>{t("setup.useLocation")}</Btn>
                {loc ? <span className="text-[14px] text-emerald-800">{t("setup.locationSet")}</span> : null}
              </div>
              {!loc ? (
                <div className="grid grid-cols-2 gap-3">
                  <TextIn aria-label="Latitude" name="lat" inputMode="decimal" placeholder="28.61" value={manual.lat} onChange={(e) => setManual((m) => ({ ...m, lat: e.target.value }))} />
                  <TextIn aria-label="Longitude" name="lng" inputMode="decimal" placeholder="77.21" value={manual.lng} onChange={(e) => setManual((m) => ({ ...m, lng: e.target.value }))} />
                </div>
              ) : null}
            </div>
          </div>
        </Panel>
        <Panel title={t("setup.timings")}>
          <fieldset className="mb-3 flex flex-wrap gap-2">
            <legend className="sr-only">{t("setup.timings")}</legend>
            {[0, 1, 2, 3, 4, 5, 6].map((d) => (
              <label key={d} className={`flex min-h-12 min-w-12 cursor-pointer items-center justify-center rounded-lg border px-2 ${days.includes(d) ? "border-[#0b5c4b] bg-emerald-50" : "border-hairline"}`}>
                <input type="checkbox" className="sr-only" checked={days.includes(d)} onChange={() => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))} />
                {t(`day.${d}` as ClinicKey)}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("setup.from")}><TextIn type="time" name="from" required value={f.from} onChange={set("from")} /></Field>
            <Field label={t("setup.to")}><TextIn type="time" name="to" required value={f.to} onChange={set("to")} /></Field>
          </div>
        </Panel>
        <Panel>
          <div className="flex flex-col gap-3">
            <Field label={t("setup.fee")}><TextIn name="fee" required inputMode="numeric" value={f.fee} onChange={set("fee")} /></Field>
            <Field label={t("setup.rooms")}><textarea name="rooms" rows={2} value={f.rooms} onChange={set("rooms")} className="w-full rounded-lg border border-hairline bg-card p-3 text-[16px]" /></Field>
            <Field label={t("setup.paper")}><Pick name="paper" value={f.paper} onChange={set("paper")}><option value="A5">A5</option><option value="A4">A4</option></Pick></Field>
          </div>
        </Panel>
        {err ? <Note tone="error">{err}</Note> : null}
        <Btn type="submit" disabled={busy || days.length === 0}>{t("setup.submit")}</Btn>
      </form>
    </main>
  );
}
