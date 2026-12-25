import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { addClinicLocation } from "@/lib/doctors/locations";
import { requireOwnDoctor } from "@/lib/doctors/profile";
import { createScheduleBlock } from "@/lib/hospital/scheduleBlocks";
import { writeFacilityAiSwitch } from "@/lib/ai/facilitySwitch";
import { ensurePrimaryMembership } from "../../../prisma/seedData/staffMembership";
import { parseBody } from "./validate";

/**
 * Clinic first — the 10-minute set-up (docs/CLINIC_DESIGN.md §2). A verified doctor gives four things: the clinic's
 * name and address, its timings, the fee, and (optionally) rooms. One call makes:
 *   - the clinic as a facility of kind CLINIC in the doctor's own organisation, with the doctor as its admin
 *     (addClinicLocation, the 5a path: one booking engine, one staff profile);
 *   - the weekly sessions (DoctorScheduleBlock rows: the timings the directory and the booking page read);
 *   - ClinicSettings (letterhead, token prefix, paper size), its rooms, and AI OFF for the clinic (a FacilityAiSwitch
 *     row, decided Q14) — with ClinicSetUp, in one transaction.
 * If the second half fails, calling again finishes it (the clinic exists without settings); once settings exist, a
 * second set-up of the same clinic is refused.
 */
const Minute = z.number().int().min(0).max(1440);
export const SetupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  addressLines: z.array(z.string().trim().min(1).max(120)).min(1).max(3),
  city: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^\d{6}$/),
  phone: z.string().trim().regex(/^[0-9+ -]{8,16}$/).optional(),
  lat: z.number().min(6).max(38),
  lng: z.number().min(68).max(98),
  feeMinor: z.number().int().min(0).max(10_000_00),
  timings: z.array(z.object({ days: z.array(z.number().int().min(0).max(6)).min(1).max(7), startMinute: Minute, endMinute: Minute })).min(1).max(6)
    .refine((ts) => ts.every((t) => t.endMinute > t.startMinute), "Each session must end after it starts."),
  slotMinutes: z.number().int().min(5).max(60).default(10),
  rooms: z.array(z.string().trim().min(1).max(40)).max(10).default(["Room 1"]),
  tokenPrefix: z.string().regex(/^[A-Z]$/).default("A"),
  paperSize: z.enum(["A5", "A4"]).default("A5"),
}).strict();
export type SetupInput = z.infer<typeof SetupSchema>;

export interface Letterhead { name: string; addressLines: string[]; phone?: string; registrationLines: string[] }

export function councilLabel(council: string): string {
  return council.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

async function existingUnsetClinic(doctorId: string) {
  const locs = await prisma.practiceLocation.findMany({ where: { doctorId, kind: "CLINIC", active: true }, select: { id: true, facilityId: true }, orderBy: { id: "asc" } });
  for (const l of locs) {
    if (!(await prisma.clinicSettings.findUnique({ where: { facilityId: l.facilityId }, select: { facilityId: true } }))) return l;
  }
  return null;
}

export async function setUpClinic(userId: string, body: unknown) {
  const input = parseBody(SetupSchema, body);
  const doctor = await requireOwnDoctor(userId);
  if (doctor.verificationStatus !== "VERIFIED") throw new ConflictError("Set up a clinic once your registration is verified.");

  // Resume an unfinished set-up rather than making a second clinic.
  const loc = (await existingUnsetClinic(doctor.id)) ?? (await addClinicLocation(userId, {
    name: input.name, feeMinor: input.feeMinor, modes: ["IN_PERSON"], lat: input.lat, lng: input.lng, pincode: input.pincode, city: input.city,
    addressLine: input.addressLines.join(", ").slice(0, 200),
  }));
  const facilityId = loc.facilityId;
  const staff = await prisma.hospitalStaffProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!staff) throw new NotFoundError();

  // Timings: one CLINIC_SESSION block per day and session (the existing engine; it emits nothing, CONFIGURATION).
  const existingBlocks = await prisma.doctorScheduleBlock.count({ where: { facilityId, staffId: staff.id } });
  if (existingBlocks === 0) {
    for (const t of input.timings) for (const day of [...new Set(t.days)]) {
      await createScheduleBlock({ facilityId, staffId: staff.id, type: "CLINIC_SESSION", dayOfWeek: day, startMinute: t.startMinute, endMinute: t.endMinute, slotDurationMinutes: input.slotMinutes, maxConcurrentAppointments: 1 });
    }
  }
  const sessions = await prisma.doctorScheduleBlock.count({ where: { facilityId, staffId: staff.id } });

  const letterhead: Letterhead = {
    name: input.name, addressLines: input.addressLines, ...(input.phone ? { phone: input.phone } : {}),
    registrationLines: [`${doctor.displayName}`, `Reg. No. ${doctor.registrationNumber}, ${councilLabel(doctor.stateCouncil)}`],
  };
  const rooms = [...new Set(input.rooms.length ? input.rooms : ["Room 1"])];
  await prisma.$transaction(async (tx) => {
    if (await tx.clinicSettings.findUnique({ where: { facilityId }, select: { facilityId: true } })) throw new ConflictError("This clinic is already set up.");
    await tx.clinicSettings.create({
      data: { facilityId, letterhead: letterhead as unknown as Prisma.InputJsonValue, tokenPrefix: input.tokenPrefix, paperSize: input.paperSize, setupCompletedAt: new Date(), createdByUserId: userId },
    });
    for (const name of rooms) await tx.clinicRoom.create({ data: { facilityId, name } });
    await ensurePrimaryMembership(tx, userId, facilityId, { isAdmin: true });
    // Decided Q14: AI is off for a new clinic until its admin turns it on (with a reason, audited).
    await writeFacilityAiSwitch(tx, { facilityId, enabled: false, reason: "Off by default for a new clinic (clinic set-up).", userId, via: "HOSPITAL_ADMIN" });
    await emitFacilityEvent(tx, {
      type: "ClinicSetUp", aggregateType: "CLINIC", aggregateId: facilityId, facilityId, actorUserId: userId,
      payload: { facilityId, doctorId: doctor.id, rooms: rooms.length, timings: sessions },
    });
  });
  await recordAuditEvent("clinic.setUp", userId, { doctorId: doctor.id, rooms: rooms.length, sessions }, { facilityId });
  return { facilityId, locationId: loc.id, rooms: rooms.length, sessions };
}

