import type { Filters, Range } from "./query";
import { opsData, patientPlatformData, type OpsSummary } from "./screensCc";

/**
 * Command centre §18: CSV exports of the new screens. The same suppressed builders as the pages ("<5" passes through
 * as text); one row per section, key and measure. The export route records each one (audit row and event) first.
 */
export const CC_EXPORTS = ["operations", "patient-platform"] as const;
export type CcExport = (typeof CC_EXPORTS)[number];
const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function opsCsvRows(section: string, s: OpsSummary): string[][] {
  return Object.entries(s).filter(([k]) => k !== "key" && k !== "label").map(([k, v]) => [section, s.label, k, cell(v)]);
}

export async function ccExportRows(view: CcExport, r: Range, f: Filters): Promise<string[][]> {
  const out: string[][] = [["section", "key", "measure", "value"]];
  if (view === "operations") {
    const d = await opsData(r, f, f.organizationId ? "facilityId" : "organizationId");
    out.push(...opsCsvRows("all", d.all), ...opsCsvRows("previous period", d.prev), ...d.rows.flatMap((x) => opsCsvRows(f.organizationId ? "facility" : "organisation", x)));
    return out;
  }
  const d = await patientPlatformData(r, f);
  for (const [section, v] of Object.entries(d)) {
    const o = v as unknown as Record<string, unknown> | null;
    if (o && typeof o === "object" && Array.isArray((o as { cells?: unknown }).cells)) {
      for (const c of (o as { cells: { key: string; value: unknown }[] }).cells) out.push([section, c.key, "count", cell(c.value)]);
      out.push([section, "total", "count", cell((o as { total: unknown }).total)]);
    } else if (Array.isArray(o)) for (const p of o as { t: string; value: unknown }[]) out.push([section, p.t, "count", cell(p.value)]);
    else if (o && typeof o === "object" && "value" in o) out.push([section, "", "count", cell((o as { value: unknown }).value)]);
    else out.push([section, "", "value", cell(o)]);
  }
  return out;
}
