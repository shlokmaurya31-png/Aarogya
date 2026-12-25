import { NextRequest, NextResponse } from "next/server";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { rateLimit } from "@/lib/auth/rateLimit";
import { recordExport } from "@/lib/platform/console2";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { EXPORT_CAPABILITY, EXPORTABLE, exportRows, toCsv, type ExportView } from "@/lib/platform/metrics/screens";
import { may } from "@/lib/platform/capabilities";

/**
 * Console 2 (§12) — POST { view, query, reason }: the view's data as CSV: aggregates only, suppressed (the same
 * builders as the page), recorded in the console's audit log with the reason, before anything is sent.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireConsole("VIEW");
    const limit = await rateLimit(`console-export:${actor.userId}`, 20, 60 * 60_000);
    if (!limit.allowed) return NextResponse.json({ error: "Too many exports." }, { status: 429 });
    const b = ((await req.json().catch(() => null)) ?? {}) as { view?: string; query?: string; reason?: unknown };
    if (!b.view || !(EXPORTABLE as readonly string[]).includes(b.view)) return NextResponse.json({ error: "Unknown view." }, { status: 400 });
    const needs = EXPORT_CAPABILITY[b.view as ExportView];
    if (needs && !may(actor.role, needs)) return NextResponse.json({ error: "Your console role can't export this.", code: "ROLE" }, { status: 403 });
    const q = Object.fromEntries(new URLSearchParams(typeof b.query === "string" ? b.query.slice(0, 500) : ""));
    const rows = await exportRows(b.view as ExportView, parseRange(q), parseFilters(q));
    await recordExport(actor, b.view, b.reason, rows.length - 1);
    return new NextResponse(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${b.view}.csv"`, "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
