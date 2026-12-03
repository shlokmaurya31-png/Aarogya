import { NextResponse } from "next/server";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import * as views from "@/lib/platform/views";
import { parseRange } from "@/lib/platform/metrics/query";
import { doctorsData, growthData, overviewData, recordsData } from "@/lib/platform/metrics/screens";

/** Platform console: a screen's data (docs/PLATFORM_CONSOLE_DESIGN.md §5). Any console member; no clinical content. */
const SCREENS = {
  // Console 2: the overview and the metrics screens come from the rollups (suppressed); no person table is read.
  overview: () => overviewData(parseRange({}), {}), growth: () => growthData(parseRange({}), {}), records: () => recordsData(parseRange({}), {}), network: () => doctorsData(parseRange({}), {}),
  hospitals: () => views.hospitals(), doctors: () => views.doctorQueue(), people: () => views.people(),
  switches: () => views.switchesAndSettings(), ai: () => views.aiView(), health: () => views.health(), security: () => views.security(),
  compliance: () => views.compliance(), integrations: () => views.integrations(), incidents: () => views.incidents(), pending: () => views.pendingActions(),
} as const;

export async function GET(_req: Request, ctx: { params: Promise<{ screen: string }> }) {
  try {
    await requireConsole("VIEW");
    const { screen } = await ctx.params;
    const f = SCREENS[screen as keyof typeof SCREENS];
    if (!f) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json(await f(), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
