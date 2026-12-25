import { frequencyForDoctor, type SharedDict } from "@/lib/sharing/labels";

export interface PastMedicine { drugName: string; dose: string; noStrength?: boolean; frequency: string; durationDays: number | null }

/** A medicine from an earlier visit as the doctor reads it: "Amlodipine 5 mg, 1, once a day (OD) × 30". */
export function pastMedicine(d: SharedDict, m: PastMedicine): string {
  return `${m.drugName}${m.noStrength ? `, ${d["ui.noStrength"]},` : ""} ${m.dose}, ${frequencyForDoctor(d, m.frequency)}${m.durationDays ? ` × ${m.durationDays}` : ""}`;
}
