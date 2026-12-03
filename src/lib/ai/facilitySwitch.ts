import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { recordAuditEvent } from "@/lib/auth/audit";
import { aiPaused } from "@/lib/platform/switches";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";

/**
 * RAG Phase 8b, decision 2d: AI on or off for one facility.
 *
 *   off     at once, by the hospital admin (ai:facility:switch) or a console admin; read on every request, no cache
 *   on      only while the platform-wide switch is on (AI not paused, not in maintenance); otherwise refused
 *   while off  staff AI that needs a model is refused (503, FACILITY_AI_OFF); answers that need none (Tier 0: the
 *           structured readers, operations questions) still work
 *   always  audited, and FacilityAiSwitchChanged in the same transaction as the change
 */
export const FACILITY_AI_OFF_MESSAGE = "AI is turned off for this hospital. Answers from the record's own data still work; ask your administrator.";
export type SwitchVia = "HOSPITAL_ADMIN" | "CONSOLE";

export async function facilityAiOff(facilityId: string | null | undefined): Promise<boolean> {
  if (!facilityId) return false;
  const row = await prisma.facilityAiSwitch.findUnique({ where: { facilityId }, select: { enabled: true } });
  return row?.enabled === false;
}

export async function facilityAiStatus(facilityId: string) {
  const row = await prisma.facilityAiSwitch.findUnique({ where: { facilityId }, select: { enabled: true, reason: true, changedAt: true, changedVia: true } });
  return { facilityId, enabled: row?.enabled ?? true, reason: row?.reason ?? null, changedAt: row?.changedAt ?? null, changedVia: row?.changedVia ?? null, platformPaused: await aiPaused() };
}

/** Validates a change: the facility exists, a reason, and "on" only while the platform-wide switch is on. */
export async function checkFacilityAiChange(facilityId: string, body: { enabled?: unknown; reason?: unknown }): Promise<{ enabled: boolean; reason: string }> {
  if (!(await prisma.facility.findUnique({ where: { id: facilityId }, select: { id: true } }))) throw new NotFoundError("Facility not found.");
  if (typeof body.enabled !== "boolean") throw new BadRequestError("enabled (true or false) is required.");
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (reason.length < 5) throw new BadRequestError("A reason is required.");
  if (body.enabled && (await aiPaused())) throw new ConflictError("AI is paused for the whole platform: a facility's AI can be turned back on only while the platform-wide switch is on.");
  return { enabled: body.enabled, reason };
}

/** The change and its event, in the caller's transaction (the console adds its own audit row in the same one). */
export async function writeFacilityAiSwitch(tx: Prisma.TransactionClient, c: { facilityId: string; enabled: boolean; reason: string; userId: string; via: SwitchVia }) {
  await tx.facilityAiSwitch.upsert({
    where: { facilityId: c.facilityId },
    create: { facilityId: c.facilityId, enabled: c.enabled, reason: c.reason, changedByUserId: c.userId, changedVia: c.via },
    update: { enabled: c.enabled, reason: c.reason, changedByUserId: c.userId, changedVia: c.via, changedAt: new Date() },
  });
  await emitFacilityEvent(tx, { type: "FacilityAiSwitchChanged", aggregateType: "FACILITY", aggregateId: c.facilityId, facilityId: c.facilityId, actorUserId: c.userId, payload: { facilityId: c.facilityId, enabled: c.enabled, via: c.via } });
}

/** The hospital admin's switch (their own facility only: the route resolves it from the membership). */
export async function setFacilityAiSwitch(admin: { userId: string; facilityId: string }, body: { enabled?: unknown; reason?: unknown }) {
  const c = await checkFacilityAiChange(admin.facilityId, body);
  await prisma.$transaction((tx) => writeFacilityAiSwitch(tx, { facilityId: admin.facilityId, ...c, userId: admin.userId, via: "HOSPITAL_ADMIN" }));
  await recordAuditEvent("hospital.ai.facility-switch.changed", admin.userId, { enabled: c.enabled, reason: c.reason }, { facilityId: admin.facilityId });
  return facilityAiStatus(admin.facilityId);
}
