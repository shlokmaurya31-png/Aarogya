import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { listFavourites, saveFavourite } from "@/lib/clinic/prescriptions";

export async function GET() {
  return withApiErrors(async () => ({ favourites: await listFavourites(await requireClinicDoctor()) }));
}

export async function POST(req: NextRequest) {
  return withApiErrors(async () => saveFavourite(await requireClinicDoctor(), await req.json().catch(() => null)));
}
