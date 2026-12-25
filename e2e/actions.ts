import type { Page } from "@playwright/test";

/**
 * Counts a user's actions on the real path (AGENTS.md: simplicity is measured in taps, typed fields and screens):
 * - a tap: a trusted click, or a choice in a select (a select is a tap to open and one to choose; counted once);
 * - a typed field: each distinct field the user typed into (typing more into the same field is still one field);
 * - a screen: each distinct page path shown in the main frame (a reload of the same path is not a new screen).
 * Fields named in `exempt` (the medicine search, say) are counted separately, so a budget can say "plus the search".
 * Listeners run in the capture phase, so a component that stops propagation can't hide an action.
 */
export interface Actions { taps: number; typed: number; screens: number; fields: string[]; paths: string[]; exemptTyped: number }

interface Session { taps: number; fields: Set<string>; exempt: Set<string>; paths: string[] }

export class ActionCounter {
  private sessions = new Map<string, Session>();

  constructor(private page: Page, private exempt: string[] = []) {}

  static async attach(page: Page, exempt: string[] = []) {
    const c = new ActionCounter(page, exempt);
    await page.exposeBinding("__aarogyaAction", (_src, kind: string, key: string) => c.record(kind, key));
    await page.addInitScript(() => {
      const w = window as unknown as { __aarogyaAction: (k: string, key: string) => void; __aarogyaHooked?: boolean };
      if (w.__aarogyaHooked) return;
      w.__aarogyaHooked = true;
      const keyOf = (el: Element) => {
        const e = el as HTMLInputElement;
        return e.getAttribute("aria-label") || e.name || e.id || (e.labels?.[0]?.textContent ?? "") || e.tagName;
      };
      document.addEventListener("click", (ev) => {
        if (!ev.isTrusted) return;
        const t = ev.target as Element | null;
        // A click that lands in a text field is the start of typing, counted as a field, not a tap.
        if (t && t.closest("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea")) return;
        if (t && t.closest("select")) return; // counted on change
        w.__aarogyaAction("tap", "");
      }, true);
      document.addEventListener("change", (ev) => {
        const t = ev.target as Element | null;
        if (t && t.tagName === "SELECT") w.__aarogyaAction("tap", "");
      }, true);
      document.addEventListener("input", (ev) => {
        const t = ev.target as Element | null;
        if (!t || t.tagName === "SELECT") return;
        const type = (t as HTMLInputElement).type;
        if (type === "checkbox" || type === "radio") return;
        w.__aarogyaAction("type", keyOf(t));
      }, true);
    });
    page.on("framenavigated", (f) => {
      if (f !== page.mainFrame()) return;
      const p = new URL(f.url()).pathname;
      for (const s of c.sessions.values()) if (s.paths[s.paths.length - 1] !== p) s.paths.push(p);
    });
    return c;
  }

  private record(kind: string, key: string) {
    for (const s of this.sessions.values()) {
      if (kind === "tap") s.taps += 1;
      else if (kind === "type") (this.exempt.includes(key) ? s.exempt : s.fields).add(key);
    }
  }

  /** Start counting a named flow from now (the current screen counts as its first). Flows may overlap. */
  start(name: string) {
    this.sessions.set(name, { taps: 0, fields: new Set(), exempt: new Set(), paths: [new URL(this.page.url()).pathname] });
  }

  stop(name: string): Actions {
    const s = this.sessions.get(name);
    if (!s) throw new Error(`No flow named ${name}`);
    this.sessions.delete(name);
    return { taps: s.taps, typed: s.fields.size, screens: new Set(s.paths).size, fields: [...s.fields], paths: [...s.paths], exemptTyped: s.exempt.size };
  }
}

export function reportActions(name: string, a: Actions, budget: string) {
  // The reporter doesn't print annotations, so the counts go to the log for the PR's before-and-after table.
  console.log(`ACTIONS ${name}: ${a.taps} taps, ${a.typed} typed fields (${a.fields.join(", ") || "none"}), ${a.screens} screens (${a.paths.join(" → ")})${a.exemptTyped ? `, plus the search` : ""}; budget ${budget}`);
}
