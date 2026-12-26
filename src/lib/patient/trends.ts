/**
 * The home's vitals and lab trends (docs/UI_RESTORE_DESIGN.md §6): plain values over time. No verdict is drawn from
 * them: no risk level, no score, no "good" or "bad" direction. Client-safe (no server imports).
 */
export interface TrendPoint { at: string; value: number }
export interface Trend {
  key: string;
  /** VITAL: `name` is one of VITAL_KEYS, worded by the screen. LAB: the test's own name, never translated. */
  kind: "VITAL" | "LAB";
  name: string;
  unit: string;
  /** Oldest first. */
  points: TrendPoint[];
  /** The latest reading as written ("118/76", "7.2"). */
  latest: string;
  latestAt: string;
}

export const VITAL_KEYS = ["bp", "hr", "spo2", "temp"] as const;
export type VitalKey = (typeof VITAL_KEYS)[number];

export interface VitalRow { recordedAt: Date; sbp: number | null; dbp: number | null; hr: number | null; spo2: number | null; tempC: number | null }
export interface LabRow { at: Date; test: string; value: string; numericValue: number | null; unit: string | null }

const MAX_POINTS = 20;

export function vitalTrends(rows: VitalRow[]): Trend[] {
  const sorted = [...rows].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const build = (name: VitalKey, unit: string, read: (r: VitalRow) => number | null, text: (r: VitalRow) => string): Trend | null => {
    const with_ = sorted.filter((r) => read(r) !== null).slice(-MAX_POINTS);
    const last = with_.at(-1);
    if (!last) return null;
    return { key: `vital:${name}`, kind: "VITAL", name, unit, points: with_.map((r) => ({ at: r.recordedAt.toISOString(), value: read(r)! })), latest: text(last), latestAt: last.recordedAt.toISOString() };
  };
  return [
    // Blood pressure is only ever shown whole: a reading with one number missing is left out.
    build("bp", "mmHg", (r) => (r.sbp !== null && r.dbp !== null ? r.sbp : null), (r) => `${r.sbp}/${r.dbp}`),
    build("hr", "bpm", (r) => r.hr, (r) => String(r.hr)),
    build("spo2", "%", (r) => r.spo2, (r) => String(r.spo2)),
    build("temp", "°C", (r) => r.tempC, (r) => String(r.tempC)),
  ].filter((t): t is Trend => t !== null);
}

/** A result's number: the structured value, or a plain number typed as text. "<5", "Negative" and "1+" are not numbers. */
export function numberOf(r: Pick<LabRow, "value" | "numericValue">): number | null {
  if (r.numericValue !== null) return r.numericValue;
  return /^\d+(\.\d+)?$/.test(r.value.trim()) ? Number(r.value.trim()) : null;
}

/** One trend per test AND unit (mg/dL and mmol/L are never joined into one line), the most recently measured first. */
export function labTrends(rows: LabRow[]): Trend[] {
  const by = new Map<string, Trend>();
  for (const r of [...rows].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const value = numberOf(r);
    if (value === null) continue;
    const unit = r.unit?.trim() ?? "";
    const key = `lab:${r.test.trim().toLowerCase()}|${unit.toLowerCase()}`;
    const t = by.get(key) ?? { key, kind: "LAB" as const, name: r.test.trim(), unit, points: [], latest: "", latestAt: "" };
    t.points = [...t.points, { at: r.at.toISOString(), value }].slice(-MAX_POINTS);
    t.latest = r.value.trim();
    t.latestAt = r.at.toISOString();
    by.set(key, t);
  }
  return [...by.values()].sort((a, b) => b.latestAt.localeCompare(a.latestAt));
}

/** The change since the reading before, rounded to the values' own precision; null with one reading. */
export function changeOf(t: Trend): number | null {
  if (t.points.length < 2) return null;
  const [a, b] = t.points.slice(-2);
  return Math.round((b.value - a.value) * 100) / 100;
}
