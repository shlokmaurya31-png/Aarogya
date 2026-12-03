import { NextResponse } from "next/server";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { getReport, recordDownload } from "@/lib/platform/reports/service";
import { reportPdf } from "@/lib/platform/reports/render";
import { rateLimit } from "@/lib/auth/rateLimit";

/** Command centre §19 — a stored report as PDF. Any console member; the download is audited (with its event) first. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireConsole("VIEW");
    if (!(await rateLimit(`console-report:${actor.userId}`, 60, 60 * 60_000)).allowed) return NextResponse.json({ error: "Too many downloads." }, { status: 429 });
    const { id } = await ctx.params;
    const r = await getReport(id);
    if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
    await recordDownload(actor, id, "pdf");
    const bytes = await reportPdf(r.data, { template: r.template, version: r.version, generatedAt: r.createdAt });
    return new NextResponse(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${r.template.toLowerCase()}-v${r.version}.pdf"`, "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
