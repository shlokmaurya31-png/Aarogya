/**
 * Security wave 2 — every patient-facing route refuses another person's objects. Over HTTP on the production build.
 *
 * The route inventory is read from the file system (every route.ts under src/app/api/patient and src/app/api/account),
 * so a new route is swept without anyone adding it. A fresh person A (with their own record) asks:
 *
 *   P1  every dynamic route, every method, with an object id that isn't theirs (a real row of the model the route
 *       addresses, owned by someone else) and with an unknown id: both refused (4xx, never 2xx or 500), with the same
 *       status (no telling whether someone else's object exists), and no response contains the other row's id
 *   P2  every static route that reads an id from its query string, with someone else's ids: no response carries
 *       another person's id
 *   P3  every dynamic route's segments map to a model (a new segment fails the gate until it is mapped), and each was
 *       tried with a real foreign row (or is listed below with why there can be none)
 *
 * The staff side (every hospital route, two facilities, every role) is verify-postgres-tenancy-sweep; which gate covers
 * which route family is src/lib/routeCoverage.test.ts.
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { registerPatientAccount } from "../src/lib/patient/selfRegistration";
import { loginAs, startServer } from "./lib/appServer";
import { ensureFixture } from "../prisma/seedData/tenancyFixtures";
import { provided, sharer, upload } from "./lib/shareFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const ROOT = path.resolve(__dirname, "..");
const tag = Date.now().toString(36);
const PW = "meadow copper signal orchard";

/** Route family → the model each dynamic segment names. Longest prefix wins. */
const MODEL_OF: [string, Record<string, string>][] = [
  ["account/phones/", { id: "loginPhone" }],
  ["patient/abdm/pulls/", { id: "abdmPull" }],
  ["patient/abdm/records/", { id: "externalRecord" }],
  ["patient/access-session/", { id: "patientAccessSession" }],
  ["patient/appointments/", { id: "appointment" }],
  ["patient/checkin/", { id: "preArrivalCheckIn" }],
  ["patient/consent/", { id: "interopConsent" }],
  ["patient/directory-bookings/", { id: "directoryBooking" }],
  ["patient/family/", { id: "patientDelegation" }],
  ["patient/household/children/", { consentId: "parentalConsent" }],
  ["patient/household/consents/", { consentId: "parentalConsent" }],
  ["patient/household/members/", { memberId: "householdMember" }],
  ["patient/household/", { id: "household", personId: "person" }],
  ["patient/insurance/cards/", { id: "insuranceCard" }],
  ["patient/insurance/cashless/", { id: "cashlessRequest" }],
  ["patient/insurance/claim-documents/", { id: "claimDocumentRequest" }],
  ["patient/insurance/orders/", { id: "patientPaymentOrder" }],
  ["patient/lab-bookings/", { id: "labBooking" }],
  ["patient/members/", { personId: "person", documentId: "personDocument" }],
  ["patient/person/access-requests/", { id: "accessRequest" }],
  ["patient/person/notices/", { id: "personNotification" }],
  ["patient/person/prescriptions/", { documentId: "clinicalDocument" }],
  ["patient/person/documents/", { id: "personDocument", n: "#1" }],
  ["patient/person/facts/", { id: "extractedFact", field: "#value" }],
  ["patient/person/links/", { id: "personPatientLink" }],
  ["patient/person/merge/", { id: "personMergeRequest" }],
  ["patient/person/records/", { id: "patientProvidedRecord" }],
  ["patient/person/shares/", { id: "recordShare" }],
  ["patient/proxies/grants/", { id: "proxyGrant" }],
  ["patient/reminders/doses/", { id: "reminderDose" }],
  ["patient/reminders/", { id: "reminderPlan" }],
  ["patient/reports/", { id: "clinicalDocument" }],
  ["patient/uploads/", { id: "uploadSession" }],
];
/** Models that can't have a row owned by someone else in this database (none so far). */
const NO_FOREIGN_ROW: Record<string, string> = {};

