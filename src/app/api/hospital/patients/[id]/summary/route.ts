import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import { withApiErrors, NotFoundError } from "@/lib/auth/rbac";
import { buildPatientSummary } from "@/lib/patient/summary";
import { recordAuditEvent } from "@/lib/auth/audit";
import { noteStaffChartRead } from "@/lib/doctors/self";
import { recordStaffAccess } from "@/lib/audit/recordAccess";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const { session, facilityId } = await requireFacilityStaff("patient:read", searchParams.get("facilityId") ?? undefined);

    const patient = await prisma.patient.findUnique({ where: { id } });
    if (!patient || patient.facilityId !== facilityId) throw new NotFoundError("Patient not found.");
    // 5b follow-up: reading one's own chart as staff is allowed, recorded as SELF_ACCESS (src/lib/doctors/self.ts).
    // Security wave 1: every staff read is in the record-access log (and the person's own access log), in this request.
    const selfRead = await noteStaffChartRead({ userId: session.userId, facilityId }, patient.id, "SUMMARY");
    await recordStaffAccess({ actorUserId: session.userId, actorRole: session.role, facilityId, patientId: patient.id, surface: "SUMMARY", purpose: selfRead ? "SELF_ACCESS" : "CARE" });

    const summary = await buildPatientSummary(id, { kind: "STAFF", facilityId });
    await recordAuditEvent(
      "hospital.patient.viewed",
      session.userId,
      { patientId: id, view: "summary" },
      { facilityId, patientId: id }
    );
    return summary;
  });
}
