/**
 * Clinic first — the route boundary (docs/PROVIDER_MODEL_DESIGN.md §4), over HTTP against `next start`:
 *   - it walks src/app/api/clinic (readdirSync), so a new clinic route is swept without being added here: every
 *     route and method is called as another clinic's doctor, with clinic A's ids in the path and the body — each is
 *     refused, and no response carries clinic A's patient (name, UHID, ids): the cross-tenant leak canary;
 *   - a Hospital OS doctor (a hospital, not a clinic) is refused on every clinic route, and a signed-out request is 401;
 *   - the front desk is refused on every doctor-only route (the consultation, prescriptions, record requests);
 *   - a solo doctor at two clinics sees only the active clinic's data in each, and a visit at one is "not found"
 *     while the other is active; the switch refuses a facility the login has no standing in;
 *   - the Hospital OS is untouched: the hospital doctor's own /api/hospital/patients still answers 200.
 *
 * Usage: DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-postgres-clinic-tenancy.ts [--no-build]
 */
import "./lib/gateBootstrap";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { setUpClinic } from "../src/lib/clinic/setup";
import { registerWalkIn } from "../src/lib/clinic/queue";
import { startVisit, finishVisit } from "../src/lib/clinic/visit";
import { signPrescription, saveFavourite } from "../src/lib/clinic/prescriptions";
import { askForRecord } from "../src/lib/clinic/consent";
import { issueReceipt } from "../src/lib/clinic/billing";
import { ensurePrimaryMembership } from "../prisma/seedData/staffMembership";
import { startServer, loginAs } from "./lib/appServer";
import { PUNE, drain, reporter, tag } from "./lib/shareFixture";
import { clinicCtx, clinicDoctor, clinicStaff, linkedPatient, platformVerifier, setupBody } from "./lib/clinicFixture";

const { report, done } = reporter();
const PASSWORD = `Gate-${tag}-pass!9`;
const ROOT = path.resolve(__dirname, "..");
const API = path.join(ROOT, "src/app/api/clinic");
const PCM = { inn: "Paracetamol", strength: "650 mg", form: "TAB", dose: "1", frequency: "SOS", days: 3, timing: "AFTER_FOOD" };

