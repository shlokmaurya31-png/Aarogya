import { NextRequest, NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/auth/rateLimit";
import { offlineVerifierValid } from "@/lib/hospital/offline/screenLock";

/**
 * Decision 3c — POST { deviceId, verifierId }: is this tablet's offline unlock still good? Asked at every sync, with no
 * session (a revoked one must still be told to forget it). Answers { valid } only.
 */
export async function POST(req: NextRequest) {
  const limit = await rateLimit(`ward-verifier-status:${clientIp(req.headers)}`, 120, 15 * 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  return NextResponse.json({ valid: await offlineVerifierValid(body?.deviceId, body?.verifierId) }, { headers: { "Cache-Control": "no-store" } });
}
