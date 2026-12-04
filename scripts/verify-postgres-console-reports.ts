/**
 * Command centre §19 (docs/PLATFORM_CONSOLE_DESIGN.md): internal reports.
 *
 *   RP1  every template generates, and renders as HTML, PDF (text extracted) and CSV over HTTP
 *   RP2  the 3-visit hospital's operations report shows "<5" in HTML, PDF and CSV, and no exported count from 1 to 4
 *   RP3  every generation and every download is in the console audit log, each with its PlatformActionRecorded event
 *   RP4  a schedule: due → generated into the archive (versions numbered); its recipients are emailed a sign-in link to
 *        the report, with no numbers and no attachment; the link without a session goes to sign-in
 *   RP5  a viewer opens and downloads a report but can't generate one or schedule one
 *   RP6  "this month against last" makes (or reuses) the two months' reports, and compare shows both
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readFile } from "node:fs/promises";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { rollupDay } from "../src/lib/platform/metrics/rollup";
import { indiaDay } from "../src/lib/platform/metrics/rollup";
import { TEMPLATES } from "../src/lib/platform/reports/templates";
import { runDueSchedules } from "../src/lib/platform/reports/service";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { EMAIL_OUTBOX_FILE } from "../src/lib/email/send";
import { startServer } from "./lib/appServer";
import { pdfText } from "./lib/pdfText";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "copper lantern river kettle";
let n = 0; const xff = () => `10.88.${Math.floor(++n / 250)}.${n % 250}`;

async function member(name: string, role: "PLATFORM_OWNER" | "PLATFORM_VIEWER") {
  const u = await prisma.user.create({ data: { email: `rep-${name}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: `Reports ${name}` } });
  const b = await beginTotpEnrolment(u.id); const secret = base32Decode(b.secret);
  await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  await prisma.platformMember.create({ data: { userId: u.id, role } });
  return { id: u.id, email: u.email, secret };
}

async function main() {
  registerAllConsumers();
  process.env.EMAIL_PROVIDER = "outbox";
  // A small hospital: 3 OPD visits today.
  const now = new Date(), today = indiaDay(now);
  const org = await prisma.organization.create({ data: { name: `Reports Gate Hospital ${tag}`, slug: `rep-gate-${tag}` } });
  const fac = await prisma.facility.create({ data: { name: `Reports Gate Facility ${tag}`, slug: `rep-gate-fac-${tag}`, organizationId: org.id } });
  for (let i = 0; i < 3; i++) {
    const p = await prisma.patient.create({ data: { facilityId: fac.id, uhid: `REP-${tag}-${i}`, fullName: `Synthetic Report Person ${i}`, sex: "U" } as never });
    await prisma.encounter.create({ data: { patientId: p.id, facilityId: fac.id, type: "OPD", status: "REGISTERED", registeredAt: new Date(Math.min(now.getTime() - 60_000, today.start.getTime() + 6 * 3600_000)) } as never });
  }
  await rollupDay(now);
  await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } });
  const owner = await member("owner", "PLATFORM_OWNER"), viewer = await member("viewer", "PLATFORM_VIEWER");
  const since = new Date();
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  try {
    const signIn = async (m: { id: string; email: string; secret: Buffer }) => {
      const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: m.email, password: PW }) });
      let cookie = r.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
      await prisma.user.update({ where: { id: m.id }, data: { mfaLastStep: null } });
      const r2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(m.secret, stepAt(Date.now())) }) });
      cookie = r2.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
      return cookie;
    };
    const cO = await signIn(owner), cV = await signIn(viewer);
    const act = (cookie: string, body: Record<string, unknown>) => fetch(`${base}/api/console/act`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });

    // ── RP1 ──
    const made: Record<string, string> = {};
    const formats: Record<string, { html: string; pdf: string; csv: string }> = {};
    for (const t of Object.keys(TEMPLATES)) {
      const r = await act(cO, { op: "report.generate", template: t, query: "range=7d", filters: t === "HOSPITAL_OPERATIONS" ? { organizationId: org.id } : {} });
      const id = (await r.json()).id as string; made[t] = id;
      const html = await (await fetch(`${base}/console/reports/${id}`, { headers: { cookie: cO } })).text();
      const pdfRes = await fetch(`${base}/api/console/reports/${id}/pdf`, { headers: { cookie: cO } });
      const pdf = pdfRes.ok ? await pdfText(new Uint8Array(await pdfRes.arrayBuffer())) : "";
      const csv = await (await fetch(`${base}/api/console/reports/${id}/csv`, { headers: { cookie: cO } })).text();
      formats[t] = { html, pdf, csv };
    }
    const allOk = Object.entries(formats).every(([t, f]) => f.html.includes(TEMPLATES[t as keyof typeof TEMPLATES].title) && f.pdf.includes(TEMPLATES[t as keyof typeof TEMPLATES].title) && f.csv.startsWith(`report,${TEMPLATES[t as keyof typeof TEMPLATES].title}`));
    report("RP1: every template generates and renders as HTML, PDF and CSV", Object.keys(made).length === 7 && allOk, Object.entries(formats).map(([t, f]) => `${t} ${f.html.length}/${f.pdf.length}/${f.csv.length}`).join(", "));

    // ── RP2 ──
    const ops = formats.HOSPITAL_OPERATIONS;
    const htmlSmall = /data-suppressed="true"[^>]*>&lt;5</.test(ops.html);
    const csvSmall = ops.csv.includes("Operations,OPD visits,value,<5");
    const pdfSmall = /OPD visits\s+<5/.test(ops.pdf);
    const smallCounts = Object.values(formats).flatMap((f) => f.csv.trim().split("\n").slice(7).filter((l) => /,(value|previous period)?,?[1-4]$/.test(l) && /(people|accounts|visits|arrivals|admissions|discharges|questions|requests|uploads|sign-ups|decisions|persons|patients|failures)/i.test(l)));
    report("RP2: the 3-visit hospital shows <5 for OPD visits in HTML, PDF and CSV; no exported people-count from 1 to 4", htmlSmall && csvSmall && pdfSmall && smallCounts.length === 0, `html ${htmlSmall}, pdf ${pdfSmall}, csv ${csvSmall}, small ${smallCounts.slice(0, 3).join(" | ") || "none"}`);

    // ── RP3 ──
    const audit = await prisma.platformAuditLog.findMany({ where: { at: { gte: since }, action: { startsWith: "report." } }, select: { id: true, action: true, targetId: true } });
    const ev = await prisma.domainEventOutbox.count({ where: { eventType: "PlatformActionRecorded", aggregateId: { in: audit.map((a) => a.id) } } });
    const gens = audit.filter((a) => a.action === "report.generate").length, pdfs = audit.filter((a) => a.action === "report.download.pdf").length, csvs = audit.filter((a) => a.action === "report.download.csv").length;
    report("RP3: every generation and download is audited, each with its event", gens === 7 && pdfs === 7 && csvs === 7 && ev === audit.length, `generate ${gens}, pdf ${pdfs}, csv ${csvs}, events ${ev}/${audit.length}`);

    // ── RP4 ──
    const sc = await act(cO, { op: "report.schedule.create", template: "WEEKLY_BUSINESS", cadence: "WEEKLY", recipientUserIds: [owner.id, viewer.id] });
    const sid = (await sc.json()).id as string;
    await prisma.platformReportSchedule.update({ where: { id: sid }, data: { nextRunAt: new Date(Date.now() - 60_000) } });
    const mailsBefore = (await readFile(EMAIL_OUTBOX_FILE, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).length;
    process.env.ADMIN_HOST = "console.aarogya.internal";
    const ran = await runDueSchedules();
    const again = await runDueSchedules(); // claimed: never twice
    const rep = await prisma.platformReport.findFirst({ where: { scheduleId: sid } });
    const mails = (await readFile(EMAIL_OUTBOX_FILE, "utf8")).trim().split("\n").filter(Boolean).slice(mailsBefore).map((l) => JSON.parse(l) as { to: string; subject: string; text: string; attachments?: unknown });
    const toUs = mails.filter((m) => [owner.email, viewer.email].includes(m.to));
    const linkOk = toUs.length === 2 && toUs.every((m) => m.text.includes(`https://console.aarogya.internal/console/reports/${rep?.id}`) && !m.attachments && !/\d/.test(m.text.replace(/https:\/\/\S+/g, "")));
    const anon = await fetch(`${base}/console/reports/${rep?.id}`, { redirect: "manual" });
    const viewerOpens = (await fetch(`${base}/console/reports/${rep?.id}`, { headers: { cookie: cV } })).status;
    report("RP4: a due schedule lands in the archive once; recipients get a sign-in link (no numbers, no attachment); the link without a session goes to sign-in",
      ran === 1 && again === 0 && !!rep && linkOk && [302, 303, 307, 308].includes(anon.status) && /\/console\/login/.test(anon.headers.get("location") ?? "") && viewerOpens === 200,
      `ran ${ran}/${again}, emails ${toUs.length}, link ${linkOk}, anonymous ${anon.status} → ${anon.headers.get("location")}, viewer ${viewerOpens}`);

    // ── RP5 ──
    const vGen = (await act(cV, { op: "report.generate", template: "WEEKLY_BUSINESS", query: "range=7d" })).status;
    const vSched = (await act(cV, { op: "report.schedule.create", template: "SECURITY", cadence: "WEEKLY" })).status;
    const vPdf = (await fetch(`${base}/api/console/reports/${made.SECURITY}/pdf`, { headers: { cookie: cV } })).status;
    const vAudited = await prisma.platformAuditLog.count({ where: { actorUserId: viewer.id, action: "report.download.pdf" } });
    report("RP5: a viewer opens and downloads (audited) but can't generate or schedule", vGen === 403 && vSched === 403 && vPdf === 200 && vAudited === 1, `generate ${vGen}, schedule ${vSched}, pdf ${vPdf}, audited ${vAudited}`);

    // ── RP6 ──
    const mp = await (await act(cO, { op: "report.monthPair", template: "WEEKLY_BUSINESS" })).json() as { a: string; b: string };
    const mp2 = await (await act(cO, { op: "report.monthPair", template: "WEEKLY_BUSINESS" })).json() as { a: string; b: string };
    const cmp = await (await fetch(`${base}/console/reports/compare?a=${mp.a}&b=${mp.b}`, { headers: { cookie: cO } })).text();
    report("RP6: this month against last: two reports (reused the second time), and compare shows both side by side", !!mp.a && !!mp.b && mp.a !== mp.b && mp2.a === mp.a && mp2.b === mp.b && cmp.includes("report-compare") && cmp.includes("Change"), `${mp.a} / ${mp.b}`);
  } finally { child.kill(); }
  await prisma.platformMember.updateMany({ where: { userId: { in: [owner.id, viewer.id] } }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
