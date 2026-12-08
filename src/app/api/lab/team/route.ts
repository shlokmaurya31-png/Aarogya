import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { addLabStaff, labTeam } from "@/lib/lab/setup";

/** GET: the lab's team. POST: the admin adds a technician, desk or pathologist login by email (LabStaffChanged). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => labTeam((await requireLabStaff("lab:run")).facilityId));
}
export async function POST(req: NextRequest) {
  return withApiErrors(async () => addLabStaff(await requireLabStaff("lab:manage"), await req.json().catch(() => null)));
}
