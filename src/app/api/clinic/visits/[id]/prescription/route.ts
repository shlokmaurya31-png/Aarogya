import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { lastPrescription, signPrescription } from "@/lib/clinic/prescriptions";

/** "Repeat last": this patient's last prescription at this clinic. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => lastPrescription(await requireClinicDoctor(), (await params).id));
}

/** Sign (all lines in one transaction), then the printable PDF. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => signPrescription(await requireClinicDoctor(), (await params).id, await req.json().catch(() => null)));
}
