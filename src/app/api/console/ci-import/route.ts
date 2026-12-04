import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { isConsoleHost } from "@/lib/platform/host";
import { ciTokenOk, importVerifyRun, type VerifyRun } from "@/lib/platform/engineering";
import { recordConsoleAction } from "@/lib/platform/audit";
import { rateLimit } from "@/lib/auth/rateLimit";

/**
 * Command centre §18.7 — POST (Bearer CI_IMPORT_TOKEN) { runId, at, commitSha?, branch?, tests?, gates: [{ gate, status,
 * durationMs? }] }: one verify:all run's gate results, from CI. Console host only; off unless CI_IMPORT_TOKEN is set
 * (24+ characters); the token is compared in constant time and never echoed. Recorded in the console audit (no actor).
 */
export async function POST(req: NextRequest) {
  if (!isConsoleHost((await headers()).get("host"))) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!(await rateLimit("ci-import", 30, 60 * 60_000)).allowed) return NextResponse.json({ error: "Too many imports." }, { status: 429 });
  if (!ciTokenOk(req.headers.get("authorization"))) return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  const b = (await req.json().catch(() => null)) as VerifyRun | null;
  if (!b || typeof b.runId !== "string" || !/^[\w.:-]{1,80}$/.test(b.runId) || typeof b.at !== "string" || !Array.isArray(b.gates)) return NextResponse.json({ error: "Bad run." }, { status: 400 });
  try {
    const r = await importVerifyRun(b);
    await prisma.$transaction((tx) => recordConsoleAction(tx, { actor: null, action: "ci.import", targetType: "EngineeringRun", targetId: r.id, outcome: "DONE" }));
    return NextResponse.json({ ok: true, gates: r.gates }, { headers: { "cache-control": "no-store" } });
  } catch { return NextResponse.json({ error: "Bad run." }, { status: 400 }); }
}
