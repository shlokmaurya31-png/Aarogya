import { NextRequest, NextResponse } from "next/server";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import { NotFoundError, withApiErrors } from "@/lib/auth/rbac";
import { issueWardDeviceCredential, WARD_DEVICE_COOKIE } from "@/lib/auth/wardFactor";

/**
 * Security wave 2 — POST, on the tablet itself, by whoever manages ward devices: gives this registered tablet its own
 * credential (a long-lived httpOnly cookie; a new one replaces the old). With it, a nurse of the facility signs in on
 * this tablet with their password, the tablet being the second factor. Revoking the device ends it.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let cookie: string | null = null;
  const res = await withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const { session, facilityId } = await requireFacilityStaff("nursing:offline:manage", body?.facilityId);
    const issued = await issueWardDeviceCredential({ userId: session.userId, facilityId }, (await params).id);
    if (!issued) throw new NotFoundError("Device not found.");
    cookie = issued.cookie;
    return { issued: true };
  });
  if (cookie && res instanceof NextResponse) res.cookies.set(WARD_DEVICE_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 365 * 86_400 });
  return res;
}
