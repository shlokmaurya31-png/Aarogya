import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import { breakdown, parseRange } from "./metrics/query";
import { jobHistory } from "./jobRuns";

/**
 * Command centre §18.9: compliance in one place: every launch tracker's progress (checklist, clinical sign-off,
 * native-speaker review, legal, external applications), data-subject requests by age against the 30-day deadline,
 * the retention jobs' work over 30 days (from the tick history), and the last restore drill.
 */
export const TRACKER_LABEL: Record<string, string> = { CHECKLIST: "Pre-launch checklist", ASVS: "ASVS fails", CLINICAL_SIGNOFF: "Clinical sign-off", NATIVE_REVIEW: "Native-speaker review", LEGAL: "Legal review", EXTERNAL: "External applications", REAL_PROVIDER: "Real-provider plan", RESTORE_DRILL: "Restore drills" };

export async function complianceCc(now = new Date()) {
  const [items, dsr, jobs] = await Promise.all([
    prisma.launchItem.findMany({ select: { tracker: true, status: true, blocking: true, progress: true, dueAt: true, title: true, updatedAt: true, evidenceUrl: true } }),
    breakdown("dsr.requests", "ageBand", parseRange({ range: "today" }, now)),
    jobHistory(new Date(now.getTime() - 30 * 86_400_000), now, 2000),
  ]);
  const trackers = [...new Set(items.map((i) => i.tracker))].map((t) => {
    const xs = items.filter((i) => i.tracker === t);
    const done = xs.filter((i) => i.status === "DONE" || i.status === "WAIVED").length;
    return { tracker: t, label: TRACKER_LABEL[t] ?? t, items: xs.length, done, blockingOpen: xs.filter((i) => i.blocking && i.status !== "DONE" && i.status !== "WAIVED").length, overdue: xs.filter((i) => i.dueAt && i.dueAt < now && i.status !== "DONE" && i.status !== "WAIVED").length, pct: xs.length ? Math.round((done / xs.length) * 100) : 0 };
  }).sort((a, b) => a.label.localeCompare(b.label));
  // The last restore drill: a RESTORE_DRILL item marked done in the console (production), else the newest local drill report.
  const drill = items.filter((i) => i.tracker === "RESTORE_DRILL" && i.status === "DONE").sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  const dir = path.join(process.cwd(), ".verify-report", "dr");
  const local = existsSync(dir) ? readdirSync(dir).filter((f) => /^drill-.*\.md$/.test(f) && !/-\w+\.md$/.test(f.replace(/^drill-[\dT:-]+Z?/, ""))).sort().pop() : undefined;
  return {
    trackers, dsr,
    retention: { ticks: jobs.runs.length, ...jobs.retention } as Record<string, number>,
    restoreDrill: drill ? { at: drill.updatedAt, source: "console", evidence: drill.evidenceUrl } : local ? { at: null as Date | null, source: `local report ${local}`, evidence: null } : null,
  };
}
