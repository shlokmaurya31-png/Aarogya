"use client";
import { useEffect, useState } from "react";
import { useClinicT } from "@/lib/clinic/i18n";
import { api, Note, Panel } from "./ui";

interface Prefs { phone: string | null; showSenderName: boolean; channels: { channel: "WHATSAPP" | "SMS"; optedIn: boolean }[] }

export function MessagingPrefs() {
  const { t, lang, dir } = useClinicT();
  const [p, setP] = useState<Prefs | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Prefs>("/api/me/messaging").then(setP).catch((x) => setErr((x as Error).message)); }, []);
  async function save(body: Record<string, unknown>) {
    setErr(null);
    try { setP(await api<Prefs>("/api/me/messaging", { method: "PUT", body })); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <div lang={lang} dir={dir} className="mx-auto flex max-w-xl flex-col gap-3 p-3">
      <h1 className="text-[22px] font-semibold">{t("me.title")}</h1>
      <p className="text-text-secondary">{t("me.note")}</p>
      {err ? <Note tone="error">{err}</Note> : null}
      {p && !p.phone ? <Note>{t("me.noPhone")}</Note> : null}
      {p ? (
        <Panel>
          <ul className="flex flex-col gap-1">
            {p.channels.map((c) => (
              <li key={c.channel}>
                <label className="flex min-h-12 items-center justify-between gap-2">
                  <span>{c.channel === "WHATSAPP" ? t("me.whatsapp") : t("me.sms")}{p.phone ? ` · ${p.phone}` : ""}</span>
                  <input type="checkbox" className="size-6" checked={c.optedIn} disabled={!p.phone} onChange={(e) => void save({ channel: c.channel, optedIn: e.target.checked })} />
                </label>
              </li>
            ))}
            <li>
              <label className="flex min-h-12 items-center justify-between gap-2">
                <span>{t("me.showSender")}</span>
                <input type="checkbox" className="size-6" checked={p.showSenderName} disabled={!p.channels.some((c) => c.optedIn)} onChange={(e) => void save({ channel: p.channels.find((c) => c.optedIn)?.channel ?? "WHATSAPP", optedIn: true, showSenderName: e.target.checked })} />
              </label>
            </li>
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
