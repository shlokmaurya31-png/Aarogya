import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { rateLimit } from "@/lib/auth/rateLimit";
import { ALL_SCREENS } from "@/lib/platform/nav";
import { TEMPLATES } from "@/lib/platform/reports/templates";

/**
 * Console 2 (§12) — GET ?q=: global search across hospitals, facilities, doctors (professional details), platform
 * staff, settings and screens. NEVER patients: the patient support lookup stays separate (exact id or full phone).
 */
// Command centre §17.4: every screen from the one navigation list (with its keywords).
const SCREENS = ALL_SCREENS;

export async function GET(req: NextRequest) {
  try {
    const actor = await requireConsole("VIEW");
    const limit = await rateLimit(`console-search:${actor.userId}`, 120, 60_000);
    if (!limit.allowed) return NextResponse.json({ error: "Too many searches." }, { status: 429 });
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
    if (q.length < 2) return NextResponse.json({ results: [] });
    const like = { contains: q, mode: "insensitive" as const };
    const [orgs, facilities, doctors, staff, leads] = await Promise.all([
      prisma.organization.findMany({ where: { OR: [{ name: like }, { slug: like }] }, take: 8, select: { id: true, name: true } }),
      prisma.facility.findMany({ where: { OR: [{ name: like }, { city: like }] }, take: 8, select: { id: true, name: true, organizationId: true } }),
      prisma.doctorProfile.findMany({ where: { OR: [{ displayName: like }, { registrationNumber: like }] }, take: 8, select: { id: true, displayName: true, verificationStatus: true } }),
      prisma.platformMember.findMany({ where: { removedAt: null, user: { OR: [{ email: like }, { displayName: like }] } }, take: 8, select: { id: true, role: true, user: { select: { displayName: true, email: true } } } }),
      prisma.platformLead.findMany({ where: { name: like }, take: 8, select: { id: true, name: true, stage: true } }),
    ]);
    const results = [
      ...SCREENS.filter((s) => `${s.label} ${s.area} ${s.keywords ?? ""}`.toLowerCase().includes(q.toLowerCase())).map((s) => ({ kind: "screen", title: s.label, href: s.href })),
      ...orgs.map((o) => ({ kind: "hospital", title: o.name, href: `/console/hospitals/${o.id}` })),
      ...orgs.map((o) => ({ kind: "operations", title: `${o.name}: operations`, href: `/console/operations/${o.id}` })),
      // Command centre §17.4: report templates (generate) and the archive's reports.
      ...Object.entries(TEMPLATES).filter(([, t]) => t.title.toLowerCase().includes(q.toLowerCase())).map(([id, t]) => ({ kind: "report", title: `${t.title} (generate)`, href: `/console/reports?generate=${id}` })),
      ...facilities.map((f) => ({ kind: "facility", title: f.name, href: `/console/hospitals/${f.organizationId}` })),
      ...leads.map((l) => ({ kind: "pipeline", title: `${l.name} (${l.stage.toLowerCase()})`, href: `/console/pipeline#${l.id}` })),
      ...doctors.map((d) => ({ kind: "doctor", title: `${d.displayName} (${d.verificationStatus.toLowerCase()})`, href: `/console/doctors?doctor=${d.id}` })),
      ...staff.map((m) => ({ kind: "staff", title: `${m.user.displayName ?? m.user.email} (${m.role.replace("PLATFORM_", "").toLowerCase()})`, href: "/console/team" })),
    ].slice(0, 30);
    return NextResponse.json({ results }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof ConsoleError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
