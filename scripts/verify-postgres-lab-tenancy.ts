/**
 * Labs — the route boundary (docs/LAB_DESIGN.md §9), over HTTP against `next start`:
 *   - it walks src/app/api/lab (readdirSync), so a new lab route is swept without being added here: every route and
 *     method is called as another lab's pathologist, with lab A's ids in the path: each is refused, and no response
 *     carries lab A's patient (name, ids): the cross-tenant leak canary;
 *   - a clinic doctor (a clinic, not a lab) and a Hospital OS doctor are refused on every lab route; signed out is 401;
 *   - the technician is refused release (the pathologist's only) and the lab's settings (the admin's);
 *   - the clinic's lab-order routes refuse another clinic's visit and requisition;
 *   - the Hospital OS is untouched: the hospital doctor's own /api/hospital/patients still answers 200.
 *
 * Usage: DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-postgres-lab-tenancy.ts
 */
import "./lib/gateBootstrap";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { labCatalogue } from "../src/lib/lab/setup";
import { orderLabTests, acceptRequisition, bookLabTest } from "../src/lib/lab/orders";
import { registerWalkIn } from "../src/lib/clinic/queue";
import { startVisit } from "../src/lib/clinic/visit";
import { appNow } from "../src/lib/time/clock";
import { ensurePrimaryMembership } from "../prisma/seedData/staffMembership";
import { startServer, loginAs } from "./lib/appServer";
import { PUNE, reporter, sharer, tag } from "./lib/shareFixture";
import { clinicCtx, clinicWithDoctor, linkedPatient, platformVerifier } from "./lib/clinicFixture";
import { labCtx, labStaff, labWithPathologist, tomorrowNine } from "./lib/labFixture";

const { report, done } = reporter();
const PASSWORD = `Gate-${tag}-pass!9`;
const ROOT = path.resolve(__dirname, "..");
const API = path.join(ROOT, "src/app/api/lab");

