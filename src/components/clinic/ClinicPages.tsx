"use client";
import { useCallback, useEffect, useState } from "react";
import { useClinicT } from "@/lib/clinic/i18n";
import { api, Btn, Field, Note, Panel, TextIn, rupees } from "./ui";
import { ClinicBasics } from "./PilotKit";
import { AlertPhone } from "./AlertPhone";

/** Clinic first — follow-ups, the day's close and reports, and settings. */

interface Fu { id: string; dueOn: string; overdue: boolean; name: string; age: number | null; sex: string; reminded: boolean; version: number }

export function FollowUpsPage() {
  const { t } = useClinicT();
  const [range, setRange] = useState<"today" | "week">("week");
  const [rows, setRows] = useState<Fu[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<{ followUps: Fu[] }>(`/api/clinic/follow-ups?range=${range}`).then((r) => setRows(r.followUps)).catch((x) => setErr((x as Error).message)), [range]);
  useEffect(() => { void load(); }, [load]);
  async function change(f: Fu, to: "DONE" | "CANCELLED") {
    try { await api(`/api/clinic/follow-ups/${f.id}`, { method: "PATCH", body: { to, version: f.version } }); await load(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <Panel title={t("fu.title")} actions={<Btn tone="plain" onClick={() => setRange(range === "week" ? "today" : "week")}>{range === "week" ? t("nav.today") : t("fu.week")}</Btn>}>
      {err ? <Note tone="error">{err}</Note> : null}
      {!rows ? <p>{t("common.loading")}</p> : rows.length === 0 ? <p className="text-text-secondary">{t("fu.empty")}</p> : (
        <ul className="flex flex-col gap-2">
          {rows.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline p-2">
              <span className="flex-1">{f.name} · {f.age ?? "?"} · {f.sex.charAt(0)}<br /><span className={`text-[13px] ${f.overdue ? "font-semibold text-red-800" : "text-text-secondary"}`}>{f.dueOn}{f.overdue ? ` · ${t("fu.overdue")}` : ""}</span></span>
              <Btn tone="plain" onClick={() => void change(f, "DONE")}>{t("fu.done")}</Btn>
              <Btn tone="plain" onClick={() => void change(f, "CANCELLED")}>{t("fu.cancel")}</Btn>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

interface Day { day: string; receipts: number; visits: number; byMethod: Record<string, { count: number; amountMinor: number }>; totalMinor: number; closedAt: string | null }

export function DayPage() {
  const { t } = useClinicT();
  const [d, setD] = useState<Day | null>(null);
  const [rep, setRep] = useState<{ day: string; visits: number; cashMinor: number; upiMinor: number }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => Promise.all([api<Day>("/api/clinic/day"), api<{ days: typeof rep }>("/api/clinic/reports")]).then(([day, r]) => { setD(day); setRep(r.days); }).catch((x) => setErr((x as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="flex flex-col gap-3">
      <Panel title={`${t("nav.day")} · ${d?.day ?? ""}`}>
        {err ? <Note tone="error">{err}</Note> : null}
        {d ? (
          <>
            <dl className="grid grid-cols-2 gap-2 text-[15px]">
              <dt>{t("dayClose.visits")}</dt><dd className="text-end">{d.visits}</dd>
              <dt>{t("dayClose.receipts")}</dt><dd className="text-end">{d.receipts}</dd>
              <dt>{t("receipt.cash")}</dt><dd className="text-end">{rupees(d.byMethod.CASH?.amountMinor ?? 0)}</dd>
              <dt>{t("receipt.upi")}</dt><dd className="text-end">{rupees(d.byMethod.UPI?.amountMinor ?? 0)}</dd>
              <dt className="font-semibold">{t("dayClose.total")}</dt><dd className="text-end font-semibold" data-testid="day-total">{rupees(d.totalMinor)}</dd>
            </dl>
            <div className="mt-3">
              {d.closedAt ? <Note tone="ok">{t("dayClose.closed")}</Note> : <Btn onClick={() => api("/api/clinic/day", { body: {} }).then(load).catch((x) => setErr((x as Error).message))}>{t("dayClose.close")}</Btn>}
            </div>
          </>
        ) : <p>{t("common.loading")}</p>}
      </Panel>
      <Panel title={t("dayClose.report")}>
        <table className="w-full text-[14px]">
          <thead><tr className="text-start text-text-secondary"><th className="text-start" scope="col">{t("nav.day")}</th><th scope="col">{t("dayClose.visits")}</th><th scope="col">{t("receipt.cash")}</th><th scope="col">{t("receipt.upi")}</th></tr></thead>
          <tbody>{rep.map((r) => <tr key={r.day}><th scope="row" className="text-start font-normal">{r.day}</th><td className="text-center">{r.visits}</td><td className="text-end">{rupees(r.cashMinor)}</td><td className="text-end">{rupees(r.upiMinor)}</td></tr>)}</tbody>
        </table>
      </Panel>
    </div>
  );
}

interface Settings { name: string; letterhead: { name: string; addressLines: string[]; phone?: string }; tokenPrefix: string; paperSize: string; aiEnabled: boolean; rooms: { id: string; name: string }[]; version: number; location: { id: string; feeMinor: number | null } | null }
interface Member { membershipId: string; name: string; role: string; admin: boolean }

export function SettingsPage() {
  const { t } = useClinicT();
  const [s, setS] = useState<Settings | null>(null);
  const [team, setTeam] = useState<Member[]>([]);
  const [email, setEmail] = useState("");
  const [room, setRoom] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => Promise.all([api<Settings>("/api/clinic/settings"), api<{ team: Member[] }>("/api/clinic/team")]).then(([st, tm]) => { setS(st); setTeam(tm.team); }).catch((x) => setErr((x as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  const act = (p: Promise<unknown>) => p.then(load).catch((x) => setErr((x as Error).message));
  return (
    <div className="flex flex-col gap-3">
      {err ? <Note tone="error">{err}</Note> : null}
      {s ? (
        <Panel title={t("settings.letterhead")}>
          <p className="font-semibold">{s.letterhead.name}</p>
          <p className="text-text-secondary">{s.letterhead.addressLines.join(", ")}</p>
          <p className="mt-2 text-[14px]">{s.rooms.map((r) => r.name).join(" · ")}</p>
          <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(api("/api/clinic/settings", { method: "PATCH", body: { version: s.version, addRoom: room } }).then(() => setRoom(""))); }}>
            <Field label={t("settings.addRoom")}><TextIn value={room} onChange={(e) => setRoom(e.target.value)} /></Field>
            <Btn tone="plain" type="submit" disabled={!room.trim()}>{t("settings.add")}</Btn>
          </form>
          {!s.aiEnabled ? <p className="mt-3 text-[14px] text-text-secondary">{t("settings.aiOff")}</p> : null}
        </Panel>
      ) : null}
      {s ? <ClinicBasics key={s.version} settings={s} reload={() => void load()} /> : null}
      <AlertPhone />
      <Panel title={t("settings.team")}>
        <ul className="flex flex-col gap-2">
          {team.map((m) => (
            <li key={m.membershipId} className="flex items-center gap-2">
              <span className="flex-1">{m.name} · {t(m.role === "FRONT_DESK" ? "settings.roleDesk" : "settings.roleDoctor")}{m.admin ? ` · ${t("settings.admin")}` : ""}</span>
              {!m.admin ? <Btn tone="danger" onClick={() => void act(api(`/api/clinic/team/${m.membershipId}`, { method: "DELETE" }))}>{t("settings.remove")}</Btn> : null}
            </li>
          ))}
        </ul>
        <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(api("/api/clinic/team", { body: { email } }).then(() => setEmail(""))); }}>
          <Field label={t("settings.addByEmail")} className="flex-1"><TextIn type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Btn tone="plain" type="submit" disabled={!email}>{t("settings.add")}</Btn>
        </form>
      </Panel>
    </div>
  );
}
