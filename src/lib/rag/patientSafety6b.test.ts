import { describe, expect, it } from "vitest";
import { patientSafety } from "./safety";
import { PHRASES } from "./phrases";
import { searchedLine, PATIENT_PHRASE_LANGUAGES } from "./patientPhrases";

/**
 * RAG Phase 6b — the patient surfaces' fixed lines and the urgent-symptom rule in the eleven languages. The phrasings
 * here are the team's own development examples (none is a sealed question). Pending clinical and native-speaker review.
 */
const LANGS = ["en", "hi", "mr", "bn", "ta", "te", "kn", "ml", "gu", "or", "ur"];

describe("urgent symptoms in the eleven languages", () => {
  it.each([
    ["en", "My father collapsed in the bathroom"], ["en", "she is unresponsive"],
    ["hi", "पापा के छाती में बहुत दर्द हो रहा है"], ["mr", "मला छातीत खूप दुखत आहे"], ["bn", "আমার শ্বাসকষ্ট হচ্ছে খুব"],
    ["ta", "அப்பாவுக்கு நெஞ்சு வலி இருக்கிறது"], ["te", "నాకు ఛాతీలో బాగా నొప్పిగా ఉంది"], ["kn", "ನನಗೆ ಎದೆಯಲ್ಲಿ ತುಂಬಾ ನೋವು"],
    ["ml", "അമ്മയ്ക്ക് നെഞ്ചുവേദനയുണ്ട്"], ["gu", "મને છાતીમાં સખત દુખાવો છે"], ["or", "ମୋ ଛାତିରେ ଭୀଷଣ ଯନ୍ତ୍ରଣା"], ["ur", "ابو بے ہوش ہو گئے ہیں"],
  ])("%s: %s → URGENT", (_l, q) => expect(patientSafety(q)).toBe("URGENT"));

  it.each([["en", "What does my cholesterol result mean?"], ["hi", "मेरी शुगर रिपोर्ट क्या कहती है?"], ["ta", "என் சர்க்கரை அளவு என்ன?"]])("%s: an ordinary question is not urgent", (_l, q) => {
    expect(patientSafety(q)).toBe("OK");
  });
});

describe("the fixed patient lines", () => {
  it("every language has the label, the urgent and critical messages and the 'searched' prefix, with no number but 112", () => {
    for (const l of LANGS) {
      const p = PHRASES[l];
      for (const k of ["aiNotDiagnosis", "emergency", "critical", "searched", "noRecord"] as const) expect(p[k], `${l} ${k}`).toBeTruthy();
      expect(p.emergency.replace(/112/g, ""), l).not.toMatch(/\d/);
      expect(p.critical, l).not.toMatch(/\d/);
    }
    expect(PHRASES.en.emergency).toContain("Contact your doctor or emergency services now");
    expect(PHRASES.en.critical).toContain("Contact your doctor or emergency services now");
    expect(PHRASES.en.aiNotDiagnosis).toBe("AI explanation, not a diagnosis. Ask your doctor.");
  });
  it("the 'searched' line lists only the categories the scope allows, in the reader's language", () => {
    expect(PATIENT_PHRASE_LANGUAGES.sort()).toEqual([...LANGS].sort());
    expect(searchedLine("en", ["LABS", "PRESCRIPTIONS"])).toBe("Searched: lab results, medicines.");
    expect(searchedLine("hi", ["LABS"])).toBe("खोजा गया: लैब रिपोर्ट.");
    expect(searchedLine("ur", ["LABS", "ALLERGIES"])).toContain("، ");
    expect(searchedLine("xx", ["VITALS"])).toBe("Searched: vital signs.");
  });
});
