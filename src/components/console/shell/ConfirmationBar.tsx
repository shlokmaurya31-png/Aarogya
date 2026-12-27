"use client";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { clearConfirmation, currentConfirmation, subscribeConfirmation } from "./confirmation";

/** The answer of an action whose form has left the screen (./confirmation), under the header until dismissed. */
export function ConfirmationBar() {
  const pathname = usePathname();
  const c = useSyncExternalStore(subscribeConfirmation, currentConfirmation, () => null);
  // It belongs to the screen the action was taken on: leaving that screen drops it.
  useEffect(() => { if (c && c.path !== pathname) clearConfirmation(); }, [c, pathname]);
  if (!c || c.path !== pathname) return null;
  return (
    <div data-testid="console-confirmation" className="cc-noprint sticky top-16 z-20 mb-3 flex items-center justify-between gap-3 rounded-md border border-cc-good bg-cc-surface px-3 py-2 text-sm shadow">
      <p role="status" className="min-w-0 text-cc-good">{c.text}</p>
      <button type="button" onClick={clearConfirmation} className="shrink-0 rounded-md border border-cc-line px-2 py-0.5 text-xs text-cc-ink-2 hover:bg-cc-surface-2">Dismiss</button>
    </div>
  );
}
