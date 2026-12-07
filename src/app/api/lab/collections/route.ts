import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { myCollectionsToday } from "@/lib/lab/results";

/** The phlebotomist's home visits today (addresses opened only for them, audited). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => myCollectionsToday(await requireLabStaff("lab:run")));
}
