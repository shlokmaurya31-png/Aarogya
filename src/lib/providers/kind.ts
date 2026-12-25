import type { FacilityKind, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { NotFoundError } from "@/lib/auth/rbac";

/**
 * Clinic first — the kind of provider a facility is (docs/PROVIDER_MODEL_DESIGN.md §2). A facility made before kinds
 * existed has none and is a Hospital OS facility: null reads as HOSPITAL. The kind chooses the surface (/clinic,
 * /lab, the Hospital OS); permissions still decide everything.
 */
type Db = Prisma.TransactionClient | typeof prisma;

export function kindOf(stored: FacilityKind | null | undefined): FacilityKind {
  return stored ?? "HOSPITAL";
}

export async function facilityKindOf(facilityId: string, db: Db = prisma): Promise<FacilityKind | null> {
  const f = await db.facility.findUnique({ where: { id: facilityId }, select: { kind: true } });
  return f ? kindOf(f.kind) : null;
}

/** A 404 unless the facility exists and is of this kind (a clinic route on a hospital is "not found", never "forbidden"). */
export async function requireFacilityKind(facilityId: string, kind: FacilityKind, db: Db = prisma): Promise<void> {
  if ((await facilityKindOf(facilityId, db)) !== kind) throw new NotFoundError();
}

/** Where a staff member of this kind of facility lands. */
export function surfaceFor(kind: FacilityKind): "/clinic" | "/lab" | "/hospital-os" {
  if (kind === "CLINIC") return "/clinic";
  if (kind === "LAB" || kind === "COLLECTION_CENTRE") return "/lab";
  return "/hospital-os";
}
