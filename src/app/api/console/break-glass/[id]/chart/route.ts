import { NextResponse } from "next/server";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { readBreakGlassChart } from "@/lib/platform/breakGlass";

/**
 * Security wave 1 — GET: one patient's chart, only for the team member whose break-glass is open now (approved by a
 * second person, or past a single owner's wait, and not expired). Every read is audited and in the record-access log.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireConsole("CHANGE");
    return NextResponse.json(await readBreakGlassChart(actor, (await params).id), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
