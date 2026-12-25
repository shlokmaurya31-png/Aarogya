"use client";
import { ChartCard } from "./ds/ChartCard";

/**
 * Console 2 (§12): a chart of an already-suppressed series, with a table toggle showing the same data. Since the
 * command centre it is the design system's ChartCard (one look everywhere): a "<5" point is a gap in the chart and
 * "<5" in the table.
 */
type Point = { t: string; value: number | "<5"; sum?: number | "<5" };
export function MetricChart({ title, points, kind = "line", unit }: { title: string; points: Point[]; kind?: "line" | "bar"; unit?: "usd" }) {
  const data = points.map((p) => ({ t: p.t, v: unit === "usd" ? (typeof p.value === "number" ? (p.sum ?? null) : p.value) : p.value }));
  return <ChartCard title={title} kind={kind} unit={unit} data={data as never} series={[{ key: "v", label: unit === "usd" ? "Cost" : "Value" }]} />;
}
