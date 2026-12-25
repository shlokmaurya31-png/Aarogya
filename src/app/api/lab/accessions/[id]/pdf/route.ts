import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { labReportPdf } from "@/lib/lab/results";

/** Reprint the signed report. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => labReportPdf(await requireLabStaff("lab:run"), (await params).id));
}
