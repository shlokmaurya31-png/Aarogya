import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { labInbox } from "@/lib/lab/orders";

/** Requisitions and bookings waiting for the lab: demographics and tests only, never history. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => labInbox(await requireLabStaff("lab:run")));
}
