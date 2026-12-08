"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLabT } from "@/lib/lab/i18n";
import { api } from "./ui";

/** Labs — the ordering doctor's critical lab alerts, at the top of the Today board (none: nothing shown). */
export function LabAlerts() {
  const { t } = useLabT();
  const [alerts, setAlerts] = useState<{ id: string; kind?: "CRITICAL" | "AMENDED"; body: string | null; href: string | null }[]>([]);
  useEffect(() => { api<{ alerts: typeof alerts }>("/api/clinic/lab-alerts").then((r) => setAlerts(r.alerts)).catch(() => undefined); }, []);
  if (!alerts.length) return null;
  return (
    <section role="alert" aria-label={t("alert.title")} className="mb-3 rounded-xl border border-red-300 bg-red-50 p-3" data-testid="lab-alerts">
      <h2 className="mb-2 text-[16px] font-semibold text-red-900">{t("alert.title")}</h2>
      <ul className="flex flex-col gap-2">
        {alerts.map((a) => (
          <li key={a.id} className="text-[14px] text-red-900">
            {a.href ? <Link href={a.href} onClick={() => void api(`/api/clinic/lab-alerts/${a.id}`, { body: {} }).catch(() => undefined)} className="inline-flex min-h-12 items-center underline sm:min-h-10" data-testid={a.kind === "AMENDED" ? "lab-amended-alert" : "lab-alert"}>{t(a.kind === "AMENDED" ? "alert.amended" : "alert.open")}</Link> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
