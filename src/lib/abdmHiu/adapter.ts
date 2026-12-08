import { ConflictError } from "@/lib/auth/rbac";
import { ABDM_HI_TYPES } from "@/lib/events/catalogue";

/**
 * Patient experience — pulling a person's records from a hospital through ABDM, Aarogya as the HIU
 * (docs/PATIENT_EXPERIENCE_DESIGN.md §6). One interface; the mock is the default and the only mode allowed:
 * ABDM_HIU_MODE other than "mock" (or unset) is refused until HIU certification. The mock returns synthetic
 * records for synthetic hospitals; nothing leaves the process.
 */
export type HiType = (typeof ABDM_HI_TYPES)[number];
export interface Hip { hipId: string; name: string; city: string }
export interface MappedEntry { kind: "MEDICATION" | "OBSERVATION" | "CONDITION" | "NOTE"; display: string; code?: string; value?: string; unit?: string; text?: string }
export interface FetchedRecord { hiType: HiType; title: string; recordedAt: Date; entries: MappedEntry[] }

export interface AbdmHiuAdapter {
  readonly mode: "mock";
  hips(): Hip[];
  requestConsent(input: { abhaAddress: string; hipId: string; hiTypes: HiType[]; from: Date; to: Date }): Promise<{ consentRequestId: string }>;
  consentStatus(consentRequestId: string, decision: "APPROVE" | "DENY"): Promise<{ status: "GRANTED"; artefactId: string; expiresAt: Date } | { status: "DENIED" }>;
  fetchRecords(input: { artefactId: string; hipId: string; hiTypes: HiType[]; from: Date; to: Date }): Promise<FetchedRecord[]>;
}

const HIPS: Hip[] = [
  { hipId: "MOCK-HIP-DL-001", name: "Synthetic City Hospital", city: "New Delhi" },
  { hipId: "MOCK-HIP-DL-002", name: "Synthetic Heart Institute", city: "New Delhi" },
  { hipId: "MOCK-HIP-GGN-001", name: "Synthetic Multispeciality Hospital", city: "Gurugram" },
];

let seq = 0;
const ref = (p: string) => `${p}-${Date.now().toString(36)}-${(++seq).toString(36)}`;

/** Synthetic records inside the asked period: one per type asked, dated 10 days before its end (or at its start). */
function synthetic(hip: Hip, hiTypes: HiType[], from: Date, to: Date): FetchedRecord[] {
  const at = new Date(Math.max(from.getTime(), to.getTime() - 10 * 86_400_000));
  const out: FetchedRecord[] = [];
  for (const t of hiTypes) {
    if (t === "PRESCRIPTION") out.push({ hiType: t, title: `Prescription, ${hip.name}`, recordedAt: at, entries: [
      { kind: "MEDICATION", display: "Metformin 500 mg", text: "1 tablet twice a day after food, 30 days" },
      { kind: "MEDICATION", display: "Atorvastatin 10 mg", text: "1 tablet at night, 30 days" },
    ] });
    if (t === "DIAGNOSTIC_REPORT") out.push({ hiType: t, title: `Blood tests, ${hip.name}`, recordedAt: at, entries: [
      { kind: "OBSERVATION", display: "HbA1c", code: "4548-4", value: "7.4", unit: "%" },
      { kind: "OBSERVATION", display: "Fasting glucose", code: "1558-6", value: "142", unit: "mg/dL" },
    ] });
    if (t === "DISCHARGE_SUMMARY") out.push({ hiType: t, title: `Discharge summary, ${hip.name}`, recordedAt: at, entries: [
      { kind: "CONDITION", display: "Type 2 diabetes mellitus", code: "E11" },
      { kind: "NOTE", display: "Advice", text: "Review in the diabetes clinic in 4 weeks." },
    ] });
    if (t === "OP_CONSULTATION") out.push({ hiType: t, title: `Outpatient visit, ${hip.name}`, recordedAt: at, entries: [
      { kind: "CONDITION", display: "Essential hypertension", code: "I10" },
      { kind: "OBSERVATION", display: "Blood pressure", value: "148/92", unit: "mmHg" },
    ] });
  }
  return out;
}

const mock: AbdmHiuAdapter = {
  mode: "mock",
  hips: () => HIPS,
  async requestConsent() { return { consentRequestId: ref("MOCK-CR") }; },
  async consentStatus(_id, decision) {
    return decision === "APPROVE" ? { status: "GRANTED", artefactId: ref("MOCK-CA"), expiresAt: new Date(Date.now() + 30 * 86_400_000) } : { status: "DENIED" };
  },
  async fetchRecords(input) {
    const hip = HIPS.find((h) => h.hipId === input.hipId);
    if (!hip) throw new Error("unknown HIP");
    return synthetic(hip, input.hiTypes, input.from, input.to);
  },
};

/** The adapter for this process: the mock, or refused. */
export function hiuAdapter(): AbdmHiuAdapter {
  const mode = process.env.ABDM_HIU_MODE;
  if (mode && mode !== "mock") throw new ConflictError("Pulling records through ABDM is in test mode only until Aarogya is certified as a health information user.");
  return mock;
}
