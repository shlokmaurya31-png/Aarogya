/** A dose as text, with the medicine's strength first when the prescriber gave one ("5 mg, 1"); else the dose as written. */
export function doseWithStrength(o: { dose: string; strength?: string | null }): string {
  return o.strength ? `${o.strength}, ${o.dose}` : o.dose;
}

/** A prescribed medicine's printed name: the generic, its strength, then the brand in brackets. */
export function medicineLabel(o: { drugName: string; genericName?: string | null; strength?: string | null }): string {
  return [o.genericName ?? o.drugName, o.strength, o.genericName && o.drugName !== o.genericName ? `(${o.drugName})` : ""].filter(Boolean).join(" ");
}
