import { NextRequest } from "next/server";
import { accessionLabels, requireCentreStaff } from "@/lib/lab/centres";
import { pdfResponse } from "@/lib/lab/pdfResponse";

/** GET: barcode labels at the centre, for what was routed here (audited). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return pdfResponse("labels.pdf", async () => {
    const c = await requireCentreStaff();
    return accessionLabels({ labFacilityId: c.labFacilityId, centreFacilityId: c.centreFacilityId, userId: c.session.userId, auditFacilityId: c.centreFacilityId }, (await params).id);
  });
}
