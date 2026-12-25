import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { printPrescription } from "@/lib/clinic/prescriptions";

/** A reprint: a fresh PDF of the signed lines (no new message to the patient). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => {
    const d = await printPrescription(await requireClinicDoctor(), (await params).id);
    return { documentId: d.clinicalDocumentId, downloadUrl: d.downloadUrl };
  });
}
