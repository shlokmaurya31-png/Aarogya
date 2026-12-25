import { z } from "zod";
import { prisma } from "@/lib/db";
import { BadRequestError, TooManyRequestsError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { rateLimit } from "@/lib/auth/rateLimit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { parseBody } from "./validate";
import type { ClinicContext } from "./context";

/**
 * Clinic pilot (f) — "Send feedback": any member of a clinic's staff, free text and (optionally) a screenshot the app
 * made of the screen with the work area's text masked (src/components/clinic/Feedback.tsx), which they saw before
 * sending. One transaction: a SupportTicket in the console's queue (source CLINIC, tagged feedback, the clinic's
 * organisation and the sender's account by id), its first event the text, the ClinicFeedback row with the image, and
 * ClinicFeedbackSent. 20 a day per login.
 */
const MAX_IMAGE = 600 * 1024;
const Schema = z.object({
  text: z.string().trim().min(3).max(2000),
  screenshot: z.string().max(Math.ceil((MAX_IMAGE * 4) / 3) + 64).optional(),
  screen: z.string().trim().max(80).regex(/^\/clinic[\w/-]*$/).optional(),
}).strict();

function image(dataUrl: string): { bytes: Uint8Array<ArrayBuffer>; type: string } {
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw new BadRequestError("The screenshot must be a JPEG or PNG image.");
  const bytes = Buffer.from(m[2], "base64");
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if ((m[1] === "image/jpeg" && !jpeg) || (m[1] === "image/png" && !png)) throw new BadRequestError("The screenshot isn't a valid image.");
  if (bytes.length > MAX_IMAGE) throw new BadRequestError("The screenshot is too large.");
  return { bytes: new Uint8Array(bytes), type: m[1] };
}

export async function sendFeedback(ctx: ClinicContext, body: unknown) {
  const b = parseBody(Schema, body);
  const rl = await rateLimit(`clinic-feedback:${ctx.session.userId}`, 20, 86_400_000);
  if (!rl.allowed) throw new TooManyRequestsError(rl.retryAfterMs, "Too much feedback today. Try again tomorrow.");
  const shot = b.screenshot ? image(b.screenshot) : null;
  const facility = await prisma.facility.findUniqueOrThrow({ where: { id: ctx.facilityId }, select: { name: true, organizationId: true } });
  const out = await prisma.$transaction(async (tx) => {
    const ticket = await tx.supportTicket.create({ data: { subject: `Feedback from ${facility.name}`.slice(0, 200), source: "CLINIC", organizationId: facility.organizationId, accountId: ctx.session.userId, status: "OPEN", tags: ["feedback", "clinic-pilot", ...(b.screen ? [b.screen.slice(0, 30)] : [])], slaHours: 48 } });
    await tx.supportTicketEvent.create({ data: { ticketId: ticket.id, byUserId: ctx.session.userId, text: b.text } });
    const fb = await tx.clinicFeedback.create({ data: { facilityId: ctx.facilityId, userId: ctx.session.userId, ticketId: ticket.id, text: b.text, ...(shot ? { screenshot: shot.bytes, screenshotType: shot.type } : {}) } });
    await emitFacilityEvent(tx, { type: "ClinicFeedbackSent", aggregateType: "CLINIC", aggregateId: ctx.facilityId, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, feedbackId: fb.id, ticketId: ticket.id, screenshot: !!shot } });
    return { feedbackId: fb.id, ticketId: ticket.id };
  });
  await recordAuditEvent("clinic.feedbackSent", ctx.session.userId, { feedbackId: out.feedbackId, screenshot: !!shot }, { facilityId: ctx.facilityId });
  return { ...out, sent: true };
}
