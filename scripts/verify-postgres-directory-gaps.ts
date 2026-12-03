/**
 * Console 3 (docs/PLATFORM_CONSOLE_DESIGN.md §14 e) — no-result directory searches, recorded without identifying anyone.
 *
 *   D1  a filtered search that finds nobody records one row: the specialty and the language asked for, city empty
 *   D2  a search that finds doctors, and an unfiltered search, record nothing
 *   D3  no free text is ever stored: a symptom typed by the person is not kept (only the specialty it maps to), and an
 *       unknown specialty or language is refused before anything is recorded
 *   D4  the table can't hold anything identifying: its columns are exactly id, at, specialty, language, city
 *   D5  the rollup counts it, and the doctors screen shows the gap (suppressed: one search is <5)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { rollupDay } from "../src/lib/platform/metrics/rollup";
import { SPECIALTY_CODES } from "../src/lib/doctors/vocab";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "meadow signal copper lantern";
let n = 0;
const xff = () => `10.246.${Math.floor(++n / 250)}.${n % 250}`;

async function main() {
  // A specialty no listed doctor has, and a language nobody speaks in it.
  const held = new Set((await prisma.doctorSpecialty.findMany({ where: { doctor: { verificationStatus: "VERIFIED", listed: true } }, select: { specialty: true } })).map((x) => x.specialty));
  const empty = SPECIALTY_CODES.find((c) => !held.has(c));
  const anyHeld = [...held][0];
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  const app = base.replace("127.0.0.1", "localhost");
  const search = (qs: string) => fetch(`${app}/api/doctors/search?${qs}`, { headers: { "x-forwarded-for": xff() } });
  const count = () => prisma.directorySearchMiss.count();
  try {
    // ── D1 ──
    const t0 = new Date();
    const before = await count();
    const r1 = await search(`specialty=${empty}&language=pa`);
    const rows = await prisma.directorySearchMiss.findMany({ where: { at: { gte: t0 } } });
    report("D1: a filtered search that finds nobody records the specialty and language asked for, city empty",
      !!empty && r1.status === 200 && (await count()) === before + 1 && rows.length === 1 && rows[0].specialty === empty && rows[0].language === "pa" && rows[0].city === null, `${empty}: status ${r1.status}, rows ${rows.length}`);

    // ── D2 ──
    const b2 = await count();
    const found = anyHeld ? await search(`specialty=${anyHeld}`) : null;
    const foundBody = found ? ((await found.json()) as { results: unknown[] }) : { results: [] };
    await search("");
    report("D2: a search that finds doctors, and an unfiltered search, record nothing", (await count()) === b2 && (!anyHeld || foundBody.results.length > 0), `found ${foundBody.results.length}; rows added ${(await count()) - b2}`);

    // ── D3 ──
    const typed = `my chest hurts ${tag}`;
    await search(`symptom=${encodeURIComponent(typed)}&language=pa`);
    const bad = await Promise.all([search(`specialty=${encodeURIComponent(`<script>${tag}`)}`), search(`language=${encodeURIComponent(`free text ${tag}`)}`)]);
    const dump = JSON.stringify(await prisma.directorySearchMiss.findMany({ where: { at: { gte: t0 } } }));
    report("D3: no free text is stored: a typed symptom isn't kept (only the specialty it maps to); an unknown specialty or language is refused",
      !dump.includes(tag) && !dump.toLowerCase().includes("chest") && bad.every((r) => r.status === 400), `refused ${bad.map((r) => r.status).join("/")}; free text stored ${dump.includes(tag)}`);

    // ── D4 ──
    const cols = (await prisma.$queryRaw<{ c: string }[]>`SELECT column_name c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'DirectorySearchMiss' ORDER BY 1`).map((x) => x.c);
    report("D4: the table's columns are exactly id, at, specialty, language, city (nothing identifying)", cols.join(",") === "at,city,id,language,specialty", cols.join(","));

    // ── D5 ──
    await rollupDay(new Date());
    const u = await prisma.user.create({ data: { email: `gaps-viewer-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Gaps gate" } });
    const bb = await beginTotpEnrolment(u.id); const secret = base32Decode(bb.secret);
    await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
    await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_VIEWER" } });
    const l = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: u.email, password: PW }) });
    let cookie = l.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
    const m = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    cookie = m.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const page = await (await fetch(`${base}/console/network?range=today`, { headers: { cookie } })).text();
    const gapRow = new RegExp(`${empty} · pa</td><td[^>]*data-suppressed="true"[^>]*>&lt;5`).test(page);
    report("D5: the rollup counts it and the doctors screen shows the gap, suppressed (<5)", gapRow, `gap row ${gapRow}`);
    await prisma.platformMember.updateMany({ where: { userId: u.id }, data: { removedAt: new Date() } });
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
