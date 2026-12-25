"use client";
import { useCallback, useEffect, useState } from "react";
import { useClinicT, fill } from "@/lib/clinic/i18n";
import { api, Btn, Field, Note, Panel, TextIn } from "./ui";

interface AlertSettings { phone: string | null; channels: { channel: "WHATSAPP" | "SMS"; optedIn: boolean }[] }

/**
 * Clinic pilot (b) — the doctor's critical alerts on their own phone: verify the work phone by a code, then turn
 * WhatsApp or SMS on. The message never names a patient, test or value. Shown to doctors only (the route is theirs).
 */
export function AlertPhone() {
  const { t } = useClinicT();
  const [s, setS] = useState<AlertSettings | null>(null);
  const [mobile, setMobile] = useState("");
  const [pending, setPending] = useState<{ phoneId: string; sentTo: string } | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<AlertSettings>("/api/clinic/alert-phone").then(setS).catch(() => setS(null)), []);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  const run = (p: Promise<unknown>) => { setErr(null); return p.catch((x) => setErr((x as Error).message)); };
  return (
    <Panel title={t("alerts.title")}>
      <p className="mb-3 text-[14px] text-text-secondary">{t("alerts.note")}</p>
      {err ? <Note tone="error">{err}</Note> : null}
      {s.phone ? <p className="mb-3" data-testid="alert-phone">{fill(t("alerts.phone"), { phone: s.phone })}</p> : pending ? (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(api("/api/account/phones/confirm", { body: { phoneId: pending.phoneId, code } }).then(() => { setPending(null); setCode(""); return load(); })); }}>
          <Field label={fill(t("alerts.code"), { to: pending.sentTo })} className="flex-1"><TextIn name="alertCode" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <Btn type="submit" disabled={code.trim().length !== 6}>{t("alerts.confirm")}</Btn>
        </form>
      ) : (
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(api<{ phoneId: string; sentTo: string }>("/api/account/phones", { body: { phone: mobile } }).then(setPending)); }}>
          <Field label={t("alerts.mobile")} className="flex-1"><TextIn name="alertMobile" inputMode="tel" autoComplete="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} /></Field>
          <Btn type="submit" tone="plain" disabled={mobile.replace(/\D/g, "").length < 10}>{t("alerts.sendCode")}</Btn>
        </form>
      )}
      {s.phone ? (
        <div className="flex flex-wrap gap-2">
          {s.channels.map((c) => (
            <Btn key={c.channel} tone={c.optedIn ? undefined : "plain"} aria-pressed={c.optedIn} data-testid={`alert-${c.channel.toLowerCase()}`}
              onClick={() => void run(api<AlertSettings>("/api/clinic/alert-phone", { method: "PUT", body: { channel: c.channel, optedIn: !c.optedIn } }).then(setS))}>
              {t(c.channel === "WHATSAPP" ? "alerts.whatsapp" : "alerts.sms")}: {t(c.optedIn ? "alerts.on" : "alerts.off")}
            </Btn>
          ))}
        </div>
      ) : null}
    </Panel>
  );
}
