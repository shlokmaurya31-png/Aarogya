import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { receiveSamples } from "@/lib/lab/results";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => receiveSamples(await requireLabStaff("lab:run"), (await params).id));
}
