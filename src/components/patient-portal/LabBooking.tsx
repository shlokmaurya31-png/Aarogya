"use client";
import { useCallback, useEffect, useState } from "react";
import { useLabT, type LabKey } from "@/lib/lab/i18n";
import { api, Btn, Field, Note, Panel, Pick, TextIn, rupees } from "@/components/clinic/ui";

/**
 * Labs — a person books a lab test for themselves, or for a family member who gave them BOOK (docs/LAB_DESIGN.md §3).
 * The price is the lab's own, paid to the lab (never through Aarogya). Home collection only where the lab collects;
 * the address is sealed and deleted 30 days after the visit. Once verified, the report opens from the booking.
 */
interface Member { personId: string; name: string; permissions: string[]; categories: string[] }
interface Lab { facilityId: string; name: string; city: string | null; nabl: boolean; homeCollection: boolean; tests: { id: string; name: string; priceMinor: number }[] }
interface Booking { id: string; lab: string; tests: string[]; slotStart: string; homeCollection: boolean; status: string; reportReady?: boolean; amended?: boolean }
interface Order { requisitionId: string; labFacilityId: string; lab: string; doctor: string; tests: string[]; totalMinor: number }

const SLOTS = Array.from({ length: 25 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const tomorrow = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + 86_400_000));

