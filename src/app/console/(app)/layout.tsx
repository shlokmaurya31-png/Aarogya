import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { ConsoleChrome } from "@/components/console/ConsoleChrome";
import { consoleOrRedirect } from "@/lib/platform/page";
import { prisma } from "@/lib/db";
import { demoAccounts } from "@/lib/platform/demoGuard";

export const metadata: Metadata = { title: "Aarogya console", robots: { index: false, follow: false } };

const NAV = [
  ["/console", "Overview"], ["/console/pipeline", "Pipeline"], ["/console/hospitals", "Hospitals"], ["/console/growth", "Growth and patients"],
  ["/console/network", "Doctors and network"], ["/console/doctors", "Doctor verification"], ["/console/records", "Records pipeline"], ["/console/ai", "AI and quality"],
  ["/console/launch", "Launch readiness"], ["/console/infra", "Infrastructure and cost"], ["/console/support", "Support"], ["/console/comms", "Communications"],
  ["/console/team", "Team"], ["/console/flags", "Releases and flags"], ["/console/approvals", "Approvals"], ["/console/people", "Staff and platform users"],
  ["/console/patients", "Patient accounts"], ["/console/switches", "Switches and settings"], ["/console/health", "System health"], ["/console/security", "Security"],
  ["/console/compliance", "Compliance"], ["/console/integrations", "Integrations"], ["/console/incidents", "Incidents"],
] as const;

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const me = await consoleOrRedirect();
  // Decision 3a: a red alert on every console screen while demo accounts (well-known passwords) exist. The count only:
  // demo addresses can belong to patients, and the console shows no patient detail.
  const demo = await demoAccounts(prisma);
  const views = await prisma.consoleSavedView.findMany({ where: { userId: me.userId }, orderBy: { name: "asc" }, select: { id: true, name: true, path: true } });
  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <p className="font-semibold">Aarogya console <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Internal</span></p>
        <Suspense><ConsoleChrome views={views} /></Suspense>
        <p className="text-sm text-slate-700 dark:text-slate-300">{me.displayName} · {me.role.replace("PLATFORM_", "").toLowerCase()}</p>
      </header>
      {demo.count > 0 ? (
        <p role="alert" data-testid="demo-account-alert" className="border-b border-red-300 bg-red-700 px-4 py-2 text-sm font-semibold text-white">
          Demo account present: {demo.count} account{demo.count === 1 ? "" : "s"} with well-known passwords (demo.aarogya). Never on staging or production; remove them before real use.
        </p>
      ) : null}
      <div className="flex flex-col md:flex-row">
        <nav aria-label="Console" className="border-b border-slate-200 bg-white md:min-h-screen md:w-60 md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-900">
          <ul className="flex gap-1 overflow-x-auto p-2 md:flex-col">
            {NAV.map(([href, label]) => <li key={href}><Link href={href} className="block whitespace-nowrap rounded px-3 py-2 text-sm text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800">{label}</Link></li>)}
          </ul>
        </nav>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
