import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { prescriptionPdf } from "@/lib/patient/personHome";

/** A prescription's PDF: a short-lived link. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ documentId: string }> }) {
  return withApiErrors(async () => prescriptionPdf((await patientSession()).userId, (await params).documentId, new URL(req.url).searchParams.get("memberPersonId")));
}
