import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";

/** A PDF made on request (never stored, never cached), or the API's usual error response. */
export async function pdfResponse(filename: string, make: () => Promise<Uint8Array>): Promise<NextResponse> {
  let bytes: Uint8Array;
  try {
    bytes = await make();
  } catch (err) {
    return withApiErrors(async () => { throw err; });
  }
  return new NextResponse(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${filename}"`, "cache-control": "no-store" } });
}
