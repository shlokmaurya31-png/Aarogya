import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { bookLabTest, myLabBookings } from "@/lib/lab/orders";

/** GET: bookings (own, or a member's with VIEW + LABS). POST: book (own, or a member's with BOOK). */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => myLabBookings((await patientSession()).userId, req.nextUrl.searchParams.get("memberPersonId")));
}
export async function POST(req: NextRequest) {
  return withApiErrors(async () => bookLabTest((await patientSession()).userId, await req.json().catch(() => null)));
}