function routes(dir = API): { url: string; methods: string[] }[] {
  const out: { url: string; methods: string[] }[] = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out.push(...routes(p));
    else if (e === "route.ts") {
      const methods = [...readFileSync(p, "utf8").matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)/g)].map((m) => m[1]);
      out.push({ url: "/api/lab" + path.dirname(p).slice(API.length).split(path.sep).join("/"), methods });
    }
  }
  return out;
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const v = await platformVerifier();

  // Lab A with a requisition accepted, and a booking.
  const A = await labWithPathologist(v, `Lab A ${tag}`, hash);
  const techA = await labStaff(A.facilityId, "LAB_TECHNICIAN", hash);
  const TA = await labCtx(techA.userId, A.facilityId);
  const cat = (await labCatalogue(A.facilityId)).tests;
  const c = await clinicWithDoctor(v, `Ordering Clinic ${tag}`);
  await prisma.user.update({ where: { id: c.userId }, data: { passwordHash: hash } });
  const D = await clinicCtx(c.userId, c.facilityId);
  const pt = await linkedPatient(c.facilityId);
  const vis = await startVisit(D, { tokenId: (await registerWalkIn(D, { patientId: pt.patientId })).tokenId });
  const req = await orderLabTests(D, vis.encounterId, { labFacilityId: A.facilityId, catalogTestIds: [cat[0].id] });
  const acc = await acceptRequisition(TA, req.id);
  const req2 = await orderLabTests(D, vis.encounterId, { labFacilityId: A.facilityId, catalogTestIds: [cat[1].id] });
  const booker = await sharer();
  const bk = await bookLabTest(booker.userId, { labFacilityId: A.facilityId, catalogTestIds: [cat[0].id], slotStart: tomorrowNine(appNow()) });
  const labPatient = await prisma.patient.findUniqueOrThrow({ where: { id: (await prisma.labAccession.findUniqueOrThrow({ where: { id: acc.accessionId } })).patientId } });
  const SECRETS = [labPatient.fullName, labPatient.id, acc.accessionId, acc.code, req.id, req2.id, bk.id];
  const IDS: Record<string, string> = { accessions: acc.accessionId, requisitions: req2.id, bookings: bk.id, catalogue: cat[0].id };

  // Lab B; another clinic; a hospital doctor.
  const B = await labWithPathologist(v, `Lab B ${tag}`, hash);
  const other = await clinicWithDoctor(v, `Other Clinic ${tag}`);
  await prisma.user.update({ where: { id: other.userId }, data: { passwordHash: hash } });
  const hospUser = await prisma.user.create({ data: { email: `lab-hosp-${tag}@verify.aarogya`, passwordHash: hash, role: "DOCTOR", displayName: "Hospital Doctor" } });
  const dept = await prisma.department.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
  await prisma.hospitalStaffProfile.create({ data: { userId: hospUser.id, departmentId: dept.id, displayRole: "Physician" } });
  await ensurePrimaryMembership(prisma, hospUser.id, PUNE);

  const { base, child } = await startServer({ SMS_PROVIDER: "outbox", WHATSAPP_PROVIDER: "mock" });
  try {
    const cookie = {
      A: await loginAs(base, A.email, PASSWORD), tech: await loginAs(base, techA.email, PASSWORD), B: await loginAs(base, B.email, PASSWORD),
      clinic: await loginAs(base, c.email, PASSWORD), other: await loginAs(base, other.email, PASSWORD), hosp: await loginAs(base, hospUser.email, PASSWORD),
    };
    const call = async (who: keyof typeof cookie | null, method: string, url: string, body?: unknown) => {
      const res = await fetch(base + url, { method, headers: { "content-type": "application/json", ...(who ? { cookie: cookie[who] } : {}) }, ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }) });
      return { status: res.status, text: await res.text() };
    };
    const leaks = (t: string) => SECRETS.filter((s) => t.includes(s));

    report("Control: lab A's technician opens the accession (200)", (await call("tech", "GET", `/api/lab/accessions/${acc.accessionId}`)).status === 200);
    report("Control: lab A's inbox lists the waiting requisition", (await call("tech", "GET", "/api/lab/inbox")).text.includes(req2.id));

    const all = routes();
    report("The sweep found every lab route (19)", all.length >= 19, String(all.length));
    const crossBad: string[] = [], clinicBad: string[] = [], hospBad: string[] = [], anonBad: string[] = [], leaked: string[] = [];
    let calls = 0;
    for (const r of all) {
      const seg = r.url.match(/\/([^/]+)\/\[id\]/)?.[1];
      const url = r.url.replace("[id]", seg ? IDS[seg] ?? "x" : "x");
      for (const m of r.methods) {
        if (r.url === "/api/lab/setup") continue; // a doctor setting up their own lab: covered by lab-core
        const b = await call("B", m, url, {});
        calls += 1;
        if (leaks(b.text).length) leaked.push(`B ${m} ${r.url}`);
        if (r.url.includes("[id]") ? b.status < 400 : b.status >= 500) crossBad.push(`${m} ${r.url} → ${b.status}`);
        const cl = await call("clinic", m, url, {});
        if (cl.status < 400 || leaks(cl.text).length) clinicBad.push(`${m} ${r.url} → ${cl.status}`);
        const h = await call("hosp", m, url, {});
        if (h.status < 400 || leaks(h.text).length) hospBad.push(`${m} ${r.url} → ${h.status}`);
        const a = await call(null, m, url, {});
        if (a.status !== 401) anonBad.push(`${m} ${r.url} → ${a.status}`);
      }
    }
    report("Another lab is refused every route that names lab A's objects", crossBad.length === 0, crossBad.slice(0, 6).join("; ") || `${calls} calls`);
    report("No response to another lab carries lab A's patient (leak canary)", leaked.length === 0, leaked.slice(0, 6).join("; "));
    report("A clinic doctor (even the ordering one) is refused every lab route", clinicBad.length === 0, clinicBad.slice(0, 6).join("; "));
    report("A Hospital OS doctor is refused every lab route", hospBad.length === 0, hospBad.slice(0, 6).join("; "));
    report("Signed out, every lab route is 401", anonBad.length === 0, anonBad.slice(0, 6).join("; "));

    // Roles inside the lab.
    report("The technician can't release (the pathologist's step)", (await call("tech", "POST", `/api/lab/accessions/${acc.accessionId}/release`)).status >= 400);
    report("The technician can't change prices (the admin's step)", (await call("tech", "PATCH", `/api/lab/catalogue/${cat[0].id}`, { priceMinor: 1 })).status >= 400);
    report("…nor add staff", (await call("tech", "POST", "/api/lab/team", { email: B.email })).status >= 400);
    report("Control: lab A's pathologist sees the dashboard (200)", (await call("A", "GET", "/api/lab/dashboard")).status === 200);

    // The clinic side.
    report("Control: the ordering doctor reads the visit's lab orders (200)", (await call("clinic", "GET", `/api/clinic/visits/${vis.encounterId}/lab-orders`)).status === 200);
    report("Another clinic can't read the visit's lab orders (404)", (await call("other", "GET", `/api/clinic/visits/${vis.encounterId}/lab-orders`)).status === 404);
    report("…nor order on that visit", (await call("other", "POST", `/api/clinic/visits/${vis.encounterId}/lab-orders`, { labFacilityId: A.facilityId, catalogTestIds: [cat[0].id] })).status === 404);
    report("…nor print the requisition", (await call("other", "POST", `/api/clinic/lab-orders/${req.id}/print`)).status === 404);
    report("A lab can't print a clinic's requisition", (await call("A", "POST", `/api/clinic/lab-orders/${req.id}/print`)).status >= 400);

    report("The Hospital OS doctor's own hospital route still answers (200)", (await call("hosp", "GET", "/api/hospital/patients")).status === 200);
  } finally {
    child.kill("SIGTERM");
  }
  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
