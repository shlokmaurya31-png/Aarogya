"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Console 2 (§12): global search (never patients), keyboard shortcuts and saved views.
 *   /        focus search          g o  overview   g p  pipeline   g h  hospitals   g g  growth   g d  doctors
 *   ?        this help             g r  records    g a  AI         g l  launch      g i  infra    g s  support
 */
const GO: Record<string, string> = { o: "/console", p: "/console/pipeline", h: "/console/hospitals", g: "/console/growth", d: "/console/network", r: "/console/records", a: "/console/ai", l: "/console/launch", i: "/console/infra", s: "/console/support", c: "/console/comms", t: "/console/team", f: "/console/flags" };
type Result = { kind: string; title: string; href: string };
export function ConsoleChrome({ views }: { views: { id: string; name: string; path: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const box = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [help, setHelp] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let g = false;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key === "/") { e.preventDefault(); box.current?.focus(); return; }
      if (e.key === "?") { setHelp((h) => !h); return; }
      if (g && GO[e.key]) { router.push(GO[e.key]); g = false; return; }
      g = e.key === "g";
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    const c = new AbortController();
    const t = setTimeout(() => { fetch(`/api/console/search?q=${encodeURIComponent(q)}`, { signal: c.signal }).then((r) => r.json()).then((d) => setResults(d.results ?? [])).catch(() => undefined); }, 200);
    return () => { clearTimeout(t); c.abort(); };
  }, [q]);
  async function save() {
    const name = window.prompt("Name this view:");
    if (!name) return;
    const path = `${pathname}${search.toString() ? `?${search.toString()}` : ""}`;
    const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "view.save", name, path }) });
    setMsg(r.ok ? "Saved." : "Couldn't save the view."); router.refresh();
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <div className="relative">
        <label className="sr-only" htmlFor="console-search">Search hospitals, doctors, staff, settings (press /)</label>
        <input id="console-search" ref={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search (/)" autoComplete="off" className="w-56 rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-800" />
        {q.trim().length >= 2 && results.length ? (
          <ul role="listbox" aria-label="Search results" className="absolute right-0 z-20 mt-1 max-h-80 w-80 overflow-y-auto rounded border border-slate-200 bg-white shadow dark:border-slate-700 dark:bg-slate-900">
            {results.map((r) => <li key={`${r.kind}${r.href}${r.title}`} role="option" aria-selected="false"><a href={r.href} className="block px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"><span className="mr-2 text-xs text-slate-500 dark:text-slate-400">{r.kind}</span>{r.title}</a></li>)}
          </ul>
        ) : null}
      </div>
      <details className="relative">
        <summary className="cursor-pointer rounded border border-slate-300 px-2 py-1 dark:border-slate-600">Saved views ({views.length})</summary>
        <div className="absolute right-0 z-20 mt-1 w-64 rounded border border-slate-200 bg-white p-2 shadow dark:border-slate-700 dark:bg-slate-900">
          <ul>{views.map((v) => <li key={v.id}><a href={v.path} className="underline">{v.name}</a></li>)}</ul>
          <button type="button" onClick={save} className="mt-2 rounded bg-slate-800 px-2 py-1 text-xs text-white dark:bg-slate-200 dark:text-slate-900">Save this view</button>
          {msg ? <p role="status" className="mt-1 text-xs">{msg}</p> : null}
        </div>
      </details>
      <button type="button" onClick={() => setHelp(!help)} aria-expanded={help} className="rounded border border-slate-300 px-2 py-1 dark:border-slate-600">Shortcuts (?)</button>
      {help ? (
        <div role="dialog" aria-label="Keyboard shortcuts" className="w-full rounded border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
          <p><kbd>/</kbd> search · <kbd>?</kbd> this help · <kbd>g</kbd> then: {Object.entries(GO).map(([k, v]) => `${k} ${v.replace("/console/", "").replace("/console", "overview")}`).join(" · ")}</p>
        </div>
      ) : null}
    </div>
  );
}
