import { NextRequest, NextResponse } from "next/server";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { approveDangerous, cancelDangerous, dangerousMode, prepareDangerous, requestDangerous } from "@/lib/platform/actions";
import * as keys from "@/lib/platform/passkeys";
import * as prefs from "@/lib/platform/prefs";
import { retryEvent } from "@/lib/platform/spine";
import * as reports from "@/lib/platform/reports/service";
import { parseRange } from "@/lib/platform/metrics/query";
import { TILE_IDS } from "@/lib/platform/tiles";
import * as ops from "@/lib/platform/operations";
import * as c2 from "@/lib/platform/console2";
import { resetDemoClinic } from "@/lib/clinic/demo";
import * as bg from "@/lib/platform/breakGlass";
import { launchItemsFromDocs } from "@/lib/platform/launchDocs";
import { rateLimit } from "@/lib/auth/rateLimit";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";

/**
 * Platform console: every action (docs/PLATFORM_CONSOLE_DESIGN.md §3–5). POST { op, ... }. Each op checks the
 * member's role on the server (operations.ts, actions.ts); a viewer is refused every one. 60 a minute per member.
 */
type Body = Record<string, unknown>;
const s = (b: Body, k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");

export async function POST(req: NextRequest) {
  try {
    const actor = await requireConsole("VIEW");
    const limit = await rateLimit(`console:${actor.userId}`, 60, 60_000);
    if (!limit.allowed) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    const b = ((await req.json().catch(() => null)) ?? {}) as Body;
    let result: unknown = { ok: true };
    switch (b.op) {
      case "dangerous.request": result = await requestDangerous(actor, b.kind, b.params, b.reason, b.code, b.passkey); break;
      // Command centre §16: which path a request will take, and (single owner) the passkey challenge bound to it.
      case "dangerous.mode": { const d = prepareDangerous(b.kind, b.params); result = { mode: await dangerousMode(actor, d.kind) }; break; }
      case "dangerous.passkeyOptions": { const d = prepareDangerous(b.kind, b.params); result = await keys.stepUpOptions(actor, d.kind, d.params); break; }
      // Command centre §17.4: a member's own preferences (layout and favourites audited; the rest bookkeeping).
      case "prefs.bookkeeping": await prefs.savePrefBookkeeping(actor, b); break;
      case "prefs.favourite": await prefs.toggleFavourite(actor, b.item); break;
      case "prefs.layout": result = await prefs.saveLayout(actor, b.layout, TILE_IDS); break;
      // Command centre §19: reports (generation and schedules audited, with their events).
      case "report.generate": { const q = Object.fromEntries(new URLSearchParams(typeof b.query === "string" ? b.query.slice(0, 300) : "")); result = await reports.generateReport(actor, b.template, parseRange(q), reports.cleanFilters(b.filters)); break; }
      case "report.monthPair": result = await reports.monthPair(actor, b.template, reports.cleanFilters(b.filters)); break;
      case "report.schedule.create": result = await reports.createSchedule(actor, b); break;
      case "report.schedule.delete": await reports.deleteSchedule(actor, s(b, "id")); break;
      case "spine.retry": result = await retryEvent(actor, s(b, "eventId"), b.reason); break;
      case "passkey.options": result = await keys.registrationOptions(actor, b.code); break;
      case "passkey.add": result = await keys.finishRegistration(actor, b); break;
      case "passkey.rename": await keys.renamePasskey(actor, s(b, "id"), b.name); break;
      case "passkey.revoke": await keys.revokePasskey(actor, s(b, "id"), b.code); break;
      case "dangerous.approve": await approveDangerous(actor, s(b, "id"), b.code); break;
      case "dangerous.cancel": await cancelDangerous(actor, s(b, "id")); break;
      case "ai.pause": await ops.pauseAi(actor, b.reason); break;
      case "maintenance": await ops.setMaintenance(actor, b.on === true, b.reason); break;
      case "switch.off": await ops.switchOff(actor, b.key, b.reason); break;
      case "member.add": await ops.addMember(actor, b.email, b.role); break;
      case "member.remove": await ops.removeMember(actor, s(b, "memberId")); break;
      case "session.revoke": await ops.revokeConsoleSession(actor, s(b, "sessionId")); break;
      case "hospitalAdmin.lock": await ops.lockHospitalAdmin(actor, s(b, "userId"), b.locked === true, b.reason); break;
      case "hospitalAdmin.mfaReset": await ops.resetHospitalAdminMfa(actor, s(b, "userId"), b.reason); break;
      case "patient.lookup": result = { account: await ops.lookupPatientAccount(actor, { personId: b.personId, phone: b.phone, reason: b.reason }) }; break;
      case "patient.lock": await ops.setPatientLocked(actor, s(b, "personId"), b.locked === true, b.reason); break;
      case "patient.closure": await ops.decideClosure(actor, s(b, "personId"), b.decision, b.reason); break;
      case "doctor.decide": result = await ops.decideDoctor(actor, s(b, "caseId"), { decision: b.decision, reasonCode: b.reasonCode, registrationYear: b.registrationYear }); break;
      case "hospital.onboard": result = await ops.onboardHospital(actor, { organization: { name: s(b, "orgName"), slug: s(b, "orgSlug") }, facility: { name: s(b, "facilityName"), slug: s(b, "facilitySlug") }, adminEmail: s(b, "adminEmail") }); break;
      case "facility.ai": await ops.setFacilityAi(actor, s(b, "facilityId"), b.enabled, b.reason); break;
      // Console 2 (§13): the console's own tables.
      case "lead.create": result = await c2.createLead(actor, b); break;
      case "lead.update": result = await c2.updateLead(actor, s(b, "id"), b); break;
      case "hospital.note": await c2.addNote(actor, s(b, "organizationId"), b.text); break;
      case "launch.update": await c2.updateLaunchItem(actor, s(b, "id"), b); break;
      case "launch.sync": result = await c2.syncLaunchItems(actor, await launchItemsFromDocs()); break;
      case "ticket.create": result = await c2.createTicket(actor, b); break;
      // Clinic pilot (f): a fresh demo clinic; its login's password is in this answer only.
      case "demo.reset": result = await resetDemoClinic(actor); break;
      case "ticket.update": await c2.updateTicket(actor, s(b, "id"), b); break;
      case "announcement.draft": result = await c2.draftAnnouncement(actor, b); break;
      case "announcement.send": result = await c2.sendAnnouncement(actor, s(b, "id")); break;
      case "flag.define": await c2.defineFlag(actor, b); break;
      case "flag.set": await c2.setFlag(actor, s(b, "key"), s(b, "organizationId"), b.enabled === true); break;
      case "cost.enter": await c2.enterCost(actor, b); break;
      // Security wave 1: platform break-glass (one patient, a reason, time-boxed; a second person, or one owner's code and wait).
      case "breakglass.passkeyOptions": { const su = bg.breakGlassStepUp(b); result = await keys.stepUpOptions(actor, su.kind, su.params); break; }
      case "breakglass.request": result = await bg.requestBreakGlass(actor, b); break;
      case "breakglass.approve": result = await bg.approveBreakGlass(actor, s(b, "id")); break;
      case "breakglass.refuse": result = await bg.endBreakGlass(actor, s(b, "id"), "refuse"); break;
      case "breakglass.cancel": result = await bg.endBreakGlass(actor, s(b, "id"), "cancel"); break;
      case "view.save": await c2.saveView(actor, b.name, b.path); break;
      case "view.delete": await c2.deleteView(actor, s(b, "id")); break;
      case "incident.declare": result = await ops.declareIncident(actor, b.title, b.severity); break;
      case "incident.entry": await ops.addIncidentEntry(actor, s(b, "incidentId"), b.text, b.resolve === true); break;
      default: return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
    return NextResponse.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    if (err instanceof BadRequestError) return NextResponse.json({ error: err.message }, { status: 400 });
    if (err instanceof NotFoundError) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (err instanceof ConflictError) return NextResponse.json({ error: err.message }, { status: 409 });
    throw err;
  }
}
