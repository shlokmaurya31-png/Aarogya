"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** Command centre §17.4: the notifications bell: unread count, the latest notices, "mark all read" (kept per member). */
export interface Notice { id: string; kind: string; tone: "bad" | "warn" | "info"; title: string; detail?: string; href: string; at: string }

export function NotificationBell({ notices, read }: { notices: Notice[]; read: string[] }) {
  const [open, setOpen] = useState(false);
  const [readIds, setRead] = useState(() => new Set(read));
  const ref = useRef<HTMLDivElement>(null);
  const unread = notices.filter((n) => !readIds.has(n.id));
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const markAll = () => {
    const ids = notices.map((n) => n.id);
    setRead(new Set([...readIds, ...ids]));
    void fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "prefs.bookkeeping", read: ids }) });
  };
  const dot = (t: Notice["tone"]) => (t === "bad" ? "bg-cc-bad" : t === "warn" ? "bg-cc-warn" : "bg-cc-info");
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="true" data-testid="notifications-bell"
        aria-label={`Notifications: ${unread.length} unread`} className="relative rounded-md px-2 py-1 text-cc-ink-2 hover:bg-cc-surface-2">
        <span aria-hidden>🔔</span>
        {unread.length ? <span aria-hidden className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-cc-bad px-1 text-center text-[10px] font-semibold leading-4 text-cc-surface">{unread.length > 99 ? "99+" : unread.length}</span> : null}
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-1 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-cc-line bg-cc-surface shadow-xl" role="region" aria-label="Notifications">
          <div className="flex items-center justify-between border-b border-cc-line px-3 py-2">
            <p className="text-sm font-semibold text-cc-ink">Notifications</p>
            {unread.length ? <button type="button" onClick={markAll} className="text-xs text-cc-accent hover:underline">Mark all read</button> : null}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {notices.length ? notices.slice(0, 12).map((n) => (
              <li key={n.id} className="border-b border-cc-line last:border-0">
                <Link href={n.href} onClick={() => setOpen(false)} className={`flex gap-2 px-3 py-2 text-sm hover:bg-cc-surface-2 ${readIds.has(n.id) ? "text-cc-ink-2" : "text-cc-ink"}`}>
                  <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot(n.tone)}`} />
                  <span><span className={readIds.has(n.id) ? "" : "font-medium"}>{n.title}</span>{n.detail ? <span className="block text-xs text-cc-ink-3">{n.detail}</span> : null}<span className="sr-only">{readIds.has(n.id) ? " (read)" : " (unread)"}</span></span>
                </Link>
              </li>
            )) : <li className="px-3 py-6 text-center text-sm text-cc-ink-2">Nothing needs you.</li>}
          </ul>
          <Link href="/console/notifications" onClick={() => setOpen(false)} className="block border-t border-cc-line px-3 py-2 text-center text-xs text-cc-accent hover:underline">All notifications</Link>
        </div>
      ) : null}
    </div>
  );
}