export function LabBookingScreen() {
  const { t, lang, dir } = useLabT();
  const [members, setMembers] = useState<Member[]>([]);
  const [labs, setLabs] = useState<Lab[]>([]);
  const [loaded, setLoaded] = useState<{ who: string; rows: Booking[] } | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [f, setF] = useState({ forWhom: "", pincode: "", lab: "", day: tomorrow(), time: "09:00", home: false, address: "" });
  const [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const loadMine = useCallback((who: string) => api<{ bookings: Booking[]; orders: Order[] }>(`/api/patient/lab-bookings${who ? `?memberPersonId=${encodeURIComponent(who)}` : ""}`).then((r) => { setLoaded({ who, rows: r.bookings }); setOrders(r.orders); }).catch(() => setLoaded({ who, rows: [] })), []);
  useEffect(() => {
    api<{ members: Member[] }>("/api/patient/person/home").then((h) => setMembers(h.members.filter((m) => m.permissions.includes("BOOK")))).catch(() => undefined);
  }, []);
  useEffect(() => { void loadMine(f.forWhom); }, [f.forWhom, loadMine]);
  // Only the chosen person's list: while another person's is still showing, nothing in it can be opened for this one.
  const mine = loaded && loaded.who === f.forWhom ? loaded.rows : null;
  useEffect(() => {
    const pin = /^\d{6}$/.test(f.pincode) ? `?pincode=${f.pincode}` : "";
    api<{ labs: Lab[] }>(`/api/patient/labs${pin}`).then((r) => setLabs(r.labs)).catch(() => undefined);
  }, [f.pincode]);
  const lab = labs.find((l) => l.facilityId === f.lab);
  const total = order ? order.totalMinor : (lab?.tests ?? []).filter((x) => picked.includes(x.id)).reduce((s, x) => s + x.priceMinor, 0);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function book(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/patient/lab-bookings", {
        body: {
          labFacilityId: f.lab, ...(order ? { requisitionId: order.requisitionId } : { catalogTestIds: picked }), slotStart: new Date(`${f.day}T${f.time}:00+05:30`).toISOString(),
          ...(f.forWhom ? { memberPersonId: f.forWhom } : {}),
          ...(f.home ? { homeCollection: true, pincode: f.pincode, address: f.address } : {}),
        },
      });
      setPicked([]);
      setOrder(null);
      setMsg({ tone: "ok", text: t("book.done") });
      await loadMine(f.forWhom);
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
    setBusy(false);
  }
  const when = (iso: string) => new Date(iso).toLocaleString(`${lang}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div lang={lang} dir={dir} className="mx-auto flex max-w-2xl flex-col gap-3">
      <h1 className="text-[22px] font-semibold leading-tight tracking-tight sm:text-[24px]">{t("book.title")}</h1>
      {orders.length ? (
        <ul className="flex flex-col gap-2">
          {orders.map((o) => (
            <li key={o.requisitionId} className="rounded-xl border border-hairline bg-card p-3" data-testid="doctor-order">
              <p className="font-medium">{t("book.fromDoctor", { doctor: o.doctor, lab: o.lab })}</p>
              <p className="text-[14px] text-text-secondary">{o.tests.join(", ")}</p>
              <Btn tone="plain" className="mt-2" onClick={() => { setOrder(o); setF((x) => ({ ...x, lab: o.labFacilityId })); setPicked([]); }} data-testid="book-order">{t("book.bookThis")}</Btn>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={book} className="flex flex-col gap-3" data-testid="lab-book">
        {members.length ? (
          <Field label={t("book.for")}>
            <Pick value={f.forWhom} onChange={set("forWhom")} data-testid="book-for">
              <option value="">{t("book.me")}</option>
              {members.map((m) => <option key={m.personId} value={m.personId}>{m.name}</option>)}
            </Pick>
          </Field>
        ) : null}
        <Field label={t("book.pincodeSearch")}><TextIn inputMode="numeric" pattern="\d{6}" value={f.pincode} onChange={set("pincode")} data-testid="book-pincode" /></Field>
        <Field label={t("book.lab")}>
          <Pick required value={f.lab} onChange={(e) => { setF((x) => ({ ...x, lab: e.target.value })); setPicked([]); setOrder(null); }} data-testid="book-lab">
            <option value="">—</option>
            {labs.map((l) => <option key={l.facilityId} value={l.facilityId}>{l.name}{l.city ? `, ${l.city}` : ""}{l.nabl ? " · NABL" : ""}</option>)}
          </Pick>
        </Field>
        {order ? <p className="text-[15px]" data-testid="order-tests">{order.tests.join(", ")}</p> : lab ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-[14px] text-text-secondary">{t("book.tests")}</legend>
            {lab.tests.map((x) => (
              <label key={x.id} className="flex min-h-12 items-center gap-2 text-[15px]">
                <input type="checkbox" className="h-5 w-5" checked={picked.includes(x.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, x.id] : p.filter((y) => y !== x.id)))} data-testid="book-test" />
                <span className="flex-1">{x.name}</span><span className="text-text-secondary">{rupees(x.priceMinor)}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("book.when")}><TextIn type="date" required value={f.day} min={tomorrow()} onChange={set("day")} /></Field>
          <div className="flex flex-col justify-end"><Pick aria-label={t("book.when")} value={f.time} onChange={set("time")}>{SLOTS.map((s) => <option key={s} value={s}>{s}</option>)}</Pick></div>
        </div>
        {lab?.homeCollection ? (
          <label className="flex min-h-12 items-center gap-2 text-[15px]">
            <input type="checkbox" className="h-5 w-5" checked={f.home} onChange={(e) => setF((x) => ({ ...x, home: e.target.checked }))} data-testid="book-home" />{t("book.home")}
          </label>
        ) : null}
        {f.home ? <Field label={t("book.address")}><textarea required minLength={10} value={f.address} onChange={set("address")} rows={2} className="min-h-12 w-full rounded-2xl border border-hairline-strong bg-card px-3 py-2 text-[16px]" data-testid="book-address" /></Field> : null}
        {picked.length || order ? <p className="text-[15px] font-medium">{t("book.total", { amount: rupees(total) })}</p> : null}
        <p className="text-[13px] text-text-secondary">{t("book.reportNote")}</p>
        {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
        <Btn type="submit" disabled={busy || !f.lab || (!order && !picked.length)} data-testid="book-submit">{t("book.submit")}</Btn>
      </form>
      <Panel title={t("book.mine")}>
        {mine && !mine.length ? <p className="text-[14px] text-text-secondary">{t("book.none")}</p> : null}
        <ul className="flex flex-col divide-y divide-hairline">
          {mine?.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 py-2 text-[14px]" data-testid="my-lab-booking">
              <span className="flex-1">{b.lab} · {when(b.slotStart)} · {b.tests.join(", ")}</span>
              <span data-testid="booking-status">{t(`status.${b.status}` as LabKey)}</span>
              {b.amended ? <span className="rounded bg-amber/10 px-2 py-0.5 text-[13px] font-semibold text-amber" data-testid="report-amended">{t("book.amended")}</span> : null}
              {b.reportReady ? <Btn tone="plain" data-testid="open-report" onClick={() => void api<{ downloadUrl: string }>(`/api/patient/lab-bookings/${b.id}/report${f.forWhom ? `?memberPersonId=${encodeURIComponent(f.forWhom)}` : ""}`).then((r) => window.open(r.downloadUrl, "_blank", "noopener")).catch((x) => setMsg({ tone: "error", text: x.message }))}>{t("book.openReport")}</Btn> : null}
              {b.status === "REQUESTED" ? <Btn tone="plain" onClick={() => void api(`/api/patient/lab-bookings/${b.id}`, { method: "DELETE" }).then(() => loadMine(f.forWhom)).catch((x) => setMsg({ tone: "error", text: x.message }))}>{t("book.cancel")}</Btn> : null}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
