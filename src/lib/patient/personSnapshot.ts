import { prisma } from "@/lib/db";
import { ageInYears } from "./age";
import { sexCode } from "./sex";
import { requireOwnedPerson } from "@/lib/person/access";
import { memberRecords } from "@/lib/household/proxy";
import { myLabBookings } from "@/lib/lab/orders";
import { listCards } from "@/lib/insurance/cards";
import { listOwnAccessLog } from "@/lib/sharing/accessLog";
import { personHome } from "./personHome";
import { safeSection } from "./experience/section";
import { labTrends, vitalTrends } from "./trends";

/**
 * The restored home's cards (docs/UI_RESTORE_DESIGN.md §6): the signed-in person's own details, vitals and lab trends,
 * timeline, lab bookings, insurance and access log, in one read. The person comes from the session (requireOwnedPerson),
 * never from the request; the records are that person's ACTIVE links (merge-aware), filtered in every query.
 *
 * Lab values are VERIFIED and current only, the rule the Reports screen uses: a result a lab has entered but not
 * released can't reach the person here. Nothing is inferred: no score, no risk, no condition that isn't on the record.
 * Each section fails on its own (UNAVAILABLE), never as a false "nothing recorded".
 */
export interface TimelineItem { id: string; kind: "VISIT" | "LAB" | "PRESCRIPTION" | "ADMISSION"; at: string; facility: string; detail: string | null }

const TIMELINE_MAX = 40;

async function details(personId: string, patientIds: string[]) {
  const P = { in: patientIds };
  const [person, problems, allergies, patients, abha] = await Promise.all([
    prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { displayName: true, dateOfBirth: true, dobPrecision: true, sex: true } }),
    prisma.problem.findMany({
      where: { patientId: P, status: { in: ["ACTIVE", "RECURRENCE", "RELAPSE"] }, OR: [{ verificationStatus: null }, { verificationStatus: { notIn: ["REFUTED", "ENTERED_IN_ERROR"] } }] },
      orderBy: { createdAt: "desc" }, take: 50, select: { diagnosis: true },
    }),
    prisma.allergy.findMany({ where: { patientId: P, status: "ACTIVE" }, orderBy: { recordedAt: "desc" }, take: 50, select: { substance: true } }),
    prisma.patient.findMany({ where: { id: P }, select: { bloodGroup: true, dob: true, dobPrecision: true, sex: true } }),
    prisma.personIdentifier.count({ where: { personId, verificationStatus: "VERIFIED" } }),
  ]);
  const unique = (xs: string[]) => [...new Map(xs.map((x) => [x.trim().toLowerCase(), x.trim()])).values()];
  const groups = unique(patients.map((p) => p.bloodGroup ?? "").filter(Boolean));
  const fromRecord = patients.find((p) => p.dob);
  const dob = person.dateOfBirth ?? fromRecord?.dob ?? null;
  const precision = person.dateOfBirth ? person.dobPrecision : fromRecord?.dobPrecision;
  return {
    name: person.displayName,
    age: ageInYears(dob),
    ageApproximate: !!dob && !!precision && precision !== "DAY",
    sex: sexCode(person.sex) ?? sexCode(patients.find((p) => p.sex)?.sex),
    // Two records that disagree on a blood group: neither is shown.
    bloodGroup: groups.length === 1 ? groups[0] : null,
    conditions: unique(problems.map((p) => p.diagnosis)),
    allergies: unique(allergies.map((a) => a.substance)),
    abhaVerified: abha > 0,
  };
}

const releasedLabs = (patientIds: string[], take: number) =>
  prisma.labResult.findMany({
    where: { status: "VERIFIED", isCurrent: true, labOrder: { patientId: { in: patientIds } } }, orderBy: { resultedAt: "desc" }, take,
    select: { id: true, value: true, numericValue: true, unit: true, resultedAt: true, catalogTest: { select: { name: true } }, labOrder: { select: { id: true, testName: true, encounter: { select: { facility: { select: { name: true } } } } } } },
  });

async function trends(patientIds: string[]) {
  const [vitals, labs] = await Promise.all([
    prisma.vital.findMany({ where: { encounter: { patientId: { in: patientIds }, status: { not: "CANCELLED" } } }, orderBy: { recordedAt: "desc" }, take: 60, select: { recordedAt: true, sbp: true, dbp: true, hr: true, spo2: true, tempC: true } }),
    releasedLabs(patientIds, 200),
  ]);
  return [...vitalTrends(vitals), ...labTrends(labs.map((l) => ({ at: l.resultedAt, test: l.catalogTest?.name ?? l.labOrder.testName, value: l.value, numericValue: l.numericValue, unit: l.unit }))).slice(0, 8)];
}

