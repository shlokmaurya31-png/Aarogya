"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

/**
 * Command centre §17.4: near-live data by polling (no new service). Every `seconds` the server components re-render
 * (router.refresh). The bar shows when the data was last updated and has a pause; it pauses itself while the tab is
 * hidden. `renderedAt` is the server's render time, so "updated" is the data's time, not the browser's.
 */
export function LiveRefresh({ renderedAt, seconds = 30 }: { renderedAt: string; seconds?: number }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    const v = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", v);
    return () => document.removeEventListener("visibilitychange", v);
  }, []);
  useEffect(() => {
    if (paused || hidden) return;
    const t = setInterval(() => start(() => router.refresh()), seconds * 1000);
    return () => clearInterval(t);
  }, [paused, hidden, seconds, router]);
  const time = new Date(renderedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return (
    <div className="cc-noprint flex items-center gap-2 text-xs text-cc-ink-3" data-testid="live-refresh">
      <span aria-hidden className={`inline-block h-2 w-2 rounded-full ${paused ? "bg-cc-line-strong" : "bg-cc-good"}`} />
      <span role="status" aria-live="polite">{pending ? "Updating…" : `Updated ${time}`}{paused ? " · paused" : ` · every ${seconds} s`}</span>
      <button type="button" onClick={() => setPaused(!paused)} aria-pressed={paused} data-testid="live-pause" className="rounded-md border border-cc-line px-2 py-0.5 text-cc-ink-2 hover:bg-cc-surface-2">{paused ? "Resume" : "Pause"}</button>
    </div>
  );
}
