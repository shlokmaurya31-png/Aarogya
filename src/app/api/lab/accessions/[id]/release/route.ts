import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabPathologist } from "@/lib/lab/context";
import { releaseAccession } from "@/lib/lab/results";

/** The pathologist verifies and releases the whole report. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => releaseAccession(await requireLabPathologist(), (await params).id));
}
