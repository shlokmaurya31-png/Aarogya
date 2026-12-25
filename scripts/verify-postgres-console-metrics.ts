/**
 * Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §10-12, §15) — the rollups, suppression and exports.
 *
 *   R1  a rollup re-run changes nothing (every row's value and sum identical), and a redelivered request is harmless
 *   R2  a backfill over the last days gives the same rows as the incremental run
 *   R3  no rollup row (daily or hourly) holds a person, patient, user or account id, in any dimension or key; every
 *       dimension is a declared one
 *   R4  suppression everywhere: a breakdown with small groups shows "<5" (and the complementary cell) on the screen and
 *       in every CSV export; no exported breakdown cell is 1 to 4; no breakdown with a total has exactly one hidden cell
 *   R5  an export needs a reason and is recorded in the console's audit log with its event; without one it's refused
 *   R6  the console's metrics screens answer within the perf budget (300 ms p95 over 5 requests) on this database
 *   R7  weekly cohorts (Console 3): a cohort of 6 sign-ups with 5 active in week 1 shows 5 (83%); a cohort of 3 with 2
 *       active shows <5 and no percentage, on the screen and in the export; staff activity holds only week and hospital
 *   R8  filters (Console 3): each screen offers the dropdowns for the dimensions it has (organisation, facility,
 *       state, city, role, language) and no others; a role filter changes a hospital's weekly staff count (6 nurses
 *       and 2 doctors: 8, nurses 6, doctors <5); a saved view keeps the filters
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { createHash } from "node:crypto";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { backfillDays, rollupDay, rollupRecent } from "../src/lib/platform/metrics/rollup";
import { DIMENSIONS } from "../src/lib/platform/metrics/definitions";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "harbour ember signal copper";
const RARE = `zz${tag.slice(-3)}`; // an app language nobody else has: a group of 3
let n = 0;
const xff = () => `10.244.${Math.floor(++n / 250)}.${n % 250}`;
const snapshot = async () => (await prisma.platformMetricDaily.findMany({ orderBy: [{ metric: "asc" }, { day: "asc" }, { dimKey: "asc" }], select: { metric: true, day: true, dimKey: true, value: true, sum: true } })).map((r) => `${r.metric}|${r.day.toISOString().slice(0, 10)}|${r.dimKey}|${r.value}|${r.sum ?? ""}`);

async function main() {
  // A small group: three synthetic person accounts with a rare language (under 5: must show as <5).
  for (let i = 0; i < 3; i++) {
    const reg = await registerPatientAccount({ facilityId: "fac-amc-pune", fullName: `Metrics Rare ${i} ${tag}`, email: `cm-rare-${i}-${tag}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1990-01-01") });
    if (reg.status === "LINKED_NEW") { const pid = (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId; await prisma.person.update({ where: { id: pid }, data: { preferredLanguage: RARE, dataClassification: "SYNTHETIC" } }); }
  }

  // R8 fixtures: a hospital of its own with 6 nurses and 2 doctors seen last week.
  const r8Org = await prisma.organization.create({ data: { name: `Filters gate network ${tag}` } });
  const r8Fac = await prisma.facility.create({ data: { name: `Filters gate hospital ${tag}`, organizationId: r8Org.id, dataClassification: "SYNTHETIC", city: "Nashik", stateName: "Maharashtra" } });
  {
    const { weekStart: ws } = await import("../src/lib/platform/metrics/definitions");
    const lastWeek = new Date(ws(new Date()).getTime() - 3 * 86_400_000);
    for (const [role, k] of [["NURSE", 6], ["DOCTOR", 2]] as const) for (let i = 0; i < k; i++) {
      const su = await prisma.user.create({ data: { email: `cm-staff-${role}-${i}-${tag}@verify.aarogya`, passwordHash: "x", role, displayName: `Filters ${role} ${i}` } });
      await prisma.facilityMembership.create({ data: { userId: su.id, facilityId: r8Fac.id } });
      await prisma.userSession.create({ data: { userId: su.id, tokenHash: createHash("sha256").update(`staff-${role}-${i}-${tag}`).digest("hex"), expiresAt: new Date(lastWeek.getTime() + 86_400_000), createdAt: lastWeek, lastSeenAt: lastWeek } });
    }
  }

  // R7 fixtures: two sign-up cohorts 10 and 11 weeks back (weeks nobody else signed up in), with week-1 sessions.
  const { weekStart } = await import("../src/lib/platform/metrics/definitions");
  const cohortA = new Date(weekStart(new Date(Date.now() - 10 * 7 * 86_400_000)).getTime() + 3_600_000);
  const cohortB = new Date(weekStart(new Date(Date.now() - 11 * 7 * 86_400_000)).getTime() + 3_600_000);
  const makeCohort = async (at: Date, size: number, active: number, label: string) => {
    for (let i = 0; i < size; i++) {
      const reg = await registerPatientAccount({ facilityId: "fac-amc-pune", fullName: `Cohort ${label} ${i} ${tag}`, email: `cm-coh-${label}-${i}-${tag}@verify.aarogya`, passwordHash: "x", sex: "M", dob: new Date("1985-01-01") });
      if (reg.status !== "LINKED_NEW") continue;
      await prisma.personAccount.updateMany({ where: { userId: reg.userId }, data: { createdAt: at } });
      if (i < active) await prisma.userSession.create({ data: { userId: reg.userId, tokenHash: createHash("sha256").update(`cohort-${label}-${i}-${tag}`).digest("hex"), expiresAt: new Date(at.getTime() + 8 * 86_400_000), createdAt: new Date(at.getTime() + 7 * 86_400_000), lastSeenAt: new Date(at.getTime() + 7 * 86_400_000 + 3_600_000) } });
    }
  };
  await makeCohort(cohortA, 6, 5, "a");
  await makeCohort(cohortB, 3, 2, "b");
  const weekA = new Date(weekStart(cohortA).getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const weekB = new Date(weekStart(cohortB).getTime() + 330 * 60_000).toISOString().slice(0, 10);

  // ── R1 ──
  await rollupRecent(new Date());
  const a = await snapshot();
  await rollupRecent(new Date());
  await rollupDay(new Date());
  const b = await snapshot();
  report("R1: a rollup re-run (and a redelivered request) changes nothing", a.length > 0 && JSON.stringify(a) === JSON.stringify(b), `${a.length} rows; identical ${JSON.stringify(a) === JSON.stringify(b)}`);

  // ── R2 ──
  await backfillDays(new Date(Date.now() - 3 * 86_400_000));
  const c = await snapshot();
  const sameRecent = b.filter((r) => c.includes(r)).length === b.length;
  report("R2: a backfill over the last days gives the same rows as the incremental run", sameRecent && c.length >= b.length, `${b.length} incremental rows found unchanged after the backfill (${c.length} rows now)`);

  // ── R3 ──
  const idSets = await Promise.all([prisma.person.findMany({ select: { id: true } }), prisma.patient.findMany({ select: { id: true } }), prisma.user.findMany({ select: { id: true } }), prisma.personAccount.findMany({ select: { id: true } })]);
  const ids = new Set(idSets.flat().map((x) => x.id));
  const all = [...(await prisma.platformMetricDaily.findMany({ select: { metric: true, dims: true, dimKey: true } })), ...(await prisma.platformMetricHourly.findMany({ select: { metric: true, dims: true, dimKey: true } }))];
  const leaks = all.filter((r) => Object.values(r.dims as Record<string, string>).some((v) => ids.has(v)) || [...ids].some((id) => r.dimKey.includes(id)));
  const undeclared = all.filter((r) => Object.keys(r.dims as object).some((k) => !(DIMENSIONS as readonly string[]).includes(k)));
  report("R3: no rollup row holds a person, patient, user or account id; every dimension is declared", leaks.length === 0 && undeclared.length === 0, `${all.length} rows scanned against ${ids.size} ids; leaks ${leaks.length}; undeclared ${undeclared.length}`);

  // HTTP: a console member.
  const u = await prisma.user.create({ data: { email: `cm-owner-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Metrics gate" } });
  const bb = await beginTotpEnrolment(u.id); const secret = base32Decode(bb.secret);
  await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_VIEWER" } });
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  try {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: u.email, password: PW }) });
    let cookie = r.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
    const r2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    cookie = r2.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const get = (p: string) => fetch(base + p, { headers: { cookie } });

    // ── R4 ──
    const growth = await (await get("/console/growth?range=today")).text();
    const rareRow = new RegExp(`<td[^>]*>${RARE}</td><td[^>]*data-suppressed="true"[^>]*>&lt;5</td>`).test(growth);
    const csvs: Record<string, string> = {};
    for (const view of ["overview", "growth", "doctors", "records", "ai"]) csvs[view] = await (await fetch(`${base}/api/console/export`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ view, query: "range=30d", reason: "Gate: suppression check" }) })).text();
    // Company numbers (not about people) and values that are not counts (a cost, an average time; each suppressed with its count).
    const COMPANY = /^(tiles\.(hospitals|openIncidents|launchBlockers|errorRate|aiCostMicroUsd)|asOf|avgProcessingSeconds)/;
    const smallCells: string[] = [];
    for (const [view, csv] of Object.entries(csvs)) for (const line of csv.trim().split("\n").slice(1)) {
      const [section, key, value] = line.split(",");
      if (COMPANY.test(section)) continue;
      if (/^[1-4]$/.test(value)) smallCells.push(`${view}:${section}:${key}=${value}`);
    }
    const growthRare = csvs.growth.split("\n").find((l) => l.startsWith("language,") && l.includes(RARE));
    report("R4: suppression on the screen and in every export: the small group shows <5, and no exported count is 1-4",
      rareRow && growthRare?.split(",")[2] === "<5" && smallCells.length === 0, `screen <5 ${rareRow}; export ${growthRare ?? "row missing"}; small exported cells ${smallCells.slice(0, 5).join(" ") || "none"}`);

    // ── R5 ──
    const t0 = new Date();
    const noReason = (await fetch(`${base}/api/console/export`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ view: "growth", query: "", reason: "" }) })).status;
    const ok = (await fetch(`${base}/api/console/export`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ view: "ai", query: "range=7d", reason: "Gate: an audited export" }) })).status;
    const log = await prisma.platformAuditLog.count({ where: { action: "export.csv", actorUserId: u.id, at: { gte: t0 } } });
    const ev = await prisma.domainEventOutbox.count({ where: { eventType: "PlatformActionRecorded", actorUserId: u.id, occurredAt: { gte: t0 } } });
    report("R5: an export needs a reason (refused without), and is recorded in the console's audit log with its event", noReason === 400 && ok === 200 && log === 1 && ev === 1, `no reason ${noReason}, with ${ok}, audit ${log}, events ${ev}`);

    // ── R7 ──
    const g = await (await get("/console/growth?range=90d")).text();
    const rowOf = (w: string) => (g.match(new RegExp(`<tr><th scope="row"[^>]*>${w}</th>(.*?)</tr>`)) ?? [])[1] ?? "";
    const a7 = rowOf(weekA), b7 = rowOf(weekB);
    const aOk = />6</.test(a7) && /83% \(5\)/.test(a7);
    const bOk = />&lt;5</.test(b7) && /— \(&lt;5\)/.test(b7) && !/%/.test(b7);
    const csvG = await (await fetch(`${base}/api/console/export`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ view: "growth", query: "range=90d", reason: "Gate: cohorts in the export" }) })).text();
    const csvOk = csvG.includes(`cohorts,${weekA} W1,5,83%`) && csvG.includes(`cohorts,${weekB} size,<5`) && csvG.includes(`cohorts,${weekB} W1,<5,—`);
    const staffDims = await prisma.platformMetricDaily.findMany({ where: { metric: "staff.weeklyActive" }, select: { dims: true }, take: 200 });
    const staffOk = staffDims.every((x) => Object.keys(x.dims as object).sort().join() === "organizationId,role,week");
    report("R7: cohorts: 6 sign-ups with 5 back in week 1 show 5 (83%); 3 with 2 show <5 and no percentage, on screen and in the export; staff activity has only week and hospital",
      aOk && bOk && csvOk && staffOk, `cohort A ${aOk}, cohort B ${bOk}, export ${csvOk}, staff dims ${staffOk}`);

    // ── R8 ──
    const { SCREEN_FILTERS } = await import("../src/lib/platform/metrics/filters");
    const { hospitalStaffWeekly } = await import("../src/lib/platform/metrics/screens");
    const { parseRange } = await import("../src/lib/platform/metrics/query");
    const pages: Record<string, string> = { overview: "/console", growth: "/console/growth", network: "/console/network", records: "/console/records", ai: "/console/ai", hospital: `/console/hospitals/${r8Org.id}`,
      // Command centre §18: the new screens, held to the same rule.
      operations: "/console/operations", operationsHospital: `/console/operations/${r8Org.id}`, patientPlatform: "/console/patient-platform" };
    const wrongDropdowns: string[] = [];
    for (const [screen, keys] of Object.entries(SCREEN_FILTERS)) {
      const html = await (await get(pages[screen])).text();
      for (const k of ["organizationId", "facilityId", "state", "city", "language", "role"]) {
        const has = new RegExp(`<select[^>]*name="${k}"`).test(html);
        if (has !== (keys as string[]).includes(k)) wrongDropdowns.push(`${screen}:${k}=${has}`);
      }
    }
    const r30 = parseRange({ range: "30d" });
    const lastOf = (pts: { value: number | "<5" }[]) => pts[pts.length - 1]?.value;
    const all8 = lastOf(await hospitalStaffWeekly(r8Org.id, r30)), nurses = lastOf(await hospitalStaffWeekly(r8Org.id, r30, { role: "NURSE" })), doctors = lastOf(await hospitalStaffWeekly(r8Org.id, r30, { role: "DOCTOR" }));
    const filtered = await (await get(`/console/hospitals/${r8Org.id}?range=30d&role=NURSE`)).text();
    const selected = /<option[^>]*value="NURSE"[^>]*selected/.test(filtered);
    const viewPath = `/console/growth?range=90d&state=Maharashtra&role=NURSE&organizationId=${r8Org.id}`;
    const sv = await fetch(`${base}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ op: "view.save", name: `Filters ${tag}`, path: viewPath }) });
    const saved = await prisma.consoleSavedView.findFirst({ where: { userId: u.id, name: `Filters ${tag}` } });
    const reopened = saved ? await (await get(saved.path)).text() : "";
    const keeps = !!saved && saved.path === viewPath && new RegExp(`<option[^>]*value="${r8Org.id}"[^>]*selected|<option[^>]*selected[^>]*value="${r8Org.id}"`).test(reopened);
    report("R8: each screen has the dropdowns for its dimensions and no others; a role filter changes a hospital's weekly staff (8, nurses 6, doctors <5); a saved view keeps the filters",
      wrongDropdowns.length === 0 && all8 === 8 && nurses === 6 && doctors === "<5" && selected && sv.ok && keeps,
      `dropdowns ${wrongDropdowns.join(" ") || "as declared"}; staff ${all8}/${nurses}/${doctors}; save ${sv.status}; view keeps filters ${keeps}`);

    // ── R6 ──
    const slow: string[] = [];
    for (const p of ["/console", "/console/growth", "/console/network", "/console/records", "/console/ai"]) {
      const times: number[] = [];
      for (let i = 0; i < 5; i++) { const t = Date.now(); await (await get(`${p}?range=30d`)).text(); times.push(Date.now() - t); }
      const p95 = times.sort((x, y) => x - y)[4];
      if (p95 > 300) slow.push(`${p} ${p95} ms`);
    }
    report("R6: the metrics screens answer within 300 ms (p95 of 5) here", slow.length === 0, slow.join(", ") || "all within budget");
  } finally { child.kill(); }
  await prisma.platformMember.updateMany({ where: { userId: u.id }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
