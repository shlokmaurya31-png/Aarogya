import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { arriveAppointment } from "@/lib/clinic/queue";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => arriveAppointment(await requireClinicStaff("clinic:run"), (await params).id));
}