function routes(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (statSync(path.join(ROOT, p)).isDirectory()) routes(p, out); else if (f === "route.ts") out.push(p);
  }
  return out;
}

async function main() {
  // Person A: their own record, nothing else.
  const email = `sweep-a-${tag}@verify.aarogya`;
  const reg = await registerPatientAccount({ facilityId: "fac-amc-pune", fullName: `Sweep A ${tag}`, email, passwordHash: await hashPassword(PW), sex: "M", dob: new Date("1990-01-01") });
  if (reg.status !== "LINKED_NEW") throw new Error(reg.status);
  const A = { userId: reg.userId, personId: (await prisma.personAccount.findUniqueOrThrow({ where: { userId: reg.userId } })).personId, patientId: reg.patientId! };
  const fields = new Map<string, Set<string>>(), optional = new Map<string, Set<string>>();
  for (const m of Prisma.dmmf.datamodel.models) { const k = m.name[0].toLowerCase() + m.name.slice(1); fields.set(k, new Set(m.fields.map((f) => f.name))); optional.set(k, new Set(m.fields.filter((f) => !f.isRequired).map((f) => f.name))); }
  /** A row of `model` that isn't A's. */
  const foreign = async (model: string): Promise<string | null> => {
    if (model === "person") return (await prisma.person.findFirst({ where: { id: { not: A.personId } }, select: { id: true } }))?.id ?? null;
    const f = fields.get(model) ?? new Set<string>(), opt = optional.get(model) ?? new Set<string>();
    const notMine = (k: string, v: string) => (opt.has(k) ? { OR: [{ [k]: { not: v } }, { [k]: null }] } : { [k]: { not: v } });
    const not: Record<string, unknown>[] = [];
    for (const k of ["personId", "ownerPersonId", "subjectPersonId", "grantorPersonId", "requesterPersonId", "createdByPersonId", "managerPersonId"]) if (f.has(k)) not.push(notMine(k, A.personId));
    for (const k of ["userId", "createdByUserId", "requestedByUserId"]) if (f.has(k)) not.push(notMine(k, A.userId));
    if (f.has("patientId")) not.push(notMine("patientId", A.patientId));
    const delegate = (prisma as unknown as Record<string, { findFirst: (a: object) => Promise<{ id: string } | null> }>)[model];
    if (!delegate) throw new Error(`no model ${model}`);
    return (await delegate.findFirst({ where: not.length ? { AND: not } : {}, select: { id: true } }))?.id ?? null;
  };

  const noidaFac = await prisma.facility.findUniqueOrThrow({ where: { id: "fac-amc-noida" }, select: { id: true, organizationId: true } });
  const noida = { facilityId: noidaFac.id, organizationId: noidaFac.organizationId };
  // Someone else (B, with a second person C) for the kinds the generic builder can't make: a proxy grant and a merge request.
  const other = async (n: string) => { const r = await registerPatientAccount({ facilityId: "fac-amc-noida", fullName: `Sweep ${n} ${tag}`, email: `sweep-${n}-${tag}@verify.aarogya`, passwordHash: "x", sex: "F", dob: new Date("1985-05-05") }); if (r.status !== "LINKED_NEW") throw new Error(r.status); return { userId: r.userId, personId: (await prisma.personAccount.findUniqueOrThrow({ where: { userId: r.userId } })).personId }; };
  const B = await other("b"), C = await other("c");
  if (!(await prisma.proxyGrant.findFirst({ where: { proxyPersonId: { not: A.personId }, memberPersonId: { not: A.personId } }, select: { id: true } })))
    await prisma.proxyGrant.create({ data: { memberPersonId: C.personId, proxyPersonId: B.personId, basis: "MEMBER_CHOICE", status: "ACTIVE", grantedByPersonId: C.personId } });
  if (!(await prisma.personMergeRequest.findFirst({ where: { personId: { not: A.personId } }, select: { id: true } })))
    await prisma.personMergeRequest.create({ data: { personId: B.personId, sourcePersonId: C.personId, initiatedByUserId: B.userId, targetCodeHash: "x".repeat(64), sourceCodeHash: "y".repeat(64), expiresAt: new Date(Date.now() + 3_600_000) } });
  // And a person with a record, an upload, a patient-provided entry, an access request and a share (the kinds no other
  // fixture here makes), so every route is tried with a real row whichever gates ran before.
  const S = await sharer();
  const enumFirst = (name: string) => Prisma.dmmf.datamodel.enums.find((e) => e.name === name)!.values[0].name;
  await upload(S.personId, `Sweep upload ${tag}`);
  await provided(S.personId, "DIAGNOSIS", { text: `Sweep diagnosis ${tag}` });
  const staffUser = (await prisma.user.findFirstOrThrow({ where: { role: "DOCTOR", facilityMemberships: { some: { facilityId: "fac-amc-pune", status: "ACTIVE" } } }, select: { id: true } })).id;
  await prisma.accessRequest.create({ data: { personId: S.personId, patientId: S.pune, requesterKind: enumFirst("AccessRequesterKind") as never, requesterUserId: staffUser, requesterFacilityId: "fac-amc-pune", purpose: enumFirst("SharePurpose") as never, expiresAt: new Date(Date.now() + 86_400_000) } });
  await prisma.recordShare.create({ data: { personId: S.personId, kind: "CODE", purpose: enumFirst("SharePurpose") as never, expiresAt: new Date(Date.now() + 86_400_000), createdByUserId: S.userId } });
  // Patient experience: someone else's ABDM pull and record, reminder plan and dose, and notice.
  const sPull = await prisma.abdmPull.create({ data: { personId: S.personId, abhaAddress: `sweep${tag}@sbx`, hipId: "MOCK-HIP-DL-001", hipName: "Synthetic City Hospital", hiTypes: ["PRESCRIPTION"], fromDate: new Date("2026-01-01"), toDate: new Date("2026-06-01"), requestedByUserId: S.userId } });
  await prisma.externalRecord.create({ data: { personId: S.personId, pullId: sPull.id, hipId: sPull.hipId, hipName: sPull.hipName, hiType: "PRESCRIPTION", title: "Sweep record", recordedAt: new Date("2026-05-01"), entries: [] } });
  const sPlan = await prisma.reminderPlan.create({ data: { personId: S.personId, recipientPersonId: S.personId, kind: "MEDICINE", times: ["09:00"], startsOn: "2026-01-01", channel: "APP", createdByUserId: S.userId } });
  await prisma.reminderDose.create({ data: { planId: sPlan.id, dueAt: new Date(), status: "SENT" } });
  await prisma.personNotification.create({ data: { personId: S.personId, kind: "PRESCRIPTION_READY", dedupeKey: `sweep-${tag}`, language: "en", title: "t", body: "b" } });
  // Labs: someone else's lab booking (any facility id: the booking names its lab by id only).
  await prisma.labBooking.create({ data: { personId: S.personId, bookedByPersonId: S.personId, labFacilityId: "fac-amc-pune", tests: [], slotStart: new Date(Date.now() + 86_400_000) } });
  const files = [...routes("src/app/api/patient"), ...routes("src/app/api/account")].map((f) => f.replace(/^src\/app\/api\//, "").replace(/\/route\.ts$/, ""));
  const { base, child } = await startServer({ EMAIL_PROVIDER: "" });
  try {
    const cookie = await loginAs(base, email, PW);
    const call = async (method: string, url: string) => {
      const r = await fetch(`${base}/api/${url}`, { method, headers: { cookie, "content-type": "application/json", "x-forwarded-for": `10.240.${randomBytes(1)[0]}.${randomBytes(1)[0]}` }, body: method === "GET" ? undefined : "{}" });
      return { status: r.status, text: await r.text().catch(() => "") };
    };
    const unmapped: string[] = [], noRow: string[] = [], bad: string[] = [];
    let probes = 0, dynamicRoutes = 0;
    for (const route of files.filter((r) => r.includes("["))) {
      dynamicRoutes += 1;
      const map = MODEL_OF.find(([p]) => route.startsWith(p))?.[1];
      const segs = [...route.matchAll(/\[(\w+)\]/g)].map((m) => m[1]);
      if (!map || segs.some((s) => !map[s])) { unmapped.push(route); continue; }
      const realIds: Record<string, string> = {}, fakeIds: Record<string, string> = {};
      let missing = false;
      for (const s of segs) {
        const model = map[s];
        if (model.startsWith("#")) { realIds[s] = fakeIds[s] = model.slice(1); continue; }
        let id = await foreign(model);
        // None in the database yet: make one, owned by another person in another facility (the tenancy fixtures' builder).
        if (!id) { await ensureFixture(prisma, model[0].toUpperCase() + model.slice(1), noida).catch(() => null); id = await foreign(model); }
        if (!id) { missing = true; if (!NO_FOREIGN_ROW[model]) noRow.push(`${route} (${model})`); break; }
        realIds[s] = id; fakeIds[s] = `c${randomBytes(12).toString("hex")}`;
      }
      if (missing) continue;
      const fill = (ids: Record<string, string>) => route.replace(/\[(\w+)\]/g, (_, s: string) => encodeURIComponent(ids[s]));
      const methods = [...readFileSync(path.join(ROOT, "src/app/api", route, "route.ts"), "utf8").matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].map((m) => m[1]);
      for (const method of methods) {
        probes += 1;
        const real = await call(method, fill(realIds)), fake = await call(method, fill(fakeIds));
        const refused = real.status >= 400 && real.status < 500 && real.status !== 429;
        const leaks = Object.values(realIds).filter((id) => id.length > 8 && real.text.includes(id));
        if (!refused || real.status !== fake.status || leaks.length) bad.push(`${method} ${route}: someone else's ${real.status}, unknown ${fake.status}${leaks.length ? ", echoes the id" : ""}`);
      }
    }
    report("P1: every dynamic patient route, every method: someone else's object is refused exactly like an unknown id, never 2xx or 500, never echoed",
      bad.length === 0, bad.length ? bad.slice(0, 12).join("; ") + (bad.length > 12 ? ` … +${bad.length - 12}` : "") : `${probes} probes over ${dynamicRoutes - unmapped.length - noRow.length} routes`);

    // P2: static routes reading ids from the query string
    const foreignPatient = (await prisma.patient.findFirst({ where: { id: { not: A.patientId } }, select: { id: true } }))!.id;
    const foreignPerson = (await prisma.person.findFirst({ where: { id: { not: A.personId } }, select: { id: true } }))!.id;
    const p2: string[] = [];
    let p2n = 0;
    for (const route of files.filter((r) => !r.includes("["))) {
      const src = readFileSync(path.join(ROOT, "src/app/api", route, "route.ts"), "utf8");
      const params = [...new Set([...src.matchAll(/searchParams\.get\("(\w*(?:[pP]atient|[pP]erson|[mM]ember)\w*)"\)/g)].map((m) => m[1]))];
      if (!params.length || !/export async function GET\b/.test(src)) continue;
      const qs = params.map((p) => `${p}=${encodeURIComponent(/atient/i.test(p) ? foreignPatient : foreignPerson)}`).join("&");
      p2n += 1;
      const r = await call("GET", `${route}?${qs}`);
      if (r.status >= 500 || r.text.includes(foreignPatient) || r.text.includes(foreignPerson)) p2.push(`${route}?${params.join(",")}: ${r.status}${r.status < 500 ? " carries the other id" : ""}`);
    }
    report("P2: static routes reading an id from the query string never return someone else's", p2.length === 0, p2.join("; ") || `${p2n} routes`);
    report("P3: every dynamic route's segments are mapped, and each was tried with a real foreign row", unmapped.length === 0 && noRow.length === 0,
      [...unmapped.map((u) => `unmapped ${u}`), ...noRow.map((n) => `no foreign row ${n}`)].join("; ") || `${dynamicRoutes} dynamic routes`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
