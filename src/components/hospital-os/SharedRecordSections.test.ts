import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AbnormalFlag, AllergyVerification, DiagnosisStatus, MedicationOrderStatus, PatientProvidedKind, ProblemClinicalStatus, RagSensitiveCategory, Severity, ShareCategory,
} from "@prisma/client";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { FREQUENCIES } from "@/lib/clinic/prescriptions";
import { contentParts, frequencyText, labelOf, plainWords, type SharedDict } from "@/lib/sharing/labels";
import en, { type SharedKey } from "@/lib/sharing/i18n/en";
import { SharedRecordView, type SharedRecordData } from "./SharedRecordSections";

const dict = async (l: LanguageCode): Promise<SharedDict> => (l === "en" ? en : (await import(`../../lib/sharing/i18n/${l}.ts`)).default);
const source = (p: string) => readFileSync(p, "utf8");
const listIn = (p: string, re: RegExp): string[] => [...(re.exec(source(p))?.[1] ?? "").matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);

/** Every value the database or the screens can store, per kind of label. */
const VALUES: Record<string, string[]> = {
  cat: Object.values(ShareCategory), sens: Object.values(RagSensitiveCategory), sev: Object.values(Severity), ver: Object.values(AllergyVerification),
  med: Object.values(MedicationOrderStatus), flag: Object.values(AbnormalFlag), cond: [...new Set([...Object.values(ProblemClinicalStatus), ...Object.values(DiagnosisStatus)])],
  kind: Object.values(PatientProvidedKind), freq: [...FREQUENCIES], dx: ["PRIMARY", "SECONDARY", "PROVISIONAL", "RULE_OUT", "FINAL"],
  mod: ["XRAY", "CT", "MRI", "USG", "MAMMOGRAPHY", "INTERVENTIONAL"],
  dis: listIn("src/app/api/hospital/admissions/[id]/discharge/finalize/route.ts", /DISCHARGE_TYPES = \[([^\]]+)\]/),
  note: ["OPD_CONSULTATION", ...listIn("src/components/hospital-os/PatientChart.tsx", /\{\[("PROGRESS"[^\]]+)\]\.map/)],
  route: ["ORAL", "PO", "IV", "intravenous", "intramuscular", "subcutaneous", "INHALATION", "intranasal"],
  form: ["TAB", "CAP", "SYRUP", "INHALER", "SACHET"],
};
const at = "2026-12-05T06:30:00.000Z";
const all = <T,>(group: string, f: (v: string, id: string) => T): T[] => VALUES[group].map((v, i) => f(v, `${group}${i}`));

/** A shared record holding every section and every stored value, with free-form content of every shape. */
const FULL: SharedRecordData = {
  shared: { categories: VALUES.cat, sensitiveCategories: VALUES.sens, period: { from: at, to: at }, expiresAt: at, legacy: false },
  allergies: [...all("sev", (severity, id) => ({ id, substance: "Penicillin", reaction: "Rash", severity, verification: "CONFIRMED" })), { id: "a", substance: "Dust", reaction: null, severity: null, verification: "UNCONFIRMED" }],
  medicationOrders: [
    ...all("med", (status, id) => ({ id, drugName: "Amlodipine", dose: "5 mg, 1", route: "ORAL", frequency: "OD", status, createdAt: at })),
    { id: "old", drugName: "Atenolol", dose: "1", noStrength: true, route: "ORAL", frequency: "OD", status: "ACTIVE", createdAt: at },
    ...all("freq", (frequency, id) => ({ id, drugName: "Metformin", dose: "500 mg, 1", route: "PO", frequency, status: "ACTIVE", createdAt: at })),
    ...all("route", (route, id) => ({ id, drugName: "Ceftriaxone", dose: "1 g", route, frequency: "QID PRN, max 3g/day", status: "ACTIVE", createdAt: at })),
  ],
  labResults: all("flag", (flag, id) => ({ id, test: "Potassium", value: "6.9", unit: "mmol/L", flag, resultedAt: at })),
  imagingReports: all("mod", (modality, id) => ({ id, study: `${modality} · Chest`, modality, description: "Chest", impression: "Clear lungs.", reportedAt: at })),
  dischargeSummaries: all("dis", (dischargeType, id) => ({ id, dischargedAt: at, dischargeType, summary: { note: "Stable.", followUp: "In 2 weeks", painScore: 2, signedByStaffId: "cmxjdeyx9000g0jcxc0p14zws", medicines: [{ name: "Amlodipine", stopped: false }] } })),
  conditions: {
    diagnoses: all("dx", (type, id) => ({ id, diagnosis: "Essential hypertension", code: "I10", type, status: "ENTERED_IN_ERROR", recordedAt: at })),
    problems: all("cond", (status, id) => ({ id, diagnosis: "Type 2 diabetes", code: "E11", status, severity: "MODERATE", recordedAt: at })),
  },
  vitals: [{ id: "v", hr: 82, sbp: 150, dbp: 94, rr: 16, spo2: 97, tempC: 37.2, recordedAt: at }],
  clinicalNotes: [
    ...all("note", (type, id) => ({ id, type, content: { subjective: "Headache.", objective: "Alert.", assessment: "Stable.", plan: "Review." }, signedAt: at })),
    { id: "n1", type: "DAILY_ROUND", content: { text: "Seen on round." }, signedAt: at }, { id: "n2", type: "WOUND_CARE", content: "Dressing changed.", signedAt: at },
  ],
  uploads: {
    documents: [{ id: "d1", title: "My old report", uploadedAt: at }],
    entries: [
      ...all("kind", (kind, id) => ({ id, kind, text: "x", parts: { form: "TAB", name: "Telmisartan", strength: "40 mg", dose: "1", frequency: "1-0-1" }, handwritten: true, byProxy: true, date: at })),
      ...all("form", (form, id) => ({ id, kind: "MEDICATION_HISTORY", text: "x", parts: { form, name: "Paracetamol" }, date: at })),
    ],
  },
  abdm: [{ id: "x", title: "Blood tests, City Hospital", hipName: "City Hospital", recordedAt: at, entries: [{ kind: "OBSERVATION", display: "HbA1c", code: "4548-4", value: "7.4", unit: "%" }, { kind: "NOTE", display: "Advice", text: "Walk daily." }] }],
};
const visible = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "\n");