async function timeline(patientIds: string[]): Promise<TimelineItem[]> {
  const P = { in: patientIds };
  const facility = { select: { name: true } } as const;
  const [visits, admissions, orders, labs] = await Promise.all([
    prisma.encounter.findMany({ where: { patientId: P, status: { not: "CANCELLED" } }, orderBy: { registeredAt: "desc" }, take: TIMELINE_MAX, select: { id: true, registeredAt: true, chiefComplaint: true, facility, diagnoses: { where: { status: { not: "ENTERED_IN_ERROR" }, type: { in: ["FINAL", "PRIMARY", "SECONDARY"] } }, select: { diagnosis: true } } } }),
    prisma.admission.findMany({ where: { encounter: { patientId: P, status: { not: "CANCELLED" } } }, orderBy: { admittedAt: "desc" }, take: TIMELINE_MAX, select: { id: true, admittedAt: true, encounter: { select: { facility } } } }),
    prisma.medicationOrder.findMany({ where: { patientId: P, status: { not: "CANCELLED" } }, orderBy: { orderedAt: "desc" }, take: 120, select: { encounterId: true, drugName: true, genericName: true, orderedAt: true, encounter: { select: { facility } } } }),
    releasedLabs(patientIds, 120),
  ]);
  const grouped = new Map<string, { item: TimelineItem; names: string[] }>();
  const add = (kind: "LAB" | "PRESCRIPTION", id: string, at: Date, place: string, name: string) => {
    const g = grouped.get(`${kind}:${id}`) ?? { item: { id: `${kind}:${id}`, kind, at: at.toISOString(), facility: place, detail: null }, names: [] };
    if (!g.names.includes(name)) g.names.push(name);
    grouped.set(`${kind}:${id}`, g);
  };
  for (const o of orders) add("PRESCRIPTION", o.encounterId, o.orderedAt, o.encounter.facility.name, o.genericName ?? o.drugName);
  for (const l of labs) add("LAB", l.labOrder.id, l.resultedAt, l.labOrder.encounter.facility.name, l.labOrder.testName);
  return [
    ...visits.map((v): TimelineItem => ({ id: `VISIT:${v.id}`, kind: "VISIT", at: v.registeredAt.toISOString(), facility: v.facility.name, detail: v.diagnoses.map((d) => d.diagnosis).join(", ") || v.chiefComplaint })),
    ...admissions.map((a): TimelineItem => ({ id: `ADMISSION:${a.id}`, kind: "ADMISSION", at: a.admittedAt.toISOString(), facility: a.encounter.facility.name, detail: null })),
    ...[...grouped.values()].map((g) => ({ ...g.item, detail: g.names.join(", ") })),
  ].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)).slice(0, TIMELINE_MAX);
}

export async function personSnapshot(userId: string) {
  const personId = await requireOwnedPerson(userId);
  const { patientIds } = await memberRecords(personId);
  const [home, d, tr, tl, labs, insurance, access] = await Promise.all([
    // "New for you", today's doses and the family: one request with the rest (the home has a phone budget to keep).
    safeSection(() => personHome(userId)),
    safeSection(() => details(personId, patientIds)),
    safeSection(() => trends(patientIds)),
    safeSection(() => timeline(patientIds)),
    safeSection(async () => { const r = await myLabBookings(userId); return { toBook: r.orders.length, bookings: r.bookings.slice(0, 3).map((b) => ({ id: b.id, lab: b.lab, tests: b.tests, slotStart: b.slotStart, status: b.status, reportReady: b.reportReady })) }; }),
    safeSection(async () => (await listCards({ userId })).cards.map((c) => ({ id: c.id, payer: c.payerName, plan: c.planName, memberIdMasked: c.memberIdMasked, validTo: c.validTo }))),
    safeSection(async () => (await listOwnAccessLog(userId, { limit: 30 })).entries.filter((e) => e.kind === "RECORD_ACCESSED").slice(0, 3).map((e) => ({ id: e.id, at: e.at, who: e.who, facility: e.facility }))),
  ]);
  return { hasRecord: patientIds.length > 0, home, details: d, trends: tr, timeline: tl, labs, insurance, access };
}
export type PersonSnapshot = Awaited<ReturnType<typeof personSnapshot>>;
