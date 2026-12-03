import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { parseSearch, searchDirectory } from "@/lib/doctors/directory";
import { recordDirectoryMiss } from "@/lib/doctors/directoryMisses";

/**
 * GET — the public doctor directory (Week 5a): verified, listed doctors only,
 * public fields only. ?specialty= &symptom= &language= &mode= &maxFee=(₹)
 * &lat= &lng= &km= &slotWithinDays=. The point is used for this query only
 * and never stored; no login is needed and none is read.
 */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => {
    const q = parseSearch(req.nextUrl.searchParams);
    const r = await searchDirectory(q);
    // Console 3: a filtered search that found nobody is a gap (specialty and language only; see directoryMisses.ts).
    await recordDirectoryMiss(q, r);
    return r;
  });
}
