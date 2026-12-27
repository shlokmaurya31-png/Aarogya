"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { PlatformRole } from "@prisma/client";
import { navFor, crumbsOf, screenOf, GO_KEYS } from "@/lib/platform/nav";
import { CommandPalette } from "./CommandPalette";
import { ConfirmationBar } from "./ConfirmationBar";
import { NotificationBell, type Notice } from "./NotificationBell";

/**
 * Command centre §17.4: the console shell. A collapsible sidebar grouped by area (a drawer on a phone), breadcrumbs,
 * the command palette (Ctrl/Cmd-K), the notifications bell, favourites and recent items, the theme toggle and the
 * keyboard shortcuts (/ search, g then a letter, ? help). Recent items are recorded as the member moves around.
 */
type LinkItem = { href: string; label: string };
const post = (body: Record<string, unknown>) => fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);

export function Shell({ me, prefs, notices, views, demoAlert, children }: {
  me: { displayName: string; role: string }; prefs: { sidebarCollapsed: boolean; favourites: LinkItem[]; recent: LinkItem[]; read: string[] }; views: { id: string; name: string; path: string }[];
  notices: Notice[]; demoAlert: ReactNode; children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(prefs.sidebarCollapsed);
  const [mobileNav, setMobileNav] = useState(false);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [favs, setFavs] = useState(prefs.favourites);
  const current = screenOf(pathname);
  const crumbs = crumbsOf(pathname);
  const isFav = favs.some((f) => f.href === pathname);
  const lastRecent = useRef<string | null>(null);

  // Recent items: the screen (or a detail page, by its heading) just visited.
  useEffect(() => {
    if (lastRecent.current === pathname) return;
    lastRecent.current = pathname;
    setMobileNav(false);
    const t = setTimeout(() => {
      const h1 = document.querySelector("main h1")?.textContent?.trim();
      const label = current && pathname === current.href ? current.label : h1 || current?.label;
      if (label) void post({ op: "prefs.bookkeeping", recent: { href: pathname, label } });
    }, 800);
    return () => clearTimeout(t);
  }, [pathname, current]);

  // Interactive from here on (the keyboard shortcuts are attached): tests and tools wait for this mark.
  useEffect(() => { document.querySelector("[data-console]")?.setAttribute("data-ready", "1"); }, []);
  useEffect(() => {
    let g = false;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); return; }
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "/") { e.preventDefault(); setPalette(true); return; }
      if (e.key === "?") { setHelp((h) => !h); return; }
      if (g && GO_KEYS[e.key]) { router.push(GO_KEYS[e.key]); g = false; return; }
      g = e.key === "g";
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const toggleCollapsed = useCallback(() => { setCollapsed((c) => { void post({ op: "prefs.bookkeeping", sidebarCollapsed: !c }); return !c; }); }, []);
  const toggleFav = useCallback(async () => {
    const label = document.querySelector("main h1")?.textContent?.trim() || current?.label || "Screen";
    setFavs((f) => (f.some((x) => x.href === pathname) ? f.filter((x) => x.href !== pathname) : [...f, { href: pathname, label }]));
    await post({ op: "prefs.favourite", item: { href: pathname, label } });
  }, [pathname, current]);

  const nav = (
    <nav aria-label="Console" className="flex h-full flex-col gap-4 overflow-y-auto px-2 py-3 text-sm">
      {favs.length ? (
        <div>
          <p className={`px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-cc-ink-3 ${collapsed ? "sr-only" : ""}`}>Favourites</p>
          <ul>{favs.map((f) => <li key={f.href}><Link href={f.href} title={f.label} aria-current={pathname === f.href ? "page" : undefined} className="block truncate rounded-md px-2 py-1.5 text-cc-ink-2 hover:bg-cc-surface aria-[current=page]:bg-cc-accent-tint aria-[current=page]:text-cc-accent">★ <span className={collapsed ? "sr-only" : ""}>{f.label}</span></Link></li>)}</ul>
        </div>
      ) : null}
      {navFor(me.role as PlatformRole).map((a) => (
        <div key={a.area}>
          <p className={`px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-cc-ink-3 ${collapsed ? "sr-only" : ""}`}>{a.area}</p>
          <ul>
            {a.screens.map((s) => {
              const active = current?.href === s.href;
              return (
                <li key={s.href}>
                  <Link href={s.href} title={s.label} aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${active ? "bg-cc-accent-tint font-medium text-cc-accent" : "text-cc-ink-2 hover:bg-cc-surface hover:text-cc-ink"}`}>
                    <span aria-hidden className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${active ? "bg-cc-accent" : "bg-cc-line-strong"}`} />
                    <span className={collapsed ? "sr-only" : "truncate"}>{s.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {prefs.recent.length && !collapsed ? (
        <div>
          <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-cc-ink-3">Recent</p>
          <ul>{prefs.recent.slice(0, 5).map((r) => <li key={r.href}><Link href={r.href} className="block truncate rounded-md px-2 py-1 text-xs text-cc-ink-2 hover:bg-cc-surface">{r.label}</Link></li>)}</ul>
        </div>
      ) : null}
    </nav>
  );

  return (
    <div data-console className="min-h-screen">
      <a href="#console-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-cc-surface focus:px-3 focus:py-2">Skip to content</a>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-cc-line bg-cc-surface px-3">
        <button type="button" onClick={() => setMobileNav(true)} className="rounded-md px-2 py-1 text-cc-ink-2 hover:bg-cc-surface-2 md:hidden" aria-label="Open the menu" aria-expanded={mobileNav}>☰</button>
        <button type="button" onClick={toggleCollapsed} className="hidden rounded-md px-2 py-1 text-cc-ink-2 hover:bg-cc-surface-2 md:block" aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"} aria-pressed={collapsed}>{collapsed ? "»" : "«"}</button>
        <Link href="/console" className="mr-1 flex items-center gap-2 font-semibold text-cc-ink"><span aria-hidden className="grid h-7 w-7 place-items-center rounded-md bg-cc-accent text-xs font-bold text-cc-accent-ink">A</span><span className="sr-only sm:not-sr-only">Command centre</span></Link>
        <span className="hidden rounded-full bg-cc-warn-tint px-2 py-0.5 text-[11px] font-medium text-cc-warn sm:inline">Internal</span>
        <button type="button" onClick={() => setPalette(true)} className="ml-auto flex min-w-0 items-center gap-2 rounded-md border border-cc-line bg-cc-surface-2 px-2.5 py-1 text-sm text-cc-ink-3 hover:border-cc-line-strong sm:ml-4 sm:w-72" aria-keyshortcuts="Control+K Meta+K" data-testid="palette-open">
          <span aria-hidden>⌕</span><span className="truncate">Search or jump to…</span><kbd className="ml-auto hidden rounded border border-cc-line px-1 text-[11px] sm:inline">⌘K</kbd>
        </button>
        <div className="flex items-center gap-1 sm:ml-auto">
          <NotificationBell notices={notices} read={prefs.read} />
          <ThemeButton />
          <span className="hidden max-w-40 truncate px-2 text-xs text-cc-ink-2 lg:inline" title={me.displayName}>{me.displayName} · {me.role.replace("PLATFORM_", "").toLowerCase()}</span>
        </div>
      </header>
      {demoAlert}
      <div className="flex">
        <aside className={`sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 border-r border-cc-line bg-cc-surface-2 md:block ${collapsed ? "w-14" : "w-60"}`}>{nav}</aside>
        {mobileNav ? (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Console menu">
            <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close the menu" onClick={() => setMobileNav(false)} />
            <div className="relative h-full w-72 max-w-[85vw] bg-cc-surface-2 shadow-xl">
              <div className="flex items-center justify-between border-b border-cc-line px-3 py-2"><span className="text-sm font-semibold text-cc-ink">Menu</span><button type="button" onClick={() => setMobileNav(false)} className="rounded-md px-2 py-1 text-sm text-cc-ink-2">Close</button></div>
              {nav}
            </div>
          </div>
        ) : null}
        <main id="console-main" className="min-w-0 flex-1 px-4 py-5 md:px-6">
          <div className="cc-noprint mb-3 flex flex-wrap items-center justify-between gap-2">
            <nav aria-label="Breadcrumb"><ol className="flex flex-wrap items-center gap-1 text-xs text-cc-ink-3">
              {crumbs.map((c, i) => <li key={i} className="flex items-center gap-1">{i ? <span aria-hidden>›</span> : null}{c.href && i < crumbs.length - 1 ? <Link href={c.href} className="hover:text-cc-ink hover:underline">{c.label}</Link> : <span aria-current={i === crumbs.length - 1 ? "page" : undefined} className={i === crumbs.length - 1 ? "text-cc-ink-2" : ""}>{c.label}</span>}</li>)}
            </ol></nav>
            <button type="button" onClick={toggleFav} aria-pressed={isFav} className="rounded-md px-2 py-0.5 text-xs text-cc-ink-2 hover:bg-cc-surface-2" data-testid="favourite-toggle">{isFav ? "★ Favourite" : "☆ Add to favourites"}</button>
          </div>
          <ConfirmationBar />
          {children}
        </main>
      </div>
      <CommandPalette role={me.role as PlatformRole} open={palette} onClose={() => setPalette(false)} favourites={favs} recent={prefs.recent} views={views} onFavourite={toggleFav} />
      {help ? (
        <div role="dialog" aria-label="Keyboard shortcuts" className="fixed bottom-4 right-4 z-40 max-w-sm rounded-lg border border-cc-line bg-cc-surface p-4 text-xs text-cc-ink shadow-xl">
          <p className="mb-2 font-semibold">Keyboard shortcuts</p>
          <p><kbd>Ctrl/⌘ K</kbd> or <kbd>/</kbd> command palette · <kbd>?</kbd> this help</p>
          <p className="mt-1"><kbd>g</kbd> then: {Object.entries(GO_KEYS).map(([k, v]) => `${k} ${v.replace("/console/", "").replace("/console", "home")}`).join(" · ")}</p>
          <button type="button" onClick={() => setHelp(false)} className="mt-2 rounded-md border border-cc-line px-2 py-0.5">Close</button>
        </div>
      ) : null}
    </div>
  );
}

/** Light / dark / system, kept in localStorage like the rest of the app (layout.tsx applies it before paint). */
export function ThemeButton() {
  const [theme, setTheme] = useState<string | null>(() => (typeof document === "undefined" ? null : document.documentElement.getAttribute("data-theme")));
  const flip = () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { const cur = JSON.parse(localStorage.getItem("aarogya-theme") ?? "{}"); localStorage.setItem("aarogya-theme", JSON.stringify({ version: 0, ...cur, state: { ...(cur.state ?? {}), theme: next } })); } catch { /* private mode */ }
    setTheme(next);
  };
  return <button type="button" onClick={flip} className="rounded-md px-2 py-1 text-cc-ink-2 hover:bg-cc-surface-2" aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} data-testid="theme-toggle" suppressHydrationWarning>{theme === "dark" ? "☀" : "☾"}</button>;
}
