import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { accessionView } from "@/lib/lab/results";

/** One accession on the bench (a logged clinical read). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => accessionView(await requireLabStaff("lab:run"), (await params).id));
}
