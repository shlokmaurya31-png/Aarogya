import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConsoleError, requireConsole } from "@/lib/platform/access";
import { ConsoleEnrol } from "@/components/console/ConsoleEnrol";

export const metadata: Metadata = { title: "Aarogya console: authenticator", robots: { index: false, follow: false } };

/**
 * A console account without an authenticator app can only do this: turn one on. Sign-in gives such an account no session,
 * only the enrolment challenge (its cookie goes to the enrol API alone, which checks it), so signed out is allowed here.
 */
export default async function ConsoleEnrolPage() {
  let signedIn = true;
  try { await requireConsole("VIEW", { allowWithoutMfa: true }); }
  catch (err) {
    if (!(err instanceof ConsoleError)) throw err;
    if (err.status === 404) notFound();
    if (err.code !== "SIGN_IN") throw err;
    signedIn = false;
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-cc-surface-2 p-4">
      <div className="w-full max-w-md rounded-lg border border-cc-line bg-cc-surface p-6">
        <h1 className="text-xl font-semibold text-cc-ink">Turn on your authenticator app</h1>
        <p className="mt-1 text-sm text-cc-ink-2">The console needs a second factor for every account. Add Aarogya to an authenticator app, then enter the code it shows.</p>
        <ConsoleEnrol signedIn={signedIn} />
      </div>
    </main>
  );
}
