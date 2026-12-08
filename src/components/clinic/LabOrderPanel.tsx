"use client";
import { useCallback, useEffect, useState } from "react";
import { useClinicT } from "@/lib/clinic/i18n";
import { useLabT, type LabKey } from "@/lib/lab/i18n";
import { api, Btn, Field, Note, Panel, Pick, rupees } from "./ui";

/**
 * Labs — the doctor orders tests from a named lab during the visit (docs/LAB_DESIGN.md §3), prints the requisition
 * for the patient to carry, and sees the verified results of their own requisitions here (a logged read). A critical
 * result is marked; the doctor's alert arrives separately.
 */
interface Labs { demo?: boolean; labs: { facilityId: string; name: string; city: string | null; tests: { id: string; name: string; priceMinor: number }[] }[] }
interface Reqs { requisitions: { id: string; lab: string; status: string; tests: string[]; results: { test: string; value: string; unit: string | null; range: string | null; critical: boolean }[] }[] }

export function LabOrderPanel({ encounterId }: { encounterId: string }) {
  const { t } = useLabT();
  const ct = useClinicT().t;
  const [labs, setLabs] = useState<Labs["labs"]>([]);
  const [demo, setDemo] = useState(false);
  const [reqs, setReqs] = useState<Reqs["requisitions"]>([]);
  const [lab, setLab] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const load = useCallback(() => api<Reqs>(`/api/clinic/visits/${encounterId}/lab-orders`).then((r) => setReqs(r.requisitions)).catch(() => undefined), [encounterId]);
  useEffect(() => {
    api<Labs>("/api/clinic/labs").then((r) => { setLabs(r.labs); setDemo(Boolean(r.demo)); if (r.labs.length === 1) setLab(r.labs[0].facilityId); }).catch(() => undefined);
    void load();
  }, [load]);
  const current = labs.find((l) => l.facilityId === lab);
  async function send() {
    setMsg(null);
    try {
      await api(`/api/clinic/visits/${encounterId}/lab-orders`, { body: { labFacilityId: lab, catalogTestIds: picked } });
      setPicked([]);
      setMsg({ tone: "ok", text: t("order.sent") });
      await load();
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  async function print(id: string) {
    const r = await api<{ downloadUrl: string }>(`/api/clinic/lab-orders/${id}/print`, { body: {} }).catch((x) => { setMsg({ tone: "error", text: x.message }); return null; });
    if (r) window.open(r.downloadUrl, "_blank", "noopener");
  }
  return (
    <Panel title={t("order.title")}>
      <div className="flex flex-col gap-3" data-testid="lab-order">
        {reqs.length === 0 ? <p className="text-[14px] text-text-secondary">{t("order.none")}</p> : null}
        <ul className="flex flex-col gap-2">
          {reqs.map((r) => (
            <li key={r.id} className="rounded-lg border border-hairline p-2 text-[14px]" data-testid="lab-requisition-line">
              <p className="font-medium">{r.lab} · <span data-testid="lab-req-status">{t(`status.${r.status}` as LabKey)}</span></p>
              <p className="text-text-secondary">{r.tests.join(", ")}</p>
              {r.results.length ? (
                <table className="mt-2 w-full">
                  <caption className="sr-only">{t("order.results")}</caption>
                  <tbody>
                    {r.results.map((x, i) => (
                      <tr key={i} className={x.critical ? "font-semibold text-red-800" : ""} data-testid={x.critical ? "lab-critical-result" : undefined}>
                        <th scope="row" className="py-1 text-start font-normal">{x.test}</th>
                        <td className="py-1">{x.value} {x.unit ?? ""}</td>
                        <td className="py-1 text-text-secondary">{x.range ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {r.status === "REQUESTED" || r.status === "ACCEPTED" ? <Btn tone="plain" className="mt-2" onClick={() => void print(r.id)}>{t("order.print")}</Btn> : null}
            </li>
          ))}
        </ul>
        {labs.length ? (
          <>
            <Field label={t("order.lab")}>
              <Pick value={lab} onChange={(e) => { setLab(e.target.value); setPicked([]); }} data-testid="lab-pick">
                <option value="">{t("order.chooseLab")}</option>
                {labs.map((l) => <option key={l.facilityId} value={l.facilityId}>{l.name}{l.city ? `, ${l.city}` : ""}</option>)}
              </Pick>
            </Field>
            {current ? (
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-[14px] text-text-secondary">{t("order.tests")}</legend>
                {current.tests.map((x) => (
                  <label key={x.id} className="flex min-h-12 items-center gap-2 text-[15px] sm:min-h-10">
                    <input type="checkbox" className="h-5 w-5" checked={picked.includes(x.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, x.id] : p.filter((y) => y !== x.id)))} data-testid="lab-test" />
                    <span className="flex-1">{x.name}</span><span className="text-text-secondary">{rupees(x.priceMinor)}</span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            <Btn disabled={!lab || !picked.length} onClick={() => void send()} data-testid="lab-send">{t("order.send")}</Btn>
          </>
        ) : demo ? <p className="text-[15px] text-text-secondary" data-testid="lab-demo">{ct("demo.noLab")}</p> : null}
        {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      </div>
    </Panel>
  );
}
