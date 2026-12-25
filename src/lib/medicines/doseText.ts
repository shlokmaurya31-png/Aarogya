/** A dose as text, with the medicine's strength first when the prescriber gave one ("5 mg, 1"); else the dose as written. */
export function doseWithStrength(o: { dose: string; strength?: string | null }): string {
  return o.strength ? `${o.strength}, ${o.dose}` : o.dose;
}

export const STRENGTH_NOT_RECORDED = "strength not recorded";
const AMOUNT = /\d\s*(?:%|(?:mg|mcg|µg|ug|g|gm|iu|units?|meq|mmol)\b)/i;

/**
 * Nothing says how strong this medicine is: no saved strength (orders signed before strengths were saved), and neither
 * the dose nor the name gives one (a hospital order's dose, "500 mg", does). It is then said in words, never left blank.
 */
export function noStrength(o: { drugName: string; genericName?: string | null; strength?: string | null; dose: string }): boolean {
  return !o.strength?.trim() && !AMOUNT.test([o.dose, o.drugName, o.genericName].join(" | "));
}

/** The dose on an English-only screen: its strength first, or that none was recorded. */
export function doseOrNotRecorded(o: { drugName: string; genericName?: string | null; strength?: string | null; dose: string }): string {
  return noStrength(o) ? `${STRENGTH_NOT_RECORDED}, ${o.dose}` : doseWithStrength(o);
}

/** A prescribed medicine's printed name: the generic, its strength (or that none was recorded), then the brand in brackets. */
export function medicineLabel(o: { drugName: string; genericName?: string | null; strength?: string | null; dose: string }): string {
  return [`${o.genericName ?? o.drugName}${noStrength(o) ? `, ${STRENGTH_NOT_RECORDED}` : ""}`, o.strength, o.genericName && o.drugName !== o.genericName ? `(${o.drugName})` : ""].filter(Boolean).join(" ");
}
