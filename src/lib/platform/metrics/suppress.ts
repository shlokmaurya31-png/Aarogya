/**
 * Console 2 (§11): small-number suppression, applied server-side to every breakdown on every screen and export.
 *
 *   - a count from 1 to 4 shows as "<5"; 0 shows as 0
 *   - if exactly one cell is suppressed and the total is shown, the next-smallest cell is suppressed too (so no cell
 *     can be worked out by subtraction)
 *   - a sum that belongs to a suppressed count (cost, tokens) is suppressed with it
 *   - a total under 5 shows "<5"
 */
export const SUPPRESS_BELOW = 5;
export const SUPPRESSED = "<5";
export type Shown = number | typeof SUPPRESSED;
export interface Cell { key: string; value: number; sum?: number }
export interface ShownCell { key: string; value: Shown; sum?: Shown; suppressed: boolean }

export function showCount(v: number): Shown {
  return v > 0 && v < SUPPRESS_BELOW ? SUPPRESSED : v;
}

export function suppressBreakdown(cells: Cell[], opts: { withTotal?: boolean } = {}): { cells: ShownCell[]; total: Shown } {
  const hide = new Set(cells.filter((c) => c.value > 0 && c.value < SUPPRESS_BELOW).map((c) => c.key));
  if ((opts.withTotal ?? true) && hide.size === 1) {
    // Complementary suppression: the smallest other non-zero cell goes too.
    const next = cells.filter((c) => !hide.has(c.key) && c.value > 0).sort((a, b) => a.value - b.value)[0];
    if (next) hide.add(next.key);
  }
  const total = cells.reduce((a, c) => a + c.value, 0);
  return {
    cells: cells.map((c) => (hide.has(c.key) ? { key: c.key, value: SUPPRESSED, sum: c.sum === undefined ? undefined : SUPPRESSED, suppressed: true } : { key: c.key, value: c.value, sum: c.sum, suppressed: false })),
    total: showCount(total),
  };
}

/** A time series: each point is its own small count (a point under 5 is "<5"; its sum goes with it). */
export function suppressSeries(points: { t: string; value: number; sum?: number }[]): { t: string; value: Shown; sum?: Shown }[] {
  return points.map((p) => (p.value > 0 && p.value < SUPPRESS_BELOW ? { t: p.t, value: SUPPRESSED, sum: p.sum === undefined ? undefined : SUPPRESSED } : p));
}
