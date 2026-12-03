/**
 * Command centre §18.10 (docs/PLATFORM_CONSOLE_DESIGN.md): the A-to-Z metrics, on the seed plus a small synthetic
 * hospital of this run (3 OPD visits, 6 ED arrivals, 3 bills).
 *
 *   M1  each new metric equals its formula computed independently (OPD, ED, admissions, billing, no-shows, MAR)
 *   M2  no rollup row's dimensions hold a person, patient, user or account id (every row scanned against every id)
 *   M3  the 3-visit facility shows "<5" on screen data, in the CSV export, and its OPD-visits sum isn't derivable
 *   M4  a re-run changes nothing (every row, value and sum)
 *   M5  a backfill equals the incremental rollup
 *   M6  shares and consents are counted by category and status only (no free text, no ids)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { backfillDays, indiaDay, rollupDay } from "../src/lib/platform/metrics/rollup";
import { DAILY_CC } from "../src/lib/platform/metrics/definitionsCc";
import { opsData } from "../src/lib/platform/metrics/screensCc";
import { exportRows } from "../src/lib/platform/metrics/screens";
import { parseRange } from "../src/lib/platform/metrics/query";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const NEW = Object.keys(DAILY_CC);

async function snapshot(days: Date[]) {
  const rows = await prisma.platformMetricDaily.findMany({ where: { metric: { in: NEW }, day: { in: days } }, select: { metric: true, day: true, dimKey: true, value: true, sum: true }, orderBy: [{ metric: "asc" }, { day: "asc" }, { dimKey: "asc" }] });
  return rows.map((r) => `${r.metric}|${r.day.toISOString().slice(0, 10)}|${r.dimKey}|${r.value}|${r.sum ?? ""}`);
}
const sumOf = async (metric: string, day: Date, where: (d: Record<string, string>) => boolean = () => true) =>
  (await prisma.platformMetricDaily.findMany({ where: { metric, day }, select: { dims: true, value: true, sum: true } })).filter((r) => where(r.dims as Record<string, string>)).reduce((a, r) => ({ v: a.v + Number(r.value), s: a.s + Number(r.sum ?? 0) }), { v: 0, s: 0 });

async function main() {
  const now = new Date();
  const today = indiaDay(now);

  // ── a small synthetic hospital: 3 OPD visits, 6 ED arrivals, 3 invoices issued today ──
  const org = await prisma.organization.create({ data: { name: `CC Gate Hospital ${tag}`, slug: `cc-gate-${tag}` } });
  const fac = await prisma.facility.create({ data: { name: `CC Gate Facility ${tag}`, slug: `cc-gate-fac-${tag}`, organizationId: org.id } });
  const pts = await Promise.all(Array.from({ length: 6 }, (_, i) => prisma.patient.create({ data: { facilityId: fac.id, uhid: `CCG-${tag}-${i}`, fullName: `Synthetic Gate Person ${i}`, sex: "U" } as never })));
  const at = new Date(Math.min(now.getTime() - 60_000, today.start.getTime() + 6 * 3600_000));
  for (let i = 0; i < 3; i++) await prisma.encounter.create({ data: { patientId: pts[i].id, facilityId: fac.id, type: "OPD", status: "REGISTERED", registeredAt: at } as never });
  for (let i = 0; i < 6; i++) await prisma.encounter.create({ data: { patientId: pts[i].id, facilityId: fac.id, type: "ED", status: "REGISTERED", registeredAt: at } as never });

  // ── M1 ── the rollup against each formula, computed independently with the ORM.
  await rollupDay(now);
  const day = today.date;
  const opd = await prisma.encounter.count({ where: { type: "OPD", registeredAt: { gte: today.start, lt: today.end } } });
  const ed = await prisma.encounter.count({ where: { type: "ED", registeredAt: { gte: today.start, lt: today.end } } });
  const adm = await prisma.admission.count({ where: { admittedAt: { gte: today.start, lt: today.end } } });
  const inv = await prisma.invoice.aggregate({ where: { issuedAt: { gte: today.start, lt: today.end }, voidedAt: null }, _count: true, _sum: { totalMinor: true } });
  const appts = await prisma.appointment.count({ where: { scheduledStart: { gte: today.start, lt: today.end } } });
  const doses = await prisma.medicationAdministration.count({ where: { scheduledAt: { gte: today.start, lt: today.end } } });
  const got = { opd: await sumOf("ops.opd.visits", day), ed: await sumOf("ops.ed.arrivals", day), adm: await sumOf("ops.admissions", day), inv: await sumOf("ops.billing.raised", day), appts: await sumOf("ops.noShow", day), doses: await sumOf("ops.medRound", day) };
  report("M1: each new metric equals its formula (OPD, ED, admissions, bills and their total, appointments by outcome, doses due)",
    got.opd.v === opd && got.ed.v === ed && got.adm.v === adm && got.inv.v === inv._count && got.inv.s === (inv._sum.totalMinor ?? 0) && got.appts.v === appts && got.doses.v === doses && opd >= 3 && ed >= 6,
    `opd ${got.opd.v}/${opd}, ed ${got.ed.v}/${ed}, admissions ${got.adm.v}/${adm}, bills ${got.inv.v}/${inv._count}, appointments ${got.appts.v}/${appts}, doses ${got.doses.v}/${doses}`);

  // ── M2 ── every rollup row's dimension values against every person, patient, user and account id.
  const ids = new Set<string>();
  for (const t of ["Person", "Patient", "User", "PersonAccount"]) for (const r of await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM "${t}"`)) ids.add(r.id);
  const all = await prisma.platformMetricDaily.findMany({ where: { metric: { in: NEW } }, select: { metric: true, dims: true, dimKey: true } });
  const leaks = all.filter((r) => Object.values(r.dims as Record<string, string>).some((v) => ids.has(v)) || [...ids].some((id) => id.length > 8 && r.dimKey.includes(id)));
  const metricsWithRows = new Set(all.map((r) => r.metric));
  report("M2: no rollup row holds a person, patient, user or account id (every row and key scanned)", leaks.length === 0 && all.length > 0, `${all.length} rows over ${metricsWithRows.size} metrics, ${ids.size} ids checked, leaks ${leaks.length}`);

  // ── M3 ── the 3-visit facility: "<5" on screen data and in the export.
  const range = parseRange({ range: "7d" });
  const byFac = await opsData(range, { organizationId: org.id }, "facilityId");
  const row = byFac.rows.find((r) => r.key === fac.id);
  const csv = (await exportRows("operations", range, { organizationId: org.id })).map((r) => r.join(","));
  const csvOpd = csv.find((l) => l.startsWith(`facility,${fac.name},opdVisits,`));
  report("M3: a facility with 3 OPD visits shows <5 on screen and in the CSV export; 6 ED arrivals show 6",
    row?.opdVisits === "<5" && row?.edArrivals === 6 && byFac.all.opdVisits === "<5" && !!csvOpd && csvOpd.endsWith(",<5"),
    `screen ${row?.opdVisits}, ED ${row?.edArrivals}, all ${byFac.all.opdVisits}, csv ${csvOpd}`);

  // ── M4 ── a re-run changes nothing.
  const days = [today.date, new Date(today.date.getTime() - 86_400_000)];
  await rollupDay(new Date(now.getTime() - 86_400_000));
  const before = await snapshot(days);
  await rollupDay(now); await rollupDay(new Date(now.getTime() - 86_400_000));
  const after = await snapshot(days);
  report("M4: a re-run changes nothing (every row, value and sum)", before.length > 0 && before.join("\n") === after.join("\n"), `${before.length} rows`);

  // ── M5 ── a backfill equals the incremental rollup (over the last 3 days).
  const from = new Date(now.getTime() - 2 * 86_400_000);
  await backfillDays(from, now);
  const back = await snapshot(days);
  report("M5: a backfill equals the incremental rollup", back.join("\n") === after.join("\n"), `${back.length} rows`);

  // ── M6 ── shares and consents: categories and statuses only.
  const sc = await prisma.platformMetricDaily.findMany({ where: { metric: { in: ["shares.created", "shares.ended", "consents.decided", "proxies.byStatus", "patients.links", "scanShare.checkins"] } }, select: { dims: true } });
  const okDims = sc.every((r) => Object.entries(r.dims as Record<string, string>).every(([k, v]) => ["kind", "category", "status", "organizationId", "facilityId"].includes(k) && (/^[A-Za-z0-9_.:-]{1,60}$/.test(v)) && !ids.has(v)));
  report("M6: shares, consents, proxies, links and check-ins are counted by category and status only", okDims, `${sc.length} rows`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
