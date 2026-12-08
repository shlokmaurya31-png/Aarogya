import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/**
 * Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §9): the daily metrics, each computed from its source for one India day.
 * Rows are { dims, value, sum? }: counts and sums only. Dimensions are categories, or organisation / facility ids;
 * never a person, patient, user or account id (DIMENSIONS lists every one; metrics.test.ts enforces it).
 */
export type Dims = Record<string, string>;
export interface MetricRow { dims: Dims; value: number; sum?: number }
export interface Bucket { start: Date; end: Date }

/** Every dimension any metric may use. organizationId and facilityId are the only ids. */
export const DIMENSIONS = ["status", "stage", "specialty", "language", "state", "ageBand", "step", "outcome", "documentType", "reason", "mode", "model", "organizationId", "facilityId", "surface", "memberType", "device", "os", "kind", "lane", "city", "cohortWeek", "weekOffset", "week", "role",
  // Command centre §18: duration bands, sign-up source, share and consent categories, event types and consumers, table names.
  "band", "source", "category", "eventType", "consumer", "table", "bucket"] as const;

const n = (v: unknown) => Number(v ?? 0);
const IST_MS = 330 * 60_000;
const WEEK_MS = 7 * 86_400_000;
/** The India week (Monday 00:00 IST) containing an instant. */
export function weekStart(at: Date): Date {
  const local = new Date(at.getTime() + IST_MS);
  const day = (local.getUTCDay() + 6) % 7; // Monday = 0
  const monday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - day);
  return new Date(monday - IST_MS);
}
const rows = async <T>(q: Prisma.Sql) => prisma.$queryRaw<T[]>(q);

/** India pincode prefix → postal circle (approximate state); the first two digits. */
const PIN_CIRCLE: [number, number, string][] = [
  [11, 11, "Delhi"], [12, 13, "Haryana"], [14, 16, "Punjab"], [17, 17, "Himachal Pradesh"], [18, 19, "Jammu and Kashmir"], [20, 28, "Uttar Pradesh / Uttarakhand"],
  [30, 34, "Rajasthan"], [36, 39, "Gujarat"], [40, 44, "Maharashtra"], [45, 48, "Madhya Pradesh"], [49, 49, "Chhattisgarh"], [50, 53, "Telangana / Andhra Pradesh"],
  [56, 59, "Karnataka"], [60, 64, "Tamil Nadu"], [67, 69, "Kerala"], [70, 74, "West Bengal"], [75, 77, "Odisha"], [78, 78, "Assam"], [79, 79, "North East"], [80, 85, "Bihar / Jharkhand"],
];
export function stateFromPincode(pin: string | null | undefined): string {
  const p = Number(String(pin ?? "").slice(0, 2));
  return PIN_CIRCLE.find(([a, b]) => p >= a && p <= b)?.[2] ?? "unknown";
}
export function ageBand(dob: Date | null, at: Date): string {
  if (!dob) return "unknown";
  const y = (at.getTime() - dob.getTime()) / (365.25 * 86_400_000);
  return y < 18 ? "0-17" : y < 30 ? "18-29" : y < 45 ? "30-44" : y < 60 ? "45-59" : "60+";
}
export function deviceOf(ua: string | null | undefined): { device: string; os: string } {
  const s = String(ua ?? "").toLowerCase();
  const os = /android/.test(s) ? "Android" : /iphone|ipad|ios/.test(s) ? "iOS" : /windows/.test(s) ? "Windows" : /mac os|macos|macintosh/.test(s) ? "macOS" : /linux/.test(s) ? "Linux" : "other";
  const device = /ipad|tablet/.test(s) ? "tablet" : /mobile|android|iphone/.test(s) ? "phone" : s ? "desktop" : "unknown";
  return { device, os };
}
const group = (items: Dims[]): MetricRow[] => {
  const m = new Map<string, MetricRow>();
  for (const d of items) { const k = JSON.stringify(d); const r = m.get(k) ?? { dims: d, value: 0 }; r.value += 1; m.set(k, r); }
  return [...m.values()];
};

