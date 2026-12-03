import type { OpsSummary } from "@/lib/platform/metrics/screensCc";
import { KpiRow, KpiTile, Section, EmptyState } from "./ds";
import { DataTable, type Column, type Row } from "./ds/DataTable";

/**
 * Command centre §18.1: the hospital-operations view (all hospitals, or one hospital's facilities): KPI tiles against
 * the previous period, and a sortable table with every measure in a drill-down drawer. Values arrive suppressed.
 */
type V = number | string | null;
const show = (v: V, unit?: "min" | "pct" | "days" | "inr") => (v === null ? null : typeof v !== "number" ? v : unit === "min" ? `${v} min` : unit === "pct" ? `${v}%` : unit === "days" ? `${v} d` : unit === "inr" ? `₹${Math.round(v / 100).toLocaleString("en-IN")}` : v);
const change = (a: V, b: V) => (typeof a === "number" && typeof b === "number" && b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);

export const OPS_MEASURES: { key: keyof OpsSummary; label: string; unit?: "min" | "pct" | "days" | "inr"; band?: keyof OpsSummary; goodWhen?: "up" | "down" }[] = [
  { key: "opdVisits", label: "OPD visits" }, { key: "opdWaitAvg", label: "OPD wait (check-in to doctor)", unit: "min", band: "opdWaitP50", goodWhen: "down" },
  { key: "edArrivals", label: "ED arrivals" }, { key: "edTriageAvg", label: "ED time to triage", unit: "min", band: "edTriageP50", goodWhen: "down" },
  { key: "edDoctorAvg", label: "ED time to doctor", unit: "min", band: "edDoctorP50", goodWhen: "down" },
  { key: "admissions", label: "Admissions" }, { key: "discharges", label: "Discharges" }, { key: "losDays", label: "Average length of stay", unit: "days", goodWhen: "down" },
  { key: "bedOccupancy", label: "Bed occupancy", unit: "pct" }, { key: "otUtilisation", label: "OT utilisation", unit: "pct" }, { key: "otCases", label: "OT cases" },
  { key: "labTatAvg", label: "Lab turnaround", unit: "min", band: "labTatP50", goodWhen: "down" }, { key: "radTatAvg", label: "Radiology turnaround", unit: "min", band: "radTatP50", goodWhen: "down" },
  { key: "criticalResults", label: "Critical results" }, { key: "criticalAckAvg", label: "Critical result acknowledgement", unit: "min", band: "criticalAckP50", goodWhen: "down" }, { key: "criticalOpen", label: "Critical results unacknowledged", goodWhen: "down" },
  { key: "dispensed", label: "Pharmacy dispensing" }, { key: "medRoundCompletion", label: "Medication-round completion", unit: "pct" },
  { key: "billsRaised", label: "Bills raised" }, { key: "billsRaisedMinor", label: "Billed", unit: "inr" }, { key: "paymentsCollected", label: "Payments collected" }, { key: "collectedMinor", label: "Collected", unit: "inr" },
  { key: "preauthDecided", label: "Pre-auths decided" }, { key: "preauthApproved", label: "Pre-auth approval rate", unit: "pct" }, { key: "preauthTatAvg", label: "Pre-auth turnaround", unit: "min", goodWhen: "down" },
  { key: "appointments", label: "Appointments" }, { key: "noShowRate", label: "No-show rate", unit: "pct", goodWhen: "down" },
];
const KPIS: (keyof OpsSummary)[] = ["opdVisits", "opdWaitAvg", "edArrivals", "edTriageAvg", "admissions", "bedOccupancy", "otUtilisation", "labTatAvg", "criticalAckAvg", "medRoundCompletion", "billsRaisedMinor", "noShowRate"];

export function OpsKpis({ all, prev, hrefFor }: { all: OpsSummary; prev: OpsSummary; hrefFor?: (k: keyof OpsSummary) => string }) {
  return (
    <KpiRow label="Operations key figures">
      {KPIS.map((k) => {
        const m = OPS_MEASURES.find((x) => x.key === k)!;
        const v = all[k] as V, p = prev[k] as V;
        return <KpiTile key={k} testId={`ops-kpi-${k}`} label={m.label} value={show(v, m.unit)} prev={show(p, m.unit)} change={change(v, p)} goodWhen={m.goodWhen} href={hrefFor?.(k)}
          hint={m.band && all[m.band] ? `median ${all[m.band]}` : undefined} />;
      })}
    </KpiRow>
  );
}

export function OpsTable({ caption, rows, hrefFor, testId }: { caption: string; rows: OpsSummary[]; hrefFor?: (key: string) => string; testId?: string }) {
  if (!rows.length) return <EmptyState title="No operations data in this range">Rollups appear once hospitals record activity (the rollup runs hourly; `npm run metrics:backfill` fills history).</EmptyState>;
  const cols: Column[] = [{ key: "label", label: "Name" }, ...OPS_MEASURES.map((m, i) => ({ key: String(m.key), label: m.label, numeric: true, hidden: i > 9 }))];
  const data: Row[] = rows.map((r) => ({
    id: r.key, href: hrefFor?.(r.key),
    cells: { label: r.label, ...Object.fromEntries(OPS_MEASURES.map((m) => [m.key, show(r[m.key] as V, m.unit)])) },
    detail: OPS_MEASURES.flatMap((m) => [{ label: m.label, value: show(r[m.key] as V, m.unit) }, ...(m.band ? [{ label: `${m.label}: median band`, value: (r[m.band] as string | null) ?? null }] : [])]),
  }));
  return <Section title={caption} description="Sort by any column; Columns chooses what shows; Details opens every measure. '<5' means fewer than five behind the number."><DataTable caption={caption} columns={cols} rows={data} testId={testId} /></Section>;
}
