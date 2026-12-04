import { NextResponse } from "next/server";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { listBreakGlass } from "@/lib/platform/breakGlass";

/** Security wave 1 — GET: the platform break-glass requests (newest first): reasons, status and times, never record content. */
export async function GET() {
  try {
    const actor = await requireConsole("VIEW");
    return NextResponse.json({ breakGlass: await listBreakGlass(actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
