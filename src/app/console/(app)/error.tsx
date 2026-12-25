"use client";
import { ErrorState, btn } from "@/components/console/ds";

/** Command centre §17.3: a console screen that failed: what happened, a retry, and the error id (never the message). */
export default function ConsoleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="space-y-3">
      <ErrorState title="This screen couldn't load" errorId={error.digest}>The rest of the console still works. Try again; if it keeps failing, check System internals → Errors for this id.</ErrorState>
      <button type="button" onClick={reset} className={btn.secondary}>Try again</button>
    </div>
  );
}
