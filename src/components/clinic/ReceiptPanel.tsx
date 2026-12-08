"use client";
import { useEffect, useState } from "react";
import { useClinicT } from "@/lib/clinic/i18n";
import { api, Btn, Field, Note, Panel, Pick, TextIn, rupees } from "./ui";

interface Receipt { number: string | null; issuedAt: string; patient: { name: string; uhid: string }; lines: { description: string; amountMinor: number }[]; totalMinor: number; payments: { method: string; amountMinor: number }[]; dueMinor: number; letterhead: { name?: string; addressLines?: string[] } | null }

/** The visit's receipt (cash or UPI, marked by the clinic) and, for a patient with no Aarogya account, the desk opt-in. */
export function ReceiptPanel({ encounterId, patientId, linked }: { encounterId: string; patientId: string; linked: boolean }) {
  const { t } = useClinicT();
  const [fee, setFee] = useState("");
  const [method, setMethod] = useState<"CASH" | "UPI">("CASH");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opt, setOpt] = useState<{ codeId: string; sentTo: string } | null>(null);
  const [optCode, setOptCode] = useState("");
  const [optOn, setOptOn] = useState(false);
  const [key] = useState(() => `rcpt_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`);

  useEffect(() => {
    api<{ feeMinor: number; existing: { id: string } | null }>(`/api/clinic/visits/${encounterId}/receipt`).then(async (r) => {
      setFee(String(r.feeMinor / 100));
      if (r.existing) setReceipt(await api<Receipt>(`/api/clinic/receipts/${r.existing.id}`));
    }).catch(() => undefined);
  }, [encounterId]);

  async function issue() {
    setBusy(true); setErr(null);
    try {
      const amount = Math.round(Number(fee) * 100);
      const r = await api<{ invoiceId: string }>(`/api/clinic/visits/${encounterId}/receipt`, { body: { lines: [{ description: t("receipt.fee"), amountMinor: amount, category: "CONSULTATION" }], payments: amount > 0 ? [{ method, amountMinor: amount }] : [], idempotencyKey: key } });
      setReceipt(await api<Receipt>(`/api/clinic/receipts/${r.invoiceId}`));
    } catch (x) { setErr((x as Error).message || t("common.error")); }
    setBusy(false);
  }

  return (
    <>
      <Panel title={t("receipt.title")}>
        {receipt ? (
          <div className="print-area" data-testid="receipt">
            <p className="font-semibold">{receipt.letterhead?.name}</p>
            <p className="text-[13px] text-text-secondary">{receipt.letterhead?.addressLines?.join(", ")}</p>
            <p className="mt-2">{receipt.number} · {new Date(receipt.issuedAt).toLocaleString()}</p>
            <p>{receipt.patient.name} · {receipt.patient.uhid}</p>
            <ul className="my-2">{receipt.lines.map((l, i) => <li key={i} className="flex justify-between"><span>{l.description}</span><span>{rupees(l.amountMinor)}</span></li>)}</ul>
            <p className="flex justify-between font-semibold"><span>{t("receipt.total")}</span><span>{rupees(receipt.totalMinor)}</span></p>
            {receipt.payments.map((p, i) => <p key={i} className="flex justify-between text-[14px]"><span>{t("receipt.paid")} · {p.method === "UPI" ? t("receipt.upi") : t("receipt.cash")}</span><span>{rupees(p.amountMinor)}</span></p>)}
            {receipt.dueMinor > 0 ? <p className="flex justify-between text-[14px]"><span>{t("receipt.due")}</span><span>{rupees(receipt.dueMinor)}</span></p> : null}
            <Btn tone="plain" className="mt-3 print:hidden" onClick={() => window.print()}>{t("receipt.print")}</Btn>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("receipt.fee")}><TextIn name="fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} className="w-28" /></Field>
            <Field label=" "><Pick name="method" value={method} onChange={(e) => setMethod(e.target.value as "CASH" | "UPI")} aria-label={t("receipt.title")}><option value="CASH">{t("receipt.cash")}</option><option value="UPI">{t("receipt.upi")}</option></Pick></Field>
            <Btn onClick={() => void issue()} disabled={busy || !fee}>{t("receipt.issue")}</Btn>
          </div>
        )}
        {err ? <div className="mt-2"><Note tone="error">{err}</Note></div> : null}
      </Panel>
      {!linked ? (
        <Panel title={t("messages.title")} className="print:hidden">
          {optOn ? <Note tone="ok">{t("messages.on")}</Note> : opt ? (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); api("/api/clinic/messaging/opt-in/confirm", { body: { codeId: opt.codeId, code: optCode } }).then(() => { setOptOn(true); setOpt(null); }).catch((x) => setErr((x as Error).message)); }}>
              <Field label={`${t("visit.enterCode")} (${opt.sentTo})`}><TextIn inputMode="numeric" maxLength={6} value={optCode} onChange={(e) => setOptCode(e.target.value)} /></Field>
              <Btn type="submit">{t("messages.confirm")}</Btn>
            </form>
          ) : (
            <Btn tone="plain" onClick={() => api<{ codeId: string; sentTo: string }>("/api/clinic/messaging/opt-in", { body: { patientId, channels: ["WHATSAPP", "SMS"] } }).then(setOpt).catch((x) => setErr((x as Error).message))}>{t("messages.sendCode")}</Btn>
          )}
        </Panel>
      ) : null}
    </>
  );
}