/** The clinic's settings for its own screens (no patient data). */
export async function clinicSettings(facilityId: string) {
  const [s, rooms, facility, location] = await Promise.all([
    prisma.clinicSettings.findUnique({ where: { facilityId } }),
    prisma.clinicRoom.findMany({ where: { facilityId, active: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.facility.findUnique({ where: { id: facilityId }, select: { name: true, aiSwitch: { select: { enabled: true } } } }),
    prisma.practiceLocation.findFirst({ where: { facilityId, kind: "CLINIC" }, orderBy: { createdAt: "asc" }, select: { id: true, feeMinor: true } }),
  ]);
  if (!s || !facility) throw new NotFoundError();
  return {
    facilityId, name: facility.name, letterhead: s.letterhead as unknown as Letterhead, tokenPrefix: s.tokenPrefix, paperSize: s.paperSize,
    pharmacyEnabled: s.pharmacyEnabled, aiEnabled: facility.aiSwitch?.enabled ?? true, rooms, version: s.version,
    location: location ? { id: location.id, feeMinor: location.feeMinor } : null,
  };
}

const UpdateSchema = z.object({
  version: z.number().int().min(1),
  letterhead: z.object({ name: z.string().trim().min(2).max(120), addressLines: z.array(z.string().trim().min(1).max(120)).min(1).max(3), phone: z.string().trim().regex(/^[0-9+ -]{8,16}$/).optional() }).strict().optional(),
  tokenPrefix: z.string().regex(/^[A-Z]$/).optional(),
  paperSize: z.enum(["A5", "A4"]).optional(),
  pharmacyEnabled: z.boolean().optional(),
  addRoom: z.string().trim().min(1).max(40).optional(),
}).strict();

/** The clinic's admin changes its settings (compare-and-set on the version). */
export async function updateClinicSettings(actor: { userId: string; facilityId: string; facilityAdmin: boolean }, body: unknown) {
  if (!actor.facilityAdmin) throw new NotFoundError();
  const b = parseBody(UpdateSchema, body);
  const s = await prisma.clinicSettings.findUnique({ where: { facilityId: actor.facilityId } });
  if (!s) throw new NotFoundError();
  const fields: ("letterhead" | "tokenPrefix" | "paperSize" | "pharmacyEnabled" | "rooms")[] = [];
  const data: Prisma.ClinicSettingsUpdateManyMutationInput = {};
  if (b.letterhead) {
    const old = s.letterhead as unknown as Letterhead;
    data.letterhead = { ...old, name: b.letterhead.name, addressLines: b.letterhead.addressLines, ...(b.letterhead.phone ? { phone: b.letterhead.phone } : {}) } as unknown as Prisma.InputJsonValue;
    fields.push("letterhead");
  }
  if (b.tokenPrefix) { data.tokenPrefix = b.tokenPrefix; fields.push("tokenPrefix"); }
  if (b.paperSize) { data.paperSize = b.paperSize; fields.push("paperSize"); }
  if (b.pharmacyEnabled !== undefined) { data.pharmacyEnabled = b.pharmacyEnabled; fields.push("pharmacyEnabled"); }
  if (b.addRoom) fields.push("rooms");
  if (!fields.length) throw new BadRequestError("Nothing to change.");
  await prisma.$transaction(async (tx) => {
    const r = await tx.clinicSettings.updateMany({ where: { facilityId: actor.facilityId, version: b.version }, data: { ...data, version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("The settings changed in the meantime. Refresh and try again.");
    if (b.addRoom) {
      if ((await tx.clinicRoom.count({ where: { facilityId: actor.facilityId } })) >= 10) throw new BadRequestError("A clinic has at most 10 rooms.");
      await tx.clinicRoom.upsert({ where: { facilityId_name: { facilityId: actor.facilityId, name: b.addRoom } }, create: { facilityId: actor.facilityId, name: b.addRoom }, update: { active: true } });
    }
    await emitFacilityEvent(tx, { type: "ClinicSettingsChanged", aggregateType: "CLINIC", aggregateId: actor.facilityId, facilityId: actor.facilityId, actorUserId: actor.userId, payload: { facilityId: actor.facilityId, fields } });
  });
  await recordAuditEvent("clinic.settingsChanged", actor.userId, { fields }, { facilityId: actor.facilityId });
  return clinicSettings(actor.facilityId);
}
