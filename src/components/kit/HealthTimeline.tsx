"use client";
import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface TimelineEntryView { id: string; icon: LucideIcon; title: string; date: string; place: string; detail: string | null }

/** The original horizontal timeline: round icons on a line, newest first; the chosen one's detail below. */
export function HealthTimeline({ items, label }: { items: TimelineEntryView[]; label: string }) {
  const [open, setOpen] = useState(items[0]?.id);
  const current = items.find((i) => i.id === open) ?? items[0];
  if (!current) return null;
  return (
    <div data-testid="health-timeline">
      <div className="relative -mx-4 overflow-x-auto px-4 pb-2 pt-1 sm:-mx-5 sm:px-5" role="group" aria-label={label}>
        <ul className="relative flex w-max gap-2">
          <li aria-hidden className="absolute inset-x-0 top-5 h-px bg-hairline-strong" />
          {items.map((i) => {
            const on = i.id === current.id;
            return (
              <li key={i.id} className="relative w-40 shrink-0">
                <button type="button" onClick={() => setOpen(i.id)} aria-pressed={on} className="block w-full rounded-2xl pe-2 text-start">
                  <span aria-hidden className={cn("flex size-10 items-center justify-center rounded-full border bg-card transition-colors", on ? "border-cyan text-cyan ring-4 ring-cyan/10" : "border-hairline-strong text-text-secondary")}><i.icon size={16} /></span>
                  <span className="mt-2.5 block text-[12px] tabular-nums text-text-tertiary">{i.date}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[13px] font-medium text-text-primary">{i.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="mt-2 rounded-2xl border border-hairline bg-fill-subtle px-4 py-3" aria-live="polite">
        <p className="text-[12px] text-text-tertiary">{current.place} · {current.date}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-text-secondary">{current.detail ?? current.title}</p>
      </div>
    </div>
  );
}
