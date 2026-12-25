import { z } from "zod";
import { prisma } from "@/lib/db";
import { BadRequestError } from "@/lib/auth/rbac";
import { parseBody } from "./validate";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { listLoginPhones } from "@/lib/auth/loginPhones";
import type { ClinicContext } from "./context";

/**
 * Clinic pilot (b) — a doctor's critical alerts on their phone. The phone is their verified work phone (LoginPhone,
 * verified by a code); the choice is per channel (WhatsApp, SMS), theirs alone, and opting out wins at once. Only
 * no-content messages go this way ("A critical result needs your attention. Open Aarogya.").
 */
const CHANNELS = ["WHATSAPP", "SMS"] as const;

export async function staffAlertSettings(ctx: ClinicContext) {
  const [phones, prefs] = await Promise.all([listLoginPhones(ctx.session.userId), prisma.staffAlertPreference.findMany({ where: { userId: ctx.session.userId } })]);
  return {
    phone: phones.length ? phones[phones.length - 1].phone : null,
    channels: CHANNELS.map((c) => ({ channel: c, optedIn: prefs.some((p) => p.channel === c && p.status === "OPTED_IN") })),
  };
}

const SetSchema = z.object({ channel: z.enum(CHANNELS), optedIn: z.boolean() }).strict();

export async function setStaffAlert(ctx: ClinicContext, body: unknown) {
  const b = parseBody(SetSchema, body);
  const userId = ctx.session.userId;
  const phone = await prisma.loginPhone.findFirst({ where: { userId, status: "VERIFIED" }, orderBy: { verifiedAt: "desc" }, select: { id: true } });
  if (b.optedIn && !phone) throw new BadRequestError("Add and verify your mobile number first.");
  const prev = await prisma.staffAlertPreference.findUnique({ where: { userId_channel: { userId, channel: b.channel } } });
  const to = b.optedIn ? "OPTED_IN" : "OPTED_OUT";
  if (prev?.status === to && (!b.optedIn || prev.loginPhoneId === phone?.id)) return staffAlertSettings(ctx);
  if (!prev && !b.optedIn) return staffAlertSettings(ctx);
  await prisma.$transaction(async (tx) => {
    const row = prev
      ? await tx.staffAlertPreference.update({ where: { id: prev.id }, data: { status: to, loginPhoneId: phone?.id ?? prev.loginPhoneId, recordedAt: new Date(), version: { increment: 1 } } })
      : await tx.staffAlertPreference.create({ data: { userId, channel: b.channel, status: to, loginPhoneId: phone!.id } });
    await emitFacilityEvent(tx, {
      type: "StaffAlertPreferenceChanged", aggregateType: "MESSAGING_PREFERENCE", aggregateId: row.id, facilityId: ctx.facilityId, actorUserId: userId,
      payload: { preferenceId: row.id, channel: b.channel, from: prev?.status ?? null, to },
    });
  });
  await recordAuditEvent("clinic.alertPreferenceChanged", userId, { channel: b.channel, to }, { facilityId: ctx.facilityId });
  return staffAlertSettings(ctx);
}
