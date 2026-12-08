import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { issueReceipt, receiptDefaults } from "@/lib/clinic/billing";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => receiptDefaults(await requireClinicStaff("clinic:closing"), (await params).id));
}

/** Cash or UPI, marked by the clinic: no money moves through Aarogya. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => issueReceipt(await requireClinicStaff("clinic:closing"), (await params).id, await req.json().catch(() => null)));
}