function routes(dir = API): { url: string; methods: string[] }[] {
  const out: { url: string; methods: string[] }[] = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out.push(...routes(p));
    else if (e === "route.ts") {
      const methods = [...readFileSync(p, "utf8").matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)/g)].map((m) => m[1]);
      out.push({ url: "/api/clinic" + path.dirname(p).slice(API.length).split(path.sep).join("/"), methods });
    }
  }
  return out;
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const v = await platformVerifier();

  // Clinic A, with a full day's data.
  const dA = await clinicDoctor(v, { passwordHash: hash, name: "Dr A" });
  const A = (await setUpClinic(dA.userId, setupBody(`Clinic A ${tag}`))).facilityId;
  const deskA = await clinicStaff(A, "FRONT_DESK", hash);
  const cA = await clinicCtx(dA.userId, A);
  const P = await linkedPatient(A);
  const tok = await registerWalkIn(cA, { patientId: P.patientId });
  const vis = await startVisit(cA, { tokenId: tok.tokenId });
  await signPrescription(cA, vis.encounterId, { lines: [PCM] });
  const fav = await saveFavourite(cA, { label: "Fever", lines: [PCM] });
  const asked = await askForRecord(cA, { patientId: P.patientId, byCode: true });
  await finishVisit(cA, vis.encounterId, { followUpInDays: 3 });
  await drain();
  const rc = await issueReceipt(cA, vis.encounterId, { lines: [{ description: "Consultation", amountMinor: 30000 }], payments: [{ method: "CASH", amountMinor: 30000 }], idempotencyKey: `tn${tag}`.replace(/[^A-Za-z0-9]/g, "") });
  const tok2 = await registerWalkIn(cA, { fullName: `Waiting ${tag}`, sex: "MALE", ageYears: 40, phone: "9811100001" });
  const fu = await prisma.followUp.findFirstOrThrow({ where: { encounterId: vis.encounterId } });
  const deskMembership = await prisma.facilityMembership.findFirstOrThrow({ where: { userId: deskA.userId, facilityId: A } });
  const appt = await prisma.appointment.findFirst({ where: { facilityId: PUNE }, select: { id: true } });
  const patientA = await prisma.patient.findUniqueOrThrow({ where: { id: P.patientId } });
  const SECRETS = [patientA.fullName, patientA.uhid, P.patientId, vis.encounterId, tok.tokenId, tok2.patientId, rc.invoiceId];
  const IDS: Record<string, string> = {
    appointments: appt?.id ?? "no-such-appointment", requests: asked.requestId, favourites: fav.id, "follow-ups": fu.id, receipts: rc.invoiceId,
    team: deskMembership.id, tokens: tok.tokenId, visits: vis.encounterId,
  };
  const BODY: Record<string, unknown> = {
    "/api/clinic/consent/ask": { patientId: P.patientId, byCode: true },
    "/api/clinic/consent/code": { codeId: asked.code!.codeId, code: "123456" },
    "/api/clinic/facilities": { facilityId: A },
    "/api/clinic/favourites": { label: "x", lines: [PCM] },
    "/api/clinic/follow-ups/[id]": { to: "DONE", version: fu.version },
    "/api/clinic/messaging/opt-in": { patientId: tok2.patientId, channels: ["SMS"] },
    "/api/clinic/messaging/opt-in/confirm": { codeId: asked.code!.codeId, code: "123456" },
    "/api/clinic/messaging/opt-out": { patientId: P.patientId, channel: "SMS" },
    "/api/clinic/tokens/[id]": { to: "SKIPPED" },
    "/api/clinic/visits": { tokenId: tok2.tokenId },
    "/api/clinic/visits/[id]": { note: "cross-tenant" },
    "/api/clinic/visits/[id]/finish": {},
    "/api/clinic/visits/[id]/prescription": { lines: [PCM] },
    "/api/clinic/visits/[id]/prescription/check": { lines: [PCM] },
    "/api/clinic/visits/[id]/prescription/print": {},
    "/api/clinic/visits/[id]/receipt": { lines: [{ description: "Consultation", amountMinor: 100 }], payments: [], idempotencyKey: `tnx${Date.now()}` },
    "/api/clinic/walk-ins": { patientId: P.patientId },
    "/api/clinic/settings": { version: 1, addRoom: "Leak room" },
    "/api/clinic/team": { email: `cl-front_desk-${tag}@verify.aarogya` },
    "/api/clinic/day": {},
  };

  // Clinic B; a solo doctor at two clinics; a hospital doctor.
  const dB = await clinicDoctor(v, { passwordHash: hash, name: "Dr B" });
  await setUpClinic(dB.userId, setupBody(`Clinic B ${tag}`));
  const solo = await clinicDoctor(v, { passwordHash: hash, name: "Dr Solo" });
  const S1 = (await setUpClinic(solo.userId, setupBody(`Solo One ${tag}`))).facilityId;
  const S2 = (await setUpClinic(solo.userId, setupBody(`Solo Two ${tag}`))).facilityId;
  const s1Patient = await registerWalkIn(await clinicCtx(solo.userId, S1), { fullName: `SoloOnly ${tag}`, sex: "FEMALE", ageYears: 33, phone: "9811100002" });
  const s1Visit = await startVisit(await clinicCtx(solo.userId, S1), { tokenId: s1Patient.tokenId });
  const hospUser = await prisma.user.create({ data: { email: `cl-hosp-${tag}@verify.aarogya`, passwordHash: hash, role: "DOCTOR", displayName: "Hospital Doctor" } });
  const dept = await prisma.department.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
  await prisma.hospitalStaffProfile.create({ data: { userId: hospUser.id, departmentId: dept.id, displayRole: "Physician" } });
  await ensurePrimaryMembership(prisma, hospUser.id, PUNE);

  const { base, child } = await startServer({ SMS_PROVIDER: "outbox", WHATSAPP_PROVIDER: "mock" });
  try {
    const cookie = { B: await loginAs(base, dB.email, PASSWORD), desk: await loginAs(base, deskA.email, PASSWORD), solo: await loginAs(base, solo.email, PASSWORD), hosp: await loginAs(base, hospUser.email, PASSWORD), A: await loginAs(base, dA.email, PASSWORD) };
    const call = async (who: keyof typeof cookie | null, method: string, url: string, body?: unknown) => {
      const res = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(who ? { cookie: cookie[who] } : {}) }, ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }) });
      return { status: res.status, text: await res.text() };
    };
    const leaks = (t: string) => SECRETS.filter((s) => t.includes(s));

    // Control: clinic A's own doctor sees their visit.
    report("Control: clinic A's doctor opens the visit (200)", (await call("A", "GET", `/api/clinic/visits/${vis.encounterId}`)).status === 200);

    const all = routes();
    report("The sweep found every clinic route (31)", all.length >= 31, String(all.length));
    let crossOk = 0;
    const crossBad: string[] = [], hospBad: string[] = [], anonBad: string[] = [], leaked: string[] = [];
    for (const r of all) {
      const seg = r.url.match(/\/([^/]+)\/\[id\]/)?.[1];
      const url = r.url.replace("[id]", seg ? IDS[seg] ?? "x" : "x");
      for (const m of r.methods) {
        if (r.url === "/api/clinic/setup") continue; // a doctor setting up their own clinic: covered by clinic-core
        const body = BODY[r.url];
        const b = await call("B", m, url, body);
        const l = leaks(b.text);
        if (l.length) leaked.push(`B ${m} ${r.url}`);
        // With an id of A's (path or body), B is refused; a list route answers B's own (empty of A's data).
        const refersToA = r.url.includes("[id]") || (m !== "GET" && body && JSON.stringify(body).match(new RegExp(SECRETS.concat([A, asked.code!.codeId, tok2.tokenId]).join("|"))));
        if (refersToA ? b.status < 400 : b.status >= 500) crossBad.push(`${m} ${r.url} → ${b.status}`); else crossOk += 1;
        const h = await call("hosp", m, url, body);
        // The place switcher's list is the login's own places (none of them a clinic here): allowed, never clinic A.
        const ownList = m === "GET" && r.url === "/api/clinic/facilities";
        if ((ownList ? h.text.includes(A) : h.status < 400) || leaks(h.text).length) hospBad.push(`${m} ${r.url} → ${h.status}`);
        if (ownList && b.text.includes(A)) leaked.push("B GET /api/clinic/facilities lists clinic A");
        const a = await call(null, m, url, body);
        if (a.status !== 401) anonBad.push(`${m} ${r.url} → ${a.status}`);
      }
    }
    report("Another clinic's doctor is refused every route that names clinic A's objects", crossBad.length === 0, crossBad.slice(0, 6).join("; ") || `${crossOk} calls`);
    report("No response to another clinic carries clinic A's patient (leak canary)", leaked.length === 0, leaked.slice(0, 6).join("; "));
    report("A Hospital OS doctor is refused every clinic route", hospBad.length === 0, hospBad.slice(0, 6).join("; "));
    report("Signed out, every clinic route is 401", anonBad.length === 0, anonBad.slice(0, 6).join("; "));

    // The front desk on doctor-only routes.
    const doctorOnly = all.filter((r) => readFileSync(path.join(API, r.url.slice("/api/clinic".length), "route.ts"), "utf8").includes("requireClinicDoctor"));
    const deskBad: string[] = [];
    for (const r of doctorOnly) for (const m of r.methods) {
      const url = r.url.replace("[id]", IDS[r.url.match(/\/([^/]+)\/\[id\]/)?.[1] ?? ""] ?? "x");
      const res = await call("desk", m, url, BODY[r.url]);
      if (res.status < 400) deskBad.push(`${m} ${r.url} → ${res.status}`);
    }
    report("The front desk is refused every doctor-only route", doctorOnly.length >= 10 && deskBad.length === 0, deskBad.join("; ") || `${doctorOnly.length} routes`);
    report("Control: the front desk runs today's board (200)", (await call("desk", "GET", "/api/clinic/today")).status === 200);

    // The solo doctor at two clinics.
    report("The switch refuses a clinic the login doesn't belong to (404)", (await call("solo", "POST", "/api/clinic/facilities", { facilityId: A })).status === 404);
    report("Solo: switch to clinic one", (await call("solo", "POST", "/api/clinic/facilities", { facilityId: S1 })).status === 200);
    const t1 = await call("solo", "GET", "/api/clinic/today");
    report("…clinic one's board has its own patient", t1.status === 200 && t1.text.includes(`SoloOnly ${tag}`));
    report("…and opens its visit", (await call("solo", "GET", `/api/clinic/visits/${s1Visit.encounterId}`)).status === 200);
    await call("solo", "POST", "/api/clinic/facilities", { facilityId: S2 });
    const t2 = await call("solo", "GET", "/api/clinic/today");
    report("Solo at clinic two: the board doesn't show clinic one's patient", t2.status === 200 && !t2.text.includes(`SoloOnly ${tag}`));
    report("…clinic one's visit is not found there", (await call("solo", "GET", `/api/clinic/visits/${s1Visit.encounterId}`)).status === 404);
    report("…nor is clinic one's patient in search", !(await call("solo", "GET", `/api/clinic/patients?q=${encodeURIComponent(`SoloOnly ${tag}`)}`)).text.includes(s1Patient.patientId));
    const set2 = await call("solo", "GET", "/api/clinic/settings");
    report("…and the settings are clinic two's", set2.text.includes(`Solo Two ${tag}`) && !set2.text.includes(`Solo One ${tag}`));

    // The Hospital OS is untouched.
    report("The Hospital OS doctor's own hospital route still answers (200)", (await call("hosp", "GET", "/api/hospital/patients")).status === 200);
  } finally {
    child.kill("SIGTERM");
  }
  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