describe("a shared record is shown in words, in all 11 languages", () => {
  for (const { code: lang } of LANGUAGES) {
    it(`${lang}: every stored value has its own label`, async () => {
      const d = await dict(lang);
      expect(VALUES.dis.length).toBeGreaterThan(5);
      expect(VALUES.note.length).toBeGreaterThan(7);
      for (const [group, values] of Object.entries(VALUES)) for (const v of values) {
        const label = labelOf(d, group, v);
        expect(Object.values(d), `${lang} ${group}.${v}`).toContain(label);
      }
    });
    it(`${lang}: nothing on the screen is a stored code, a key, an id or JSON`, async () => {
      const d = await dict(lang);
      const text = visible(renderToStaticMarkup(createElement(SharedRecordView, { data: FULL, lang, d })));
      for (const [group, values] of Object.entries(VALUES)) for (const v of values) {
        // A label may itself be an abbreviation people use (HIV, CT scan): only the stored code on its own counts.
        if (Object.values(en).some((x) => x.split(/[\s,]+/).includes(v))) continue;
        expect(new RegExp(`(^|[^\\p{L}\\p{N}_])${v}($|[^\\p{L}\\p{N}_])`, "mu").test(text), `${lang} shows ${group} ${v}`).toBe(false);
      }
      expect(text).not.toMatch(/[A-Z]+_[A-Z]+|[{}[\]]|undefined|null|NaN|\[object|subjective|painScore|cmxjdeyx9|4548-4|\bI10\b|\bE11\b|\d{4}-\d\d-\d\dT|1-0-1|\bPRN\b/);
      expect(text).toContain(`Atenolol, ${d["ui.noStrength"]}, 1`);
      for (const clinical of ["Amlodipine 5 mg, 1", "Essential hypertension", "Headache.", "Telmisartan 40 mg", "HbA1c 7.4 %", "My old report", "Dressing changed.", "Seen on round."]) expect(text).toContain(clinical);
    });
    if (lang !== "en") it(`${lang}: every label is translated, with the same placeholders, marked for native review`, async () => {
      const d = await dict(lang);
      const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(Object.keys(d).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en) as SharedKey[]) {
        expect(vars(d[k]), `${lang} ${k}`).toEqual(vars(en[k]));
        expect(d[k], `${lang} ${k}`).not.toBe(en[k]);
      }
      expect((await import(`../../lib/sharing/i18n/${lang}.ts`)).REVIEW).toMatch(/pending native review/);
    });
  }
  it("a value nobody has labelled yet still reads as words, and ordinary text is left alone", () => {
    expect(plainWords("WOUND_CARE")).toBe("Wound care");
    expect(plainWords("painScore")).toBe("Pain score");
    expect(plainWords("Continue ceftriaxone, reassess CXR in 48h.")).toBe("Continue ceftriaxone, reassess CXR in 48h.");
    expect(plainWords("HIV")).toBe("HIV");
  });
  it("a frequency inside the doctor's own words is spelled out", () => {
    expect(frequencyText(en, "QID PRN, max 3g/day")).toBe("four times a day when needed, max 3g/day");
    expect(frequencyText(en, "every 8 hours")).toBe("every 8 hours");
  });
  it("free-form content becomes labelled parts, without record ids", () => {
    expect(contentParts(en, "en", { assessment: "Stable", vitals: { painScore: 2 }, authorId: "cmxjdeyx9000g0jcxc0p14zws", tags: ["a", "b"], done: true }))
      .toEqual([{ label: "Assessment", text: "Stable" }, { label: "Pain score", text: "2" }, { label: "tags", text: "a; b" }, { label: "done", text: "Yes" }]);
  });
});
