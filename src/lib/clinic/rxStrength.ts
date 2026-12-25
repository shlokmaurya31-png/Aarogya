/**
 * A repeated prescription's strength (patient safety). Prescriptions signed before strengths were saved have none, and
 * repeating one must never print a medicine without it: a line that came from an earlier prescription (or a favourite)
 * needs a strength before it can be signed. The screen highlights these lines; signing refuses them on the server too.
 */
const key = (inn: string) => inn.trim().toLowerCase().replace(/\s+/g, " ");
export const carriedMedicines = (lines: { inn: string }[]): string[] => [...new Set(lines.map((l) => key(l.inn)))];

/** The indexes of the lines that were carried over and still have no strength. */
export function linesWithoutStrength(lines: { inn: string; strength?: string }[], carried: string[]): number[] {
  return lines.flatMap((l, i) => (carried.includes(key(l.inn)) && !l.strength?.trim() ? [i] : []));
}
