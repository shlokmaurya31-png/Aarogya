"use client";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * Command centre §17.3: the drawer and the modal. Both trap focus, close on Escape, return focus to what opened them,
 * and are labelled dialogs. No motion under prefers-reduced-motion (globals.css).
 */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => [...(el?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])') ?? [])];
    (focusables()[0] ?? el)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab") return;
      const f = focusables(); if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, [open, onClose]);
  return ref;
}

export function Drawer({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title: string; children: ReactNode; testId?: string }) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} data-testid={testId} tabIndex={-1}
        className="relative flex h-full w-full max-w-md flex-col border-l border-cc-line bg-cc-surface shadow-xl transition-transform duration-200">
        <div className="flex items-center justify-between border-b border-cc-line px-4 py-3">
          <h2 className="text-base font-semibold text-cc-ink">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-sm text-cc-ink-2 hover:bg-cc-surface-2">Close</button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title: string; children: ReactNode; testId?: string }) {
  const ref = useDialog(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 pt-[10vh]">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="fixed inset-0 bg-black/40" />
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} data-testid={testId} tabIndex={-1}
        className="relative w-full max-w-lg rounded-lg border border-cc-line bg-cc-surface p-4 shadow-xl">
        <h2 className="mb-3 text-base font-semibold text-cc-ink">{title}</h2>
        {children}
      </div>
    </div>
  );
}
