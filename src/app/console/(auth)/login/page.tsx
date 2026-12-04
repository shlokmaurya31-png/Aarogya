import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isConsoleHost } from "@/lib/platform/host";
import { ConsoleSignIn } from "@/components/console/ConsoleSignIn";

export const metadata: Metadata = { title: "Aarogya console: sign in", robots: { index: false, follow: false } };

/** Platform console sign-in: only on the console host. Password, then the authenticator code. */
export default async function ConsoleLoginPage() {
  if (!isConsoleHost((await headers()).get("host"))) notFound();
  return (
    <main className="flex min-h-screen items-center justify-center bg-cc-surface-2 p-4">
      <div className="w-full max-w-sm rounded-lg border border-cc-line bg-cc-surface p-6">
        <h1 className="text-xl font-semibold text-cc-ink">Aarogya console</h1>
        <p className="mt-1 text-sm text-cc-ink-2">For the Aarogya platform team only. Every action is recorded.</p>
        <ConsoleSignIn />
      </div>
    </main>
  );
}
