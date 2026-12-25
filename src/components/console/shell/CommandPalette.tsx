"use client";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PlatformRole } from "@prisma/client";
import { ALL_SCREENS } from "@/lib/platform/nav";
import { may } from "@/lib/platform/capabilities";

/**
 * Command centre §17.4: the command palette (Ctrl/Cmd-K, or /). Jump to any screen, hospital, facility, doctor,
 * report or setting (the console's search API, which never returns patients), favourites and recent items; run safe
 * actions: generate a report, toggle the theme, favourite this screen, pause the live refresh. Dangerous actions are
 * never run from here: their entry opens their screen.
 */
type Item = { id: string; kind: string; title: string; hint?: string; run: () => void };

export function CommandPalette({ role, open, onClose, favourites, recent, views = [], onFavourite }: { role?: PlatformRole; open: boolean; onClose: () => void; favourites: { href: string; label: string }[]; recent: { href: string; label: string }[]; views?: { id: string; name: string; path: string }[]; onFavourite: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [remote, setRemote] = useState<{ kind: string; title: string; href: string }[]>([]);
  const [sel, setSel] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const before = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) { before.current = document.activeElement as HTMLElement; setTimeout(() => box.current?.focus(), 0); }
    else before.current?.focus?.();
  }, [open]);
  useEffect(() => {
    if (!open || q.trim().length < 2) return;
    const c = new AbortController();
    const t = setTimeout(() => { fetch(`/api/console/search?q=${encodeURIComponent(q.trim())}`, { signal: c.signal }).then((r) => r.json()).then((d) => setRemote((d.results ?? []).filter((r: { kind: string }) => r.kind !== "screen"))).catch(() => undefined); }, 150);
    return () => { clearTimeout(t); c.abort(); };
  }, [q, open]);

  const close = () => { setQ(""); setSel(0); setRemote([]); onClose(); };
  const go = (href: string) => () => { close(); router.push(href); };
  const items = useMemo<Item[]>(() => {
    const needle = q.trim().toLowerCase();
    const match = (s: string) => !needle || s.toLowerCase().includes(needle);
    const actions: Item[] = [
      { id: "a:weekly", kind: "action", title: "Generate the weekly business report", hint: "Reports", run: go("/console/reports?generate=WEEKLY_BUSINESS") },
      { id: "a:board", kind: "action", title: "Generate the monthly board report", hint: "Reports", run: go("/console/reports?generate=MONTHLY_BOARD") },
      { id: "a:theme", kind: "action", title: "Toggle light or dark mode", run: () => { close(); document.querySelector<HTMLButtonElement>("[data-testid=theme-toggle]")?.click(); } },
      { id: "a:fav", kind: "action", title: "Add or remove this screen from favourites", run: () => { close(); onFavourite(); } },
      { id: "a:pause", kind: "action", title: "Pause or resume the live refresh", run: () => { close(); document.querySelector<HTMLButtonElement>("[data-testid=live-pause]")?.click(); } },
      { id: "a:saveview", kind: "action", title: "Save this view (range and filters) under a name", run: async () => {
        close(); const name = window.prompt("Name this view:"); if (!name) return;
        const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "view.save", name, path: `${window.location.pathname}${window.location.search}` }) });
        if (r.ok) router.refresh();
      } },
      { id: "a:customise", kind: "action", title: "Customise the home dashboard", run: go("/console?edit=1") },
      { id: "a:keys", kind: "setting", title: "Security keys (passkeys)", run: go("/console/settings/keys") },
      { id: "a:pause-ai", kind: "setting", title: "Pause AI or turn on maintenance (opens Switches)", run: go("/console/switches") },
    ].filter((i) => match(`${i.title} ${i.hint ?? ""}`));
    const screens: Item[] = ALL_SCREENS.filter((s) => (!s.cap || (role && may(role, s.cap))) && match(`${s.label} ${s.area} ${s.keywords ?? ""}`)).map((s) => ({ id: `s:${s.href}`, kind: "screen", title: s.label, hint: s.area, run: go(s.href) }));
    const favs: Item[] = favourites.filter((f) => match(f.label)).map((f) => ({ id: `f:${f.href}`, kind: "favourite", title: f.label, run: go(f.href) }));
    const recents: Item[] = needle ? [] : recent.filter((r) => r.href !== pathname).slice(0, 5).map((r) => ({ id: `r:${r.href}`, kind: "recent", title: r.label, run: go(r.href) }));
    const saved: Item[] = views.filter((v) => match(v.name)).map((v) => ({ id: `v:${v.id}`, kind: "saved view", title: v.name, run: go(v.path) }));
    const found: Item[] = (needle.length >= 2 ? remote : []).map((r) => ({ id: `x:${r.kind}:${r.href}:${r.title}`, kind: r.kind, title: r.title, run: go(r.href) }));
    return [...favs, ...recents, ...saved, ...found, ...screens, ...actions].slice(0, 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, remote, favourites, recent, views, pathname]);

  if (!open) return null;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); items[sel]?.run(); }
    else if (e.key === "Tab") e.preventDefault(); // focus stays in the palette
  };
  const active = items[Math.min(sel, items.length - 1)];
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 pt-[12vh]" onKeyDown={onKey}>
      <button type="button" aria-label="Close the command palette" tabIndex={-1} className="fixed inset-0 bg-black/40" onClick={close} />
      <div role="dialog" aria-modal="true" aria-label="Command palette" data-testid="command-palette" className="relative w-full max-w-xl overflow-hidden rounded-xl border border-cc-line bg-cc-surface shadow-2xl">
        <label htmlFor="cc-palette-input" className="sr-only">Jump to a screen, hospital, report or setting</label>
        <input id="cc-palette-input" ref={box} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Jump to a screen, hospital, report or setting…" autoComplete="off"
          role="combobox" aria-expanded="true" aria-controls="cc-palette-list" aria-activedescendant={active ? `cc-p-${active.id}` : undefined}
          className="w-full border-b border-cc-line bg-cc-surface px-4 py-3 text-base text-cc-ink outline-none placeholder:text-cc-ink-3" />
        <ul id="cc-palette-list" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto py-1">
          {items.length ? items.map((i, n) => (
            <li key={i.id} id={`cc-p-${i.id}`} role="option" aria-selected={n === sel} onMouseEnter={() => setSel(n)} onClick={i.run}
              className={`flex cursor-pointer items-center gap-3 px-4 py-2 text-sm ${n === sel ? "bg-cc-accent-tint text-cc-ink" : "text-cc-ink"}`}>
              <span className="w-20 shrink-0 text-[11px] uppercase tracking-wide text-cc-ink-3">{i.kind}</span>
              <span className="truncate">{i.title}</span>{i.hint ? <span className="ml-auto shrink-0 text-xs text-cc-ink-3">{i.hint}</span> : null}
            </li>
          )) : <li className="px-4 py-6 text-center text-sm text-cc-ink-2">No match. Patients are never searchable here: use Patient accounts (support) with an exact id or phone.</li>}
        </ul>
        <p className="border-t border-cc-line px-4 py-2 text-[11px] text-cc-ink-3">↑↓ to move · Enter to open · Esc to close</p>
      </div>
    </div>
  );
}
