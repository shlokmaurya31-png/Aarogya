import { prisma } from "@/lib/db";
import { LEAD_STAGES } from "./console2";
import { SUPPRESSED, type Shown } from "./metrics/suppress";

/**
 * Command centre §18.8: business and finance.
 *
 *   cost to serve (month, per hospital) = infrastructure share + AI cost
 *     infrastructure share = that month's ACTUAL non-AI CostEntry total × the hospital's share of activity events
 *     AI cost               = ai.requests' cost for the organisation that month (suppressed with its request count)
 *   cost against budget   ACTUAL vs BUDGET per component; forecast = month-to-date × days in month ÷ days elapsed
 *   pipeline              leads by stage, with the expected monthly value (paise) where entered; conversion from one
 *                         stage to the next = leads that ever reached the next ÷ leads that ever reached this one
 *
 * Company numbers (cost, pipeline) are not suppressed (§11); per-hospital AI cost goes with its request count.
 */
const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const nextMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
const usd = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

export async function costAgainstBudget(at: Date) {
  const m = monthStart(at), end = nextMonth(m);
  const rows = await prisma.costEntry.findMany({ where: { month: m }, select: { component: true, kind: true, amountUsd: true } });
  const comps = [...new Set(rows.map((r) => r.component))].sort();
  const get = (c: string, k: string) => usd(rows.find((r) => r.component === c && r.kind === k)?.amountUsd);
  // AI's actual comes from the rollup (micro-USD), not an entry.
  const ai = await prisma.platformMetricDaily.aggregate({ where: { metric: "ai.requests", day: { gte: m, lt: end } }, _sum: { sum: true } });
  const aiUsd = Math.round(Number(ai._sum.sum ?? 0) / 10_000) / 100;
  const daysIn = Math.round((end.getTime() - m.getTime()) / 86_400_000), elapsed = Math.min(daysIn, Math.max(1, Math.ceil((Math.min(at.getTime(), end.getTime()) - m.getTime()) / 86_400_000)));
  const lines = [...new Set([...comps, "AI"])].map((c) => {
    const actual = c === "AI" ? aiUsd : get(c, "ACTUAL"), budget = get(c, "BUDGET");
    return { component: c, actual, budget, forecast: Math.round((actual * daysIn) / elapsed * 100) / 100, plannedForecast: get(c, "FORECAST") };
  });
  const total = (k: "actual" | "budget" | "forecast") => Math.round(lines.reduce((a, l) => a + l[k], 0) * 100) / 100;
  return { month: m.toISOString().slice(0, 7), daysIn, elapsed, lines, actual: total("actual"), budget: total("budget"), forecast: total("forecast"), overBudget: total("budget") > 0 && total("forecast") > total("budget") };
}

export async function unitEconomics(at: Date) {
  const m = monthStart(at), end = nextMonth(m);
  const [entries, activity, ai, orgs] = await Promise.all([
    prisma.costEntry.findMany({ where: { month: m, kind: "ACTUAL", component: { not: "AI" } }, select: { amountUsd: true } }),
    prisma.platformMetricDaily.findMany({ where: { metric: "activity", day: { gte: m, lt: end } }, select: { dims: true, value: true } }),
    prisma.platformMetricDaily.findMany({ where: { metric: "ai.requests", day: { gte: m, lt: end } }, select: { dims: true, value: true, sum: true } }),
    prisma.organization.findMany({ select: { id: true, name: true } }),
  ]);
  const infra = entries.reduce((a, e) => a + Number(e.amountUsd), 0);
  const act = new Map<string, number>(), aiCost = new Map<string, { n: number; micro: number }>();
  for (const r of activity) { const o = (r.dims as Record<string, string>).organizationId; if (o) act.set(o, (act.get(o) ?? 0) + Number(r.value)); }
  for (const r of ai) { const o = (r.dims as Record<string, string>).organizationId; if (!o || o === "none") continue; const x = aiCost.get(o) ?? { n: 0, micro: 0 }; x.n += Number(r.value); x.micro += Number(r.sum ?? 0); aiCost.set(o, x); }
  const totalAct = [...act.values()].reduce((a, v) => a + v, 0);
  const rows = orgs.filter((o) => act.has(o.id) || aiCost.has(o.id)).map((o) => {
    const share = totalAct ? (act.get(o.id) ?? 0) / totalAct : 0;
    const a = aiCost.get(o.id) ?? { n: 0, micro: 0 };
    const aiUsd: Shown = a.n > 0 && a.n < 5 ? SUPPRESSED : Math.round(a.micro / 10_000) / 100;
    const infraShare = Math.round(infra * share * 100) / 100;
    return { organizationId: o.id, name: o.name, activitySharePct: Math.round(share * 1000) / 10, infraUsd: infraShare, aiUsd, costToServeUsd: typeof aiUsd === "number" ? Math.round((infraShare + aiUsd) * 100) / 100 : SUPPRESSED };
  }).sort((x, y) => (typeof y.costToServeUsd === "number" ? y.costToServeUsd : 0) - (typeof x.costToServeUsd === "number" ? x.costToServeUsd : 0));
  return { month: m.toISOString().slice(0, 7), infraUsd: Math.round(infra * 100) / 100, rows };
}

export async function pipeline() {
  const [leads, events] = await Promise.all([
    prisma.platformLead.findMany({ select: { id: true, stage: true, expectedMonthlyValueMinor: true } }),
    prisma.platformLeadEvent.findMany({ select: { leadId: true, toStage: true } }),
  ]);
  const order = LEAD_STAGES.slice(0, 6) as readonly string[]; // LEAD → LIVE (PAUSED and CHURNED aren't steps)
  const reached = new Map<string, Set<string>>();
  for (const l of leads) { const s = reached.get(l.stage) ?? new Set(); s.add(l.id); reached.set(l.stage, s); }
  for (const e of events) { const s = reached.get(e.toStage) ?? new Set(); s.add(e.leadId); reached.set(e.toStage, s); }
  // A lead that reached a later stage also reached every earlier one.
  const ever = order.map((st, i) => new Set(leads.filter((l) => order.slice(i).some((later) => reached.get(later)?.has(l.id))).map((l) => l.id)));
  return {
    byStage: LEAD_STAGES.map((st) => ({ stage: st, leads: leads.filter((l) => l.stage === st).length, valueMinor: leads.filter((l) => l.stage === st).reduce((a, l) => a + (l.expectedMonthlyValueMinor ?? 0), 0) })),
    conversion: order.slice(0, -1).map((st, i) => ({ from: st, to: order[i + 1], reached: ever[i].size, converted: ever[i + 1].size, pct: ever[i].size ? Math.round((ever[i + 1].size / ever[i].size) * 1000) / 10 : null })),
    openValueMinor: leads.filter((l) => !["LIVE", "CHURNED"].includes(l.stage)).reduce((a, l) => a + (l.expectedMonthlyValueMinor ?? 0), 0),
    liveValueMinor: leads.filter((l) => l.stage === "LIVE").reduce((a, l) => a + (l.expectedMonthlyValueMinor ?? 0), 0),
  };
}
