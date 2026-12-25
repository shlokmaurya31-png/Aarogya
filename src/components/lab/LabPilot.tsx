"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLabT } from "@/lib/lab/i18n";
import { api, Btn, Field, Note, Panel, Pick, TextIn } from "@/components/clinic/ui";

/**
 * Clinic pilot (d) — the lab's collection centres, sample labels and receipt by scan, and amending a released result
 * (docs/LAB_DESIGN.md §1, §5, §7). Phone first: 48px targets, the camera only on /lab/receive (its own page policy),
 * always with a typed fallback.
 */

type Msg = { tone: "ok" | "error"; text: string } | null;

/** Opens a PDF made on request (labels) in a new tab. */
export function openPdf(url: string) {
  window.open(url, "_blank", "noopener");
}

// ── Receipt at the lab ───────────────────────────────────────────────────────

interface Dispatch { id: string; code: string; centre: string; sentAt: string; items: { accessionId: string; code: string; uhid: string; samples: { code: string; test: string }[]; received: boolean }[] }

type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => Detector } }

export function ReceiveScreen() {
  const { t } = useLabT();
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [incoming, setIncoming] = useState<Dispatch[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [canScan, setCanScan] = useState<boolean | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const busy = useRef(false);
  const load = useCallback(() => api<{ dispatches: Dispatch[] }>("/api/lab/dispatches").then((r) => setIncoming(r.dispatches)).catch(() => undefined), []);
  // Whether this browser can scan (BarcodeDetector and a camera API); decided after the first paint (no SSR mismatch).
  useEffect(() => { void load().then(() => setCanScan(!!window.BarcodeDetector && !!navigator.mediaDevices?.getUserMedia)); }, [load]);
  const stop = useCallback(() => { stream.current?.getTracks().forEach((x) => x.stop()); stream.current = null; setScanning(false); }, []);
  useEffect(() => stop, [stop]);

  const receive = useCallback(async (value: string, via: "SCAN" | "TYPED") => {
    if (busy.current) return;
    busy.current = true;
    setMsg(null);
    try {
      const r = await api<{ code: string }>("/api/lab/receive", { body: { code: value.trim(), via } });
      setMsg({ tone: "ok", text: t("recv.done", { code: value.trim().toUpperCase() || r.code }) });
      setCode("");
      await load();
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
    busy.current = false;
  }, [load, t]);

  async function scan() {
    if (!window.BarcodeDetector) { setCanScan(false); return; }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    } catch { setCanScan(false); setMsg({ tone: "error", text: t("recv.noCamera") }); return; }
    setScanning(true);
    const det = new window.BarcodeDetector({ formats: ["code_128"] });
    const v = video.current!;
    v.srcObject = stream.current;
    await v.play().catch(() => undefined);
    let last = "";
    const tick = async () => {
      if (!stream.current) return;
      const found = await det.detect(v).catch(() => []);
      const value = found[0]?.rawValue;
      if (value && value !== last) { last = value; await receive(value, "SCAN"); }
      setTimeout(() => void tick(), 300);
    };
    void tick();
  }

  return (
    <div className="flex flex-col gap-3" data-testid="lab-receive">
      <h1 className="text-[18px] font-semibold">{t("nav.receive")}</h1>
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      <Panel title={t("recv.scan")}>
        {canScan === false ? <p className="mb-2 text-[14px] text-text-secondary" data-testid="recv-no-camera">{t("recv.noCamera")}</p> : null}
        <video ref={video} muted playsInline className={scanning ? "mb-2 aspect-video w-full rounded-lg bg-black" : "hidden"} aria-hidden="true" />
        {canScan ? (scanning ? <Btn tone="plain" onClick={stop}>{t("recv.stop")}</Btn> : <Btn onClick={() => void scan()} data-testid="recv-scan">{t("recv.scan")}</Btn>) : null}
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void receive(code, "TYPED"); }}>
          <Field label={t("recv.code")} className="min-w-[14rem] flex-1"><TextIn required name="sampleCode" autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} data-testid="recv-code" /></Field>
          <Btn type="submit" data-testid="recv-submit">{t("recv.submit")}</Btn>
        </form>
      </Panel>
      <Panel title={t("recv.incoming")}>
        {incoming && !incoming.length ? <p className="text-[14px] text-text-secondary">{t("recv.none")}</p> : null}
        {incoming?.map((d) => (
          <section key={d.id} className="mb-3" data-testid="recv-dispatch">
            <h3 className="font-medium">{t("recv.dispatch", { code: d.code, centre: d.centre })}</h3>
            <ul className="text-[14px]">
              {d.items.map((i) => (
                <li key={i.accessionId} className="flex flex-wrap justify-between gap-2 border-b border-hairline py-1 last:border-0">
                  <span>{i.code} · {i.uhid} · {i.samples.map((s) => s.code).join(", ")}</span>
                  <span className={i.received ? "text-[#0b5c4b]" : "text-text-secondary"}>{i.received ? t("recv.got") : t("recv.waiting")}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Panel>
    </div>
  );
}

// ── Centres (the lab's admin, in Tests & team) ───────────────────────────────

export function CentresPanel({ admin }: { admin: boolean }) {
  const { t } = useLabT();
  const [centres, setCentres] = useState<{ id: string; name: string; city: string }[] | null>(null);
  const [f, setF] = useState({ name: "", city: "New Delhi", pincode: "" });
  const [email, setEmail] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Msg>(null);
  const load = useCallback(() => api<{ centres: { id: string; name: string; city: string }[] }>("/api/lab/centres").then((r) => setCentres(r.centres)).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  async function go(url: string, body: unknown, after?: () => void) {
    setMsg(null);
    try { await api(url, { body }); after?.(); setMsg({ tone: "ok", text: t("set.saved") }); await load(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  return (
    <Panel title={t("set.centres")}>
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      <ul className="mb-3 flex flex-col gap-3 text-[14px]">
        {centres?.map((c) => (
          <li key={c.id} data-testid="lab-centre">
            <p className="font-medium">{c.name} · {c.city}</p>
            {admin ? (
              <form className="mt-1 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void go(`/api/lab/centres/${c.id}/team`, { email: email[c.id] ?? "" }, () => setEmail((m) => ({ ...m, [c.id]: "" }))); }}>
                <Field label={t("set.centreStaff", { centre: c.name })} className="min-w-[14rem] flex-1"><TextIn type="email" required value={email[c.id] ?? ""} onChange={(e) => setEmail((m) => ({ ...m, [c.id]: e.target.value }))} /></Field>
                <Btn type="submit" tone="plain">{t("set.add")}</Btn>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
      {admin ? (
        <form className="flex flex-wrap items-end gap-2" data-testid="add-centre" onSubmit={(e) => { e.preventDefault(); void go("/api/lab/centres", f, () => setF({ name: "", city: "New Delhi", pincode: "" })); }}>
          <Field label={t("set.centreName")} className="min-w-[12rem] flex-1"><TextIn required name="centreName" value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
          <Field label={t("setup.city")} className="w-36"><TextIn required name="centreCity" value={f.city} onChange={(e) => setF((x) => ({ ...x, city: e.target.value }))} /></Field>
          <Field label={t("setup.pincode")} className="w-28"><TextIn required name="centrePincode" inputMode="numeric" pattern="\d{6}" value={f.pincode} onChange={(e) => setF((x) => ({ ...x, pincode: e.target.value }))} /></Field>
          <Btn type="submit">{t("set.addCentre")}</Btn>
        </form>
      ) : null}
    </Panel>
  );
}

// ── The bench: labels, routing to a centre, amendment ────────────────────────

export interface BenchTest { orderId: string; name: string; unit: string | null; result: { value: string; status: string } | null; superseded?: { id: string; value: string; version: number }[] }

export function BenchExtras({ id, status, pendingCollection, routed, amendments, tests, pathologist, reload }: { id: string; status: string; pendingCollection: boolean; routed: boolean; amendments: number; tests: BenchTest[]; pathologist: boolean; reload: () => Promise<void> | void }) {
  const { t } = useLabT();
  const [centres, setCentres] = useState<{ id: string; name: string }[]>([]);
  const [amend, setAmend] = useState({ orderId: tests[0]?.orderId ?? "", value: "", reason: "" });
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (pendingCollection && !routed) api<{ centres: { id: string; name: string }[] }>("/api/lab/centres").then((r) => setCentres(r.centres)).catch(() => undefined); }, [pendingCollection, routed]);
  async function post(path: string, body: unknown, ok?: string) {
    setBusy(true);
    setMsg(null);
    try { await api(`/api/lab/accessions/${id}/${path}`, { body }); if (ok) setMsg({ tone: "ok", text: ok }); await reload(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
    setBusy(false);
  }
  return (
    <div className="flex flex-col gap-3">
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      <div className="flex flex-wrap items-end gap-2">
        <Btn tone="plain" onClick={() => openPdf(`/api/lab/accessions/${id}/labels`)} data-testid="acc-labels">{t("acc.labels")}</Btn>
        {pendingCollection && !routed && centres.length ? (
          <Field label={t("acc.route")} className="min-w-[12rem]">
            <Pick value="" onChange={(e) => { if (e.target.value) void post("route-to", { centreFacilityId: e.target.value }); }} data-testid="acc-route">
              <option value="">{t("acc.routeLab")}</option>
              {centres.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Pick>
          </Field>
        ) : null}
      </div>
      {routed && status === "OPEN" ? <p className="text-[14px] text-text-secondary" data-testid="acc-routed">{t("acc.routed")}</p> : null}
      {amendments > 0 ? <p className="w-fit rounded bg-amber-100 px-2 py-0.5 text-[14px] font-semibold text-amber-900" data-testid="acc-amended">{t("acc.amended")}</p> : null}
      {status === "RELEASED" && pathologist ? (
        <Panel title={t("acc.amend")}>
          <form className="flex flex-col gap-3" data-testid="acc-amend" onSubmit={(e) => { e.preventDefault(); void post("amend", amend, t("acc.amendDone")).then(() => setAmend((a) => ({ ...a, value: "", reason: "" }))); }}>
            <Field label={t("acc.amendTest")}>
              <Pick value={amend.orderId} onChange={(e) => setAmend((a) => ({ ...a, orderId: e.target.value }))}>
                {tests.map((x) => <option key={x.orderId} value={x.orderId}>{x.name}{x.result ? ` (${x.result.value}${x.unit ? ` ${x.unit}` : ""})` : ""}</option>)}
              </Pick>
            </Field>
            <Field label={t("acc.amendValue")}><TextIn required name="amendValue" inputMode="decimal" value={amend.value} onChange={(e) => setAmend((a) => ({ ...a, value: e.target.value }))} /></Field>
            <Field label={t("acc.amendReason")}><TextIn required minLength={5} name="amendReason" value={amend.reason} onChange={(e) => setAmend((a) => ({ ...a, reason: e.target.value }))} /></Field>
            <Btn type="submit" tone="danger" disabled={busy} data-testid="acc-amend-submit">{t("acc.amendSubmit")}</Btn>
          </form>
        </Panel>
      ) : null}
    </div>
  );
}

// ── The collection centre's screen ───────────────────────────────────────────

interface Queue { accessions: { id: string; code: string; name: string; uhid: string; age: number | null; sex: string; tests: string[]; collected: boolean; samples: string[] }[] }
interface DispatchList { id: string; code: string; sentAt: string; centre: string; items: { accessionId: string; code: string; uhid: string; samples: { code: string; sample: string | null; test: string }[]; received: boolean }[] }

export function CentreScreen() {
  const { t } = useLabT();
  const [q, setQ] = useState<Queue | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [list, setList] = useState<DispatchList | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const load = useCallback(() => api<Queue>("/api/lab/centre/queue").then(setQ).catch((x) => setMsg({ tone: "error", text: x.message })), []);
  useEffect(() => { void load(); }, [load]);
  async function collect(id: string) {
    setMsg(null);
    try { await api(`/api/lab/centre/accessions/${id}/collected`, { body: {} }); await load(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  async function send() {
    setMsg(null);
    const ids = Object.entries(pick).filter(([, v]) => v).map(([k]) => k);
    try { setList(await api<DispatchList>("/api/lab/centre/dispatches", { body: { accessionIds: ids } })); setPick({}); await load(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  const who = (x: { name: string; age: number | null; sex: string }) => `${x.name}${x.age !== null ? `, ${x.age}` : ""}${x.sex ? ` ${x.sex.charAt(0)}` : ""}`;
  return (
    <div className="flex flex-col gap-3" data-testid="centre-screen">
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      {list ? (
        <Panel title={t("centre.list", { code: list.code })}>
          <div data-testid="dispatch-list">
            <p className="text-[14px] text-text-secondary">{t("centre.sent")} · {list.centre}</p>
            <table className="mt-2 w-full text-[14px]">
              <tbody>
                {list.items.map((i) => (
                  <tr key={i.accessionId} className="border-b border-hairline last:border-0">
                    <th scope="row" className="py-1 text-start font-normal">{i.code} · {i.uhid}</th>
                    <td className="py-1">{i.samples.map((s) => `${s.code} (${s.test})`).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Btn tone="plain" className="mt-2 print:hidden" onClick={() => window.print()}>{t("centre.print")}</Btn>
        </Panel>
      ) : null}
      <Panel title={t("centre.queue")}>
        {q && !q.accessions.length ? <p className="text-[14px] text-text-secondary">{t("centre.none")}</p> : null}
        <ul className="flex flex-col divide-y divide-hairline">
          {q?.accessions.map((a) => (
            <li key={a.id} className="flex flex-col gap-2 py-2" data-testid="centre-accession">
              <p className="font-medium">{who(a)} · {a.uhid}</p>
              <p className="text-[13px]">{a.tests.join(", ")}</p>
              <div className="flex flex-wrap items-center gap-2">
                {!a.collected ? <Btn onClick={() => void collect(a.id)} data-testid="centre-collected">{t("acc.collected")}</Btn> : null}
                <Btn tone="plain" onClick={() => openPdf(`/api/lab/centre/accessions/${a.id}/labels`)} data-testid="centre-labels">{t("acc.labels")}</Btn>
                {a.collected ? (
                  <label className="flex min-h-12 items-center gap-2 text-[14px]">
                    <input type="checkbox" className="h-5 w-5" checked={!!pick[a.id]} onChange={(e) => setPick((p) => ({ ...p, [a.id]: e.target.checked }))} data-testid="centre-pick" />
                    {t("centre.select", { code: a.code })}
                  </label>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {Object.values(pick).some(Boolean) ? <Btn className="mt-2" onClick={() => void send()} data-testid="centre-send">{t("centre.send")}</Btn> : null}
      </Panel>
    </div>
  );
}
