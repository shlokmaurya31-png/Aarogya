"use client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { btn, input } from "./ds";

/**
 * Command centre §17.4: the customisable home. In "Customise" mode each tile can be moved (buttons, or drag and
 * drop), resized (S / M / L) and removed, and any tile from any area added. "Save layout" stores it for this member
 * (audited as prefs.layout). The keyboard can do everything the mouse can.
 */
type Size = "S" | "M" | "L";
const SPAN: Record<Size, string> = { S: "col-span-1", M: "col-span-2", L: "col-span-2 sm:col-span-4 lg:col-span-6" };

export function Dashboard({ tiles, catalogue, startEditing = false }: { tiles: { id: string; size: Size; title: string; node: ReactNode }[]; catalogue: { id: string; title: string; area: string; size: Size }[]; startEditing?: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(startEditing);
  const [layout, setLayout] = useState(tiles.map((t) => ({ id: t.id, size: t.size })));
  const [drag, setDrag] = useState<number | null>(null);
  const [adding, setAdding] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const titleOf = (id: string) => byId.get(id)?.title ?? catalogue.find((c) => c.id === id)?.title ?? id;
  const move = (i: number, to: number) => setLayout((l) => { if (to < 0 || to >= l.length) return l; const n = [...l]; const [x] = n.splice(i, 1); n.splice(to, 0, x); return n; });
  async function save() {
    const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "prefs.layout", layout }) });
    setMsg(r.ok ? "Layout saved." : "Couldn't save the layout.");
    if (r.ok) { setEditing(false); router.refresh(); }
  }
  const available = catalogue.filter((c) => !layout.some((l) => l.id === c.id));
  return (
    <div className="space-y-3">
      <div className="cc-noprint flex flex-wrap items-center justify-end gap-2">
        {msg ? <p role="status" className="mr-auto text-xs text-cc-good">{msg}</p> : null}
        {editing ? (
          <>
            <label className="flex items-center gap-2 text-xs text-cc-ink-2">Add a tile
              <select value={adding} onChange={(e) => setAdding(e.target.value)} className={input} data-testid="tile-add-select">
                <option value="">Choose…</option>
                {[...new Set(available.map((a) => a.area))].map((area) => <optgroup key={area} label={area}>{available.filter((a) => a.area === area).map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</optgroup>)}
              </select>
            </label>
            <button type="button" className={btn.secondary} disabled={!adding} onClick={() => { const c = catalogue.find((x) => x.id === adding); if (c) setLayout((l) => [...l, { id: c.id, size: c.size }]); setAdding(""); }}>Add</button>
            <button type="button" className={btn.ghost} onClick={() => { setLayout(tiles.map((t) => ({ id: t.id, size: t.size }))); setEditing(false); }}>Cancel</button>
            <button type="button" className={btn.primary} onClick={save} data-testid="layout-save">Save layout</button>
          </>
        ) : <button type="button" className={btn.secondary} onClick={() => { setEditing(true); setMsg(null); }} data-testid="customise">Customise</button>}
      </div>
      <ol className="grid grid-flow-dense grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6" aria-label="Dashboard tiles">
        {layout.map((l, i) => (
          <li key={l.id} className={`${SPAN[l.size]} min-w-0`} data-tile={l.id}
            draggable={editing} onDragStart={() => setDrag(i)} onDragOver={(e) => { if (editing) e.preventDefault(); }} onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }}>
            {editing ? (
              <div className="mb-1 flex flex-wrap items-center gap-1 rounded-md border border-dashed border-cc-accent bg-cc-accent-tint px-2 py-1 text-xs text-cc-ink" role="group" aria-label={`Arrange ${titleOf(l.id)}`}>
                <span aria-hidden className="cursor-grab">⠿</span><span className="mr-auto truncate font-medium">{titleOf(l.id)}</span>
                <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${titleOf(l.id)} earlier`} className="rounded px-1 disabled:opacity-40">◀</button>
                <button type="button" onClick={() => move(i, i + 1)} disabled={i === layout.length - 1} aria-label={`Move ${titleOf(l.id)} later`} className="rounded px-1 disabled:opacity-40">▶</button>
                {(["S", "M", "L"] as Size[]).map((s) => <button key={s} type="button" aria-pressed={l.size === s} aria-label={`Size ${s} for ${titleOf(l.id)}`} onClick={() => setLayout((x) => x.map((y, j) => (j === i ? { ...y, size: s } : y)))} className={`rounded px-1.5 ${l.size === s ? "bg-cc-accent text-cc-accent-ink" : ""}`}>{s}</button>)}
                <button type="button" onClick={() => setLayout((x) => x.filter((_, j) => j !== i))} aria-label={`Remove ${titleOf(l.id)}`} className="rounded px-1 text-cc-bad">✕</button>
              </div>
            ) : null}
            {byId.get(l.id)?.node ?? <div className="grid h-full min-h-24 place-items-center rounded-lg border border-dashed border-cc-line-strong text-xs text-cc-ink-3">{titleOf(l.id)}: shown after saving</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}