export const DAILY: Record<string, (b: Bucket) => Promise<MetricRow[]>> = {
  "orgs.byStatus": async (b) => (await rows<{ status: string; c: bigint }>(Prisma.sql`SELECT status::text, count(*) c FROM "Organization" WHERE "createdAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { status: r.status }, value: n(r.c) })),
  "hospitals.byStage": async (b) => (await rows<{ stage: string; c: bigint }>(Prisma.sql`SELECT stage, count(*) c FROM "PlatformLead" WHERE "createdAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { stage: r.stage }, value: n(r.c) })),
  "doctors.verified": async (b) => {
    const docs = await prisma.doctorProfile.findMany({ where: { verificationStatus: "VERIFIED", OR: [{ verifiedAt: null }, { verifiedAt: { lt: b.end } }] }, select: { specialties: { where: { primary: true }, select: { specialty: true } }, locations: { where: { active: true }, select: { pincode: true }, take: 1 } } });
    return group(docs.map((d) => ({ specialty: d.specialties[0]?.specialty ?? "unknown", state: stateFromPincode(d.locations[0]?.pincode) })));
  },
  "doctors.byLanguage": async (b) => {
    const docs = await prisma.doctorProfile.findMany({ where: { verificationStatus: "VERIFIED", OR: [{ verifiedAt: null }, { verifiedAt: { lt: b.end } }] }, select: { languages: true } });
    return group(docs.flatMap((d) => (d.languages.length ? d.languages : ["unknown"]).map((language) => ({ language }))));
  },
  "doctors.queue": async (b) => {
    const open = await prisma.doctorVerificationCase.findMany({ where: { createdAt: { lt: b.end }, OR: [{ decidedAt: null }, { decidedAt: { gte: b.end } }], status: { in: ["OPEN", "INFO_REQUESTED"] } }, select: { createdAt: true } });
    return group(open.map((c) => { const d = (b.end.getTime() - c.createdAt.getTime()) / 86_400_000; return { ageBand: d < 2 ? "<2d" : d <= 7 ? "2-7d" : ">7d" }; }));
  },
  "doctors.complete": async () => {
    const listed = await prisma.doctorProfile.findMany({ where: { listed: true, verificationStatus: "VERIFIED" }, select: { languages: true, _count: { select: { specialties: true, qualifications: true, locations: { where: { active: true } } } } } });
    return group(listed.map((d) => ({ status: d._count.specialties && d._count.qualifications && d._count.locations && d.languages.length ? "complete" : "incomplete" })));
  },
  // Clinic first: new tenant types as aggregates only (each kind's count by state; a clinic's day as counts by kind).
  "providers.byKind": async (b) => {
    // A clinic made by a doctor carries no state name: its practice location's pincode says it (the postal circle).
    const fs = await rows<{ kind: string; state: string | null; pincode: string | null }>(Prisma.sql`
      SELECT coalesce(f.kind::text, 'HOSPITAL') kind, f."stateName" state,
        (SELECT l.pincode FROM "PracticeLocation" l WHERE l."facilityId" = f.id ORDER BY l.id LIMIT 1) pincode
      FROM "Facility" f WHERE f."createdAt" < ${b.end} AND f.status::text = 'ACTIVE'`);
    return group(fs.map((f) => ({ kind: f.kind, state: f.state ?? stateFromPincode(f.pincode) })));
  },
  "clinics.activity": async (b) => {
    const [r] = await rows<{ visits: bigint; prescriptions: bigint; receipts: bigint }>(Prisma.sql`
      SELECT
        (SELECT count(*) FROM "Encounter" e JOIN "Facility" f ON f.id = e."facilityId" WHERE f.kind::text = 'CLINIC' AND e."registeredAt" >= ${b.start} AND e."registeredAt" < ${b.end}) visits,
        (SELECT count(DISTINCT m."encounterId") FROM "MedicationOrder" m JOIN "Encounter" e ON e.id = m."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE f.kind::text = 'CLINIC' AND m."orderedAt" >= ${b.start} AND m."orderedAt" < ${b.end}) prescriptions,
        (SELECT count(*) FROM "Invoice" i JOIN "Facility" f ON f.id = i."facilityId" WHERE f.kind::text = 'CLINIC' AND i."createdAt" >= ${b.start} AND i."createdAt" < ${b.end}) receipts`);
    const msgs = await rows<{ channel: string; c: bigint }>(Prisma.sql`SELECT channel::text channel, count(*) c FROM "OutboundMessage" WHERE status::text = 'SENT' AND "sentAt" >= ${b.start} AND "sentAt" < ${b.end} GROUP BY 1`);
    return [
      { dims: { kind: "visits" }, value: n(r.visits) }, { dims: { kind: "prescriptions" }, value: n(r.prescriptions) }, { dims: { kind: "receipts" }, value: n(r.receipts) },
      ...msgs.map((m) => ({ dims: { kind: `messages.${m.channel}` }, value: n(m.c) })),
    ];
  },
  // Labs: a lab's work as counts only (orders by source, reports released, critical values, home collections).
  "labs.activity": async (b) => {
    const src = await rows<{ source: string; c: bigint }>(Prisma.sql`SELECT source::text source, count(*) c FROM "LabAccession" WHERE "acceptedAt" >= ${b.start} AND "acceptedAt" < ${b.end} GROUP BY 1`);
    const [r] = await rows<{ released: bigint; critical: bigint; home: bigint }>(Prisma.sql`
      SELECT
        (SELECT count(*) FROM "LabAccession" WHERE "releasedAt" >= ${b.start} AND "releasedAt" < ${b.end}) released,
        (SELECT count(*) FROM "LabAccession" WHERE critical AND "releasedAt" >= ${b.start} AND "releasedAt" < ${b.end}) critical,
        (SELECT count(*) FROM "LabBooking" WHERE "homeCollection" AND "collectedAt" >= ${b.start} AND "collectedAt" < ${b.end}) home`);
    return [
      ...src.map((x) => ({ dims: { kind: `orders.${x.source}` }, value: n(x.c) })),
      { dims: { kind: "reports" }, value: n(r.released) }, { dims: { kind: "critical" }, value: n(r.critical) }, { dims: { kind: "homeCollections" }, value: n(r.home) },
    ];
  },
  "patients.accounts": async (b) => {
    const r = await rows<{ language: string | null; dob: Date | null; state: string | null }>(Prisma.sql`
      SELECT p."preferredLanguage" language, p."dateOfBirth" dob,
        (SELECT f."stateName" FROM "PersonPatientLink" l JOIN "Patient" pt ON pt.id = l."patientId" JOIN "Facility" f ON f.id = pt."facilityId" WHERE l."personId" = p.id AND l.status::text = 'ACTIVE' ORDER BY l."createdAt" LIMIT 1) state
      FROM "PersonAccount" a JOIN "Person" p ON p.id = a."personId"
      WHERE a."createdAt" < ${b.end} AND (a."endedAt" IS NULL OR a."endedAt" >= ${b.end})`);
    return group(r.map((x) => ({ language: x.language ?? "unknown", ageBand: ageBand(x.dob, b.end), state: x.state ?? "unknown" })));
  },
  "patients.signups": async (b) => (await rows<{ language: string | null; c: bigint }>(Prisma.sql`SELECT p."preferredLanguage" language, count(*) c FROM "PersonAccount" a JOIN "Person" p ON p.id = a."personId" WHERE a."createdAt" >= ${b.start} AND a."createdAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { language: r.language ?? "unknown" }, value: n(r.c) })),
  "patients.active": async (b) => {
    const out: MetricRow[] = [];
    for (const [kind, days] of [["DAU", 1], ["WAU", 7], ["MAU", 30]] as const) {
      const [r] = await rows<{ c: bigint }>(Prisma.sql`SELECT count(DISTINCT s."userId") c FROM "UserSession" s JOIN "User" u ON u.id = s."userId" WHERE u.role::text = 'PATIENT' AND s."lastSeenAt" >= ${new Date(b.end.getTime() - days * 86_400_000)} AND s."lastSeenAt" < ${b.end}`);
      out.push({ dims: { kind }, value: n(r.c) });
    }
    return out;
  },
  "funnel": async (b) => {
    const [r] = await rows<Record<string, bigint>>(Prisma.sql`
      WITH s AS (SELECT a."personId" pid FROM "PersonAccount" a WHERE a."createdAt" >= ${b.start} AND a."createdAt" < ${b.end})
      SELECT count(*) signup,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "PersonPatientLink" l WHERE l."personId" = s.pid AND l.status::text = 'ACTIVE')) verified,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "PersonDocument" d WHERE d."personId" = s.pid)) upload,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "ExtractedFact" f WHERE f."personId" = s.pid AND f."reviewStatus"::text IN ('CONFIRMED','CORRECTED'))) confirmed,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "RecordShare" r WHERE r."personId" = s.pid)) shared,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "Household" h WHERE h."createdByPersonId" = s.pid)) household
      FROM s`);
    return ["signup", "verified", "upload", "confirmed", "shared", "household"].map((step) => ({ dims: { step }, value: n(r[step]) }));
  },
  "households.members": async (b) => (await rows<{ t: string; c: bigint }>(Prisma.sql`SELECT m."memberType"::text t, count(*) c FROM "HouseholdMember" m JOIN "Household" h ON h.id = m."householdId" WHERE m."createdAt" < ${b.end} AND (h."closedAt" IS NULL OR h."closedAt" >= ${b.end}) AND (m."leftAt" IS NULL OR m."leftAt" >= ${b.end}) GROUP BY 1`)).map((r) => ({ dims: { memberType: r.t }, value: n(r.c) })),
  "app.language": async (b) => (await rows<{ l: string | null; c: bigint }>(Prisma.sql`SELECT p."preferredLanguage" l, count(*) c FROM "PersonAccount" a JOIN "Person" p ON p.id = a."personId" WHERE a."createdAt" < ${b.end} AND a."endedAt" IS NULL GROUP BY 1`)).map((r) => ({ dims: { language: r.l ?? "unknown" }, value: n(r.c) })),
  "app.device": async (b) => group((await prisma.userSession.findMany({ where: { createdAt: { gte: b.start, lt: b.end } }, select: { device: true } })).map((s) => deviceOf(s.device))),
  "records.uploaded": async (b) => (await rows<{ t: string; c: bigint }>(Prisma.sql`SELECT type t, count(*) c FROM "PersonDocument" WHERE "uploadedAt" >= ${b.start} AND "uploadedAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { documentType: r.t }, value: n(r.c) })),
  "records.steps": async (b) => (await rows<{ step: string; lang: string; st: string; c: bigint }>(Prisma.sql`SELECT s.step::text step, p."targetLanguage" lang, s.status::text st, count(*) c FROM "DocumentProcessingStep" s JOIN "DocumentProcessing" p ON p.id = s."processingId" WHERE s."finishedAt" >= ${b.start} AND s."finishedAt" < ${b.end} GROUP BY 1, 2, 3`)).map((r) => ({ dims: { step: r.step, language: r.lang, outcome: r.st }, value: n(r.c) })),
  "records.processingMs": async (b) => { const [r] = await rows<{ c: bigint; s: number | null }>(Prisma.sql`SELECT count(*) c, sum(EXTRACT(EPOCH FROM ("completedAt" - "startedAt")) * 1000) s FROM "DocumentProcessing" WHERE "completedAt" >= ${b.start} AND "completedAt" < ${b.end}`); return [{ dims: {}, value: n(r.c), sum: Math.round(Number(r.s ?? 0)) }]; },
  "records.reviewed": async (b) => (await rows<{ st: string; c: bigint }>(Prisma.sql`SELECT "reviewStatus"::text st, count(*) c FROM "ExtractedFact" WHERE "reviewedAt" >= ${b.start} AND "reviewedAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { outcome: r.st }, value: n(r.c) })),
  "records.failures": async (b) => (await rows<{ e: string | null; c: bigint }>(Prisma.sql`SELECT "lastErrorCode"::text e, count(*) c FROM "DocumentProcessingStep" WHERE status::text = 'FAILED' AND "finishedAt" >= ${b.start} AND "finishedAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { reason: r.e ?? "unknown" }, value: n(r.c) })),
  "ai.requests": async (b) => (await rows<{ mode: string; model: string | null; org: string | null; fac: string | null; outcome: string; c: bigint; cost: bigint | null; tok: bigint | null }>(Prisma.sql`SELECT mode::text mode, model, "organizationId" org, "facilityId" fac, outcome::text outcome, count(*) c, sum("estimatedCostMicroUsd") cost, sum(coalesce("inputTokens",0) + coalesce("outputTokens",0)) tok FROM "AiInteraction" WHERE "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1, 2, 3, 4, 5`))
    .map((r) => ({ dims: { mode: r.mode, model: r.model ?? "none", organizationId: r.org ?? "none", facilityId: r.fac ?? "none", outcome: r.outcome }, value: n(r.c), sum: n(r.cost) })),
  "activity": async (b) => {
    const out: MetricRow[] = [];
    const add = async (kind: string, q: Prisma.Sql) => { for (const r of await rows<{ org: string; fac: string; c: bigint }>(q)) out.push({ dims: { kind, organizationId: r.org, facilityId: r.fac }, value: n(r.c) }); };
    await add("admissions", Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c FROM "Admission" a JOIN "Encounter" e ON e.id = a."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE a."admittedAt" >= ${b.start} AND a."admittedAt" < ${b.end} GROUP BY 1, 2`);
    await add("opdVisits", Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c FROM "Encounter" e JOIN "Facility" f ON f.id = e."facilityId" WHERE e.type::text = 'OPD' AND e."registeredAt" >= ${b.start} AND e."registeredAt" < ${b.end} GROUP BY 1, 2`);
    await add("checkIns", Prisma.sql`SELECT f."organizationId" org, a."facilityId" fac, count(*) c FROM "Appointment" a JOIN "Facility" f ON f.id = a."facilityId" WHERE a.status::text IN ('CHECKED_IN','WAITING','IN_CONSULTATION','COMPLETED') AND a."scheduledStart" >= ${b.start} AND a."scheduledStart" < ${b.end} GROUP BY 1, 2`);
    await add("orders", Prisma.sql`SELECT f."organizationId" org, e."facilityId" fac, count(*) c FROM "LabOrder" o JOIN "Encounter" e ON e.id = o."encounterId" JOIN "Facility" f ON f.id = e."facilityId" WHERE o."orderedAt" >= ${b.start} AND o."orderedAt" < ${b.end} GROUP BY 1, 2`);
    await add("bills", Prisma.sql`SELECT f."organizationId" org, i."facilityId" fac, count(*) c FROM "Invoice" i JOIN "Facility" f ON f.id = i."facilityId" WHERE i."issuedAt" >= ${b.start} AND i."issuedAt" < ${b.end} GROUP BY 1, 2`);
    await add("bookings", Prisma.sql`SELECT f."organizationId" org, a."facilityId" fac, count(*) c FROM "Appointment" a JOIN "Facility" f ON f.id = a."facilityId" WHERE a."createdAt" >= ${b.start} AND a."createdAt" < ${b.end} GROUP BY 1, 2`);
    await add("noShows", Prisma.sql`SELECT f."organizationId" org, a."facilityId" fac, count(*) c FROM "Appointment" a JOIN "Facility" f ON f.id = a."facilityId" WHERE a.status::text = 'NO_SHOW' AND a."scheduledStart" >= ${b.start} AND a."scheduledStart" < ${b.end} GROUP BY 1, 2`);
    return out;
  },
  "directory.noResult": async (b) => (await rows<{ s: string | null; l: string | null; c2: string | null; c: bigint }>(Prisma.sql`SELECT specialty s, language l, city c2, count(*) c FROM "DirectorySearchMiss" WHERE at >= ${b.start} AND at < ${b.end} GROUP BY 1, 2, 3`)).map((r) => ({ dims: { specialty: r.s ?? "any", language: r.l ?? "any", city: r.c2 ?? "any" }, value: n(r.c) })),
  "signins.failed": async (b) => (await rows<{ s: string; r: string; c: bigint }>(Prisma.sql`SELECT surface s, reason r, count(*) c FROM "FailedSignIn" WHERE at >= ${b.start} AND at < ${b.end} GROUP BY 1, 2`)).map((r) => ({ dims: { surface: r.s, reason: r.r }, value: n(r.c) })),
  // Compliance (§5.10): closures waiting to be purged, and consent decisions by purpose (aggregates).
  "persons.closing": async () => [{ dims: {}, value: n((await rows<{ c: bigint }>(Prisma.sql`SELECT count(*) c FROM "Person" WHERE status::text = 'CLOSED' AND "purgedAt" IS NULL`))[0].c) }],
  "consents": async (b) => (await rows<{ p: string; d: string; c: bigint }>(Prisma.sql`SELECT purpose::text p, decision::text d, count(*) c FROM "PersonConsent" WHERE "createdAt" < ${b.end} GROUP BY 1, 2`)).map((r) => ({ dims: { kind: `${r.p}: ${r.d}` }, value: n(r.c) })),
  // Console 3 (§9): weekly sign-up cohorts and week-1..12 retention, as of this day (a snapshot: the last 13 cohorts).
  "cohort.retained": async (b) => {
    const first = weekStart(new Date(b.end.getTime() - 13 * WEEK_MS));
    const accts = await rows<{ pid: string; at: Date }>(Prisma.sql`SELECT "personId" pid, "createdAt" at FROM "PersonAccount" WHERE "createdAt" >= ${first} AND "createdAt" < ${b.end}`);
    if (!accts.length) return [];
    const act = await rows<{ pid: string; at: Date }>(Prisma.sql`
      WITH p AS (SELECT a."personId" pid, a."userId" uid FROM "PersonAccount" a WHERE a."createdAt" >= ${first} AND a."createdAt" < ${b.end})
      SELECT p.pid, s."createdAt" at FROM "UserSession" s JOIN p ON p.uid = s."userId" WHERE s."createdAt" >= ${first} AND s."createdAt" < ${b.end}
      UNION ALL SELECT p.pid, s."lastSeenAt" FROM "UserSession" s JOIN p ON p.uid = s."userId" WHERE s."lastSeenAt" >= ${first} AND s."lastSeenAt" < ${b.end}
      UNION ALL SELECT d."personId", d."uploadedAt" FROM "PersonDocument" d JOIN p ON p.pid = d."personId" WHERE d."uploadedAt" >= ${first} AND d."uploadedAt" < ${b.end}
      UNION ALL SELECT f."personId", f."reviewedAt" FROM "ExtractedFact" f JOIN p ON p.pid = f."personId" WHERE f."reviewedAt" >= ${first} AND f."reviewedAt" < ${b.end}
      UNION ALL SELECT r."personId", r."createdAt" FROM "RecordShare" r JOIN p ON p.pid = r."personId" WHERE r."createdAt" >= ${first} AND r."createdAt" < ${b.end}
      UNION ALL SELECT i."personId", i."createdAt" FROM "AiInteraction" i JOIN p ON p.pid = i."personId" AND p.uid = i."userId" WHERE i."createdAt" >= ${first} AND i."createdAt" < ${b.end}`);
    const cohortOf = new Map(accts.map((a) => [a.pid, weekStart(a.at).getTime()]));
    const sizes = new Map<number, number>();
    for (const w of cohortOf.values()) sizes.set(w, (sizes.get(w) ?? 0) + 1);
    const seen = new Map<string, Set<string>>(); // "cohort|offset" -> persons
    for (const x of act) {
      const c = cohortOf.get(x.pid); if (c === undefined) continue;
      const k = Math.floor((weekStart(x.at).getTime() - c) / WEEK_MS);
      if (k < 1 || k > 12) continue;
      const key = `${c}|${k}`; const set = seen.get(key) ?? new Set<string>(); set.add(x.pid); seen.set(key, set);
    }
    const out: MetricRow[] = [];
    for (const [c, n] of sizes) {
      const cw = new Date(c + IST_MS).toISOString().slice(0, 10);
      out.push({ dims: { cohortWeek: cw, weekOffset: "0" }, value: n });
      for (let k = 1; k <= 12; k++) if (c + k * WEEK_MS < b.end.getTime()) out.push({ dims: { cohortWeek: cw, weekOffset: String(k) }, value: seen.get(`${c}|${k}`)?.size ?? 0 });
    }
    return out;
  },
  // Console 3: hospital staff active per week (a session seen), per organisation; the last 12 weeks, as of this day.
  "staff.weeklyActive": async (b) => {
    const first = weekStart(new Date(b.end.getTime() - 12 * WEEK_MS));
    const r = await rows<{ uid: string; org: string; role: string; at: Date }>(Prisma.sql`
      SELECT DISTINCT s."userId" uid, f."organizationId" org, u.role::text role, s."lastSeenAt" at FROM "UserSession" s
      JOIN "User" u ON u.id = s."userId" JOIN "FacilityMembership" m ON m."userId" = s."userId" JOIN "Facility" f ON f.id = m."facilityId"
      WHERE u.role::text NOT IN ('PATIENT', 'STUDENT', 'EDUCATOR', 'AAROGYA_ADMIN') AND s."lastSeenAt" >= ${first} AND s."lastSeenAt" < ${b.end}`);
    const by = new Map<string, Set<string>>();
    for (const x of r) { const key = `${new Date(weekStart(x.at).getTime() + IST_MS).toISOString().slice(0, 10)}|${x.org}|${x.role}`; const set = by.get(key) ?? new Set<string>(); set.add(x.uid); by.set(key, set); }
    return [...by].map(([k, set]) => { const [week, organizationId, role] = k.split("|"); return { dims: { week, organizationId, role }, value: set.size }; });
  },
  // Console 3 (§14 g): AI budgets and provider health, from the accounting rows (aggregates only).
  "ai.facilityBudget": async (b) => {
    const r = await rows<{ org: string; fac: string; tok: bigint }>(Prisma.sql`SELECT "organizationId" org, "facilityId" fac, sum("inputTokens" + "outputTokens") tok FROM "AiInteraction" WHERE "facilityId" IS NOT NULL AND "organizationId" IS NOT NULL AND "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1, 2`);
    const { facilityTokenBudget } = await import("@/lib/rag/tokenBudget");
    const out: MetricRow[] = [];
    for (const x of r) out.push({ dims: { organizationId: x.org, facilityId: x.fac }, value: n(x.tok), sum: (await facilityTokenBudget(x.fac))?.budget ?? 0 });
    return out;
  },
  "ai.personBudget": async (b) => {
    const r = await rows<{ pid: string; tok: bigint }>(Prisma.sql`SELECT "personId" pid, sum("inputTokens" + "outputTokens") tok FROM "AiInteraction" WHERE "personId" IS NOT NULL AND role = 'PATIENT' AND "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1`);
    const { personTokenBudget } = await import("@/lib/rag/personTokenBudget");
    const bands: Dims[] = [];
    for (const x of r) {
      const budget = await personTokenBudget(x.pid).catch(() => 0);
      const share = budget > 0 ? n(x.tok) / budget : 0;
      bands.push({ kind: share >= 1 ? "at the limit" : share >= 0.8 ? "80-100%" : share >= 0.5 ? "50-80%" : "under 50%" });
    }
    return group(bands);
  },
  "ai.provider": async (b) => (await rows<{ p: string | null; o: string; c: bigint; ms: bigint | null }>(Prisma.sql`SELECT provider p, outcome::text o, count(*) c, sum("latencyMs") ms FROM "AiInteraction" WHERE "createdAt" >= ${b.start} AND "createdAt" < ${b.end} AND provider IS NOT NULL AND tier IS DISTINCT FROM 0 GROUP BY 1, 2`))
    .map((x) => ({ dims: { model: x.p ?? "none", outcome: x.o }, value: n(x.c), sum: n(x.ms) })),
  "ai.providerLastOk": async (b) => (await rows<{ p: string | null; at: Date }>(Prisma.sql`SELECT provider p, max("createdAt") at FROM "AiInteraction" WHERE outcome::text = 'ANSWERED' AND provider IS NOT NULL AND tier IS DISTINCT FROM 0 AND "createdAt" < ${b.end} GROUP BY 1`))
    .map((x) => ({ dims: { model: x.p ?? "none" }, value: Math.floor(x.at.getTime() / 1000) })),
  "events": async (b) => (await rows<{ st: string; c: bigint }>(Prisma.sql`SELECT status::text st, count(*) c FROM "DomainEventOutbox" WHERE "occurredAt" >= ${b.start} AND "occurredAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { status: r.st }, value: n(r.c) })),
};

export const HOURLY: Record<string, (b: Bucket, isCurrent: boolean) => Promise<MetricRow[]>> = {
  // Snapshots: only the current hour is measured (a past hour's backlog can't be reconstructed); a re-run of the same
  // hour replaces it.
  "outbox.backlog": async (_b, cur) => (cur ? (await rows<{ bulk: boolean; c: bigint }>(Prisma.sql`SELECT bulk, count(*) c FROM "DomainEventOutbox" WHERE status::text IN ('PENDING','RETRY') GROUP BY 1`)).map((r) => ({ dims: { lane: r.bulk ? "bulk" : "live" }, value: n(r.c) })) : []),
  "db.bytes": async (_b, cur) => (cur ? [{ dims: {}, value: n((await rows<{ b: bigint }>(Prisma.sql`SELECT pg_database_size(current_database()) b`))[0].b) }] : []),
  "ai.requests": async (b) => (await rows<{ outcome: string; c: bigint; cost: bigint | null }>(Prisma.sql`SELECT outcome::text outcome, count(*) c, sum("estimatedCostMicroUsd") cost FROM "AiInteraction" WHERE "createdAt" >= ${b.start} AND "createdAt" < ${b.end} GROUP BY 1`)).map((r) => ({ dims: { outcome: r.outcome }, value: n(r.c), sum: n(r.cost) })),
};
