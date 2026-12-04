import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/components/console/shell/Shell";
import { consoleOrRedirect } from "@/lib/platform/page";
import { prisma } from "@/lib/db";
import { demoAccounts } from "@/lib/platform/demoGuard";
import { getPrefs } from "@/lib/platform/prefs";
import { notices } from "@/lib/platform/notifications";

export const metadata: Metadata = { title: "Aarogya command centre", robots: { index: false, follow: false } };

/** Command centre §17.4: every console screen inside the shell (sidebar by area, breadcrumbs, palette, notifications). */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const me = await consoleOrRedirect();
  // Decision 3a: a red alert on every console screen while demo accounts (well-known passwords) exist. The count only:
  // demo addresses can belong to patients, and the console shows no patient detail.
  const [demo, prefs, list, views] = await Promise.all([
    demoAccounts(prisma), getPrefs(me.userId), notices(),
    prisma.consoleSavedView.findMany({ where: { userId: me.userId }, orderBy: { name: "asc" }, select: { id: true, name: true, path: true } }),
  ]);
  const demoAlert = demo.count > 0 ? (
    <p role="alert" data-testid="demo-account-alert" className="border-b border-cc-bad bg-cc-bad px-4 py-2 text-sm font-semibold text-cc-surface">
      Demo account present: {demo.count} account{demo.count === 1 ? "" : "s"} with well-known passwords (demo.aarogya). Never on staging or production; remove them before real use.
    </p>
  ) : null;
  return (
    <Shell me={{ displayName: me.displayName, role: me.role }} prefs={{ sidebarCollapsed: prefs.sidebarCollapsed, favourites: prefs.favourites, recent: prefs.recent, read: prefs.read }} notices={list} views={views} demoAlert={demoAlert}>
      {children}
    </Shell>
  );
}
