import { NextRequest } from "next/server";
import { requireLabStaff } from "@/lib/lab/context";
import { accessionLabels } from "@/lib/lab/centres";
import { pdfResponse } from "@/lib/lab/pdfResponse";

/** GET: the samples' barcode labels (50 × 25 mm), made on request (audited). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return pdfResponse("labels.pdf", async () => {
    const ctx = await requireLabStaff("lab:run");
    return accessionLabels({ labFacilityId: ctx.facilityId, userId: ctx.session.userId, auditFacilityId: ctx.facilityId }, (await params).id);
  });
}
