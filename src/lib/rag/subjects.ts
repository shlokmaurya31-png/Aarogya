/**
 * RAG Phase 7, decision 3a: the subjects a question names, typed, in every app language.
 *
 * One general check (abstain.ts subjectCovered) uses these: every typed subject the question names must be in the
 * evidence, or linked to it through these tables, the concept lexicon or the clinical abbreviations; the anatomic ones
 * (a body part, its side, its study) together in one source; a family history only answers a question about family;
 * an inactive source never answers a question about now. Otherwise the answer is "no record", before any model.
 *
 * Kinds: ANALYTE and TEST (laboratory), STUDY (imaging and other investigations), BODY (body parts and organs),
 * LATERALITY, SPECIMEN (other than blood, serum or plasma), MEDICINE and CONDITION come from the lexicon and the
 * medicine names; MODIFIER (type 1/2, secondary, hospital-acquired …), PERSON (family) and TIME (now) qualify them.
 *
 * STATUS: every non-English name here is PENDING NATIVE-SPEAKER AND CLINICAL REVIEW, as the lexicon's are.
 */
import { conceptsIn, type Concept } from "./lexicon";
import { canonicalMedicine, MEDICINE_VARIANTS } from "./medicineNames";
import { abbreviationsIn, CLINICAL_ABBREVIATIONS } from "./clinicalAbbreviations";
import { ABBREVIATIONS } from "./abbreviations";

export const SUBJECTS_REVIEW_STATUS = "pending native-speaker and clinical review" as const;

export type SubjectKind = "ANALYTE" | "TEST" | "STUDY" | "BODY" | "LATERALITY" | "ZONE" | "SPECIMEN" | "MEDICINE" | "CONDITION" | "MODIFIER";
export interface Subject { kind: SubjectKind; id: string; forms: string[] }

type Entry = { id: string; ask: string[]; cover?: string[] };
const e = (id: string, ask: string[], cover: string[] = []): Entry => ({ id, ask, cover });

/** Body parts and organs. `ask`: how a question names it (English and the ten other languages); `cover`: what in a source also covers it. */
const BODY: Entry[] = [
  e("KNEE", ["knee", "knees", "ghutna", "ghutne", "ghutnon", "घुटन", "गुडघ", "হাঁটু", "முழங்கால்", "మోకాలు", "మోకాలి", "ಮೊಣಕಾಲ", "കാൽമുട്ട", "ઘૂંટણ", "ଆଣ୍ଠୁ", "گھٹن"]),
  e("ANKLE", ["ankle", "ankles", "टखन", "घोट्या", "গোড়ালি", "கணுக்கால்", "చీలమండ", "ಕಣಕಾಲ", "കണങ്കാൽ", "ઘૂંટી", "ଗୋଇଠି", "ٹخن"]),
  e("HIP", ["hip", "hips", "कूल्ह", "নিতম্ব", "இடுப்பு", "తుంటి", "ಸೊಂಟ", "ഇടുപ്പ", "થાપ", "ନିତମ୍ବ", "کولہ"]),
  e("SHOULDER", ["shoulder", "shoulders", "कंध", "खांद", "কাঁধ", "தோள்", "భుజ", "ಭುಜ", "തോള", "ખભ", "କାନ୍ଧ", "کندھ"]),
  e("ELBOW", ["elbow", "elbows", "कोहन", "कोपर", "কনুই", "முழங்கை", "మోచేయి", "ಮೊಣಕೈ", "കൈമുട്ട", "કોણી", "କହୁଣୀ", "کہنی"]),
  e("WRIST", ["wrist", "wrists", "कलाई", "मनगट", "কব্জি", "மணிக்கட்டு", "మణికట్టు", "ಮಣಿಕಟ್ಟು", "കൈത്തണ്ട", "કાંડ", "ମଣିବନ୍ଧ", "کلائی"]),
  e("ARM", ["arm", "arms", "forearm", "forearms", "upper limb"]),
  e("LEG", ["leg", "legs", "thigh", "shin", "lower limb"]),
  e("FOOT", ["foot", "feet"]),
  e("HAND", ["hand", "hands", "finger", "fingers"]),
  e("SPINE", ["spine", "spinal", "lumbar", "रीढ़", "পাঠীচা কণা", "মেরুদণ্ড", "முதுகெலும்பு", "వెన్నెముక", "ಬೆನ್ನುಮೂಳೆ", "നട്ടെല്ല", "કરોડ", "ମେରୁଦଣ୍ଡ", "ریڑھ"], ["lumbosacral"]),
  e("HEAD", ["skull", "brain", "cranial", "मस्तिष्क", "दिमाग"], ["head"]),
  e("PELVIS", ["pelvis", "pelvic"]),
  e("ABDOMEN", ["abdomen", "abdominal", "पेट"]),
  e("CHEST", ["chest", "thorax", "thoracic", "छाती", "বুক", "மார்பு", "ఛాతీ", "ಎದೆ", "നെഞ്ച", "છાતી", "ଛାତି", "سینہ"], ["cxr"]),
  e("LIVER", ["liver", "hepatic", "लिवर", "यकृत", "লিভার", "যকৃৎ", "கல்லீரல்", "కాలేయ", "ಯಕೃತ್ತ", "കരള", "લીવર", "યકૃત", "ଯକୃତ", "جگر"],
    ["lft", "lfts", "bilirubin", "alt", "ast", "alp", "ggt", "sgot", "sgpt", "albumin"]),
  e("KIDNEY", ["kidney", "kidneys", "renal", "गुर्द", "किडनी", "मूत्रपिंड", "কিডনি", "சிறுநீரக", "మూత్రపిండ", "కిడ్నీ", "ಮೂತ್ರಪಿಂಡ", "വൃക്ക", "કિડની", "ବୃକକ", "گردے", "گردہ"],
    ["kft", "rft", "creatinine", "urea", "egfr"]),
  e("LUNG", ["lung", "lungs", "pulmonary", "फेफड़", "फुफ्फुस", "ফুসফুস", "நுரையீரல்", "ఊపిరితిత్తు", "ಶ್ವಾಸಕೋಶ", "ശ്വാസകോശ", "ફેફસ", "ଫୁସଫୁସ", "پھیپھڑ"],
    ["spirometry", "pft", "fev1", "upper zone", "middle zone", "mid zone", "lower zone", "upper lobe", "middle lobe", "lower lobe", "lingula", "hilum", "hilar", "costophrenic", "pleural",
      "ruz", "rmz", "rlz", "luz", "lmz", "llz", "rul", "rml", "rll", "lul", "lll"]),
  e("HEART", ["heart", "cardiac", "हृदय", "হৃদ", "இதய", "గుండె", "ಹೃದಯ", "ഹൃദയ", "હૃદય", "ହୃଦ"], ["troponin", "ecg", "ekg", "electrocardiogram", "echocardiogram", "echo"]),
  e("THYROID", ["thyroid"], ["tsh", "ft4", "t3", "t4", "tft"]),
  e("PANCREAS", ["pancreas", "pancreatic"], ["amylase", "lipase"]),
  e("GALLBLADDER", ["gallbladder"], ["biliary"]),
  e("SPLEEN", ["spleen", "splenic"]),
  e("BLADDER", ["bladder"], ["urinary"]),
  e("PROSTATE", ["prostate"], ["psa"]),
  e("BREAST", ["breast", "breasts", "स्तन", "স্তন", "மார்பக", "రొమ్ము", "ಸ್ತನ", "സ്തന", "સ્તન", "ସ୍ତନ", "چھاتی"], ["mammogram", "mammography"]),
  e("EYE", ["eye", "eyes", "retina", "retinal", "आँख", "आंख", "डोळ", "চোখ", "கண்", "కన్ను", "కంటి", "ಕಣ್ಣ", "കണ്ണ", "આંખ", "ଆଖି", "آنکھ"], ["ocular", "ophthalmic", "vision"]),
  // RAG Phase 7b (2c): the long bones, so a position or side on one ("distal right femur") needs that bone.
  e("FEMUR", ["femur", "femoral", "thigh bone"]), e("TIBIA", ["tibia", "tibial", "shin bone"]), e("FIBULA", ["fibula", "fibular"]),
  e("HUMERUS", ["humerus", "humeral"]), e("ULNA", ["ulna", "ulnar"]), e("CLAVICLE", ["clavicle", "collarbone", "collar bone"]),
  e("EAR", ["ear", "ears", "कान", "কান", "காது", "చెవి", "ಕಿವಿ", "ചെവി", "કાન", "କାନ", "کان"], ["audiometry"]),
];

/** Sides. "right" in English only names a side next to anatomy (it also means "correct"). */
const SIDES: Entry[] = [
  e("LEFT", ["left", "llz", "lmz", "luz", "lul", "lll", "बाएं", "बाईं", "बायां", "बाएँ", "बायें", "डाव", "বাম", "বাঁ", "இடது", "ఎడమ", "ಎಡ", "ഇടത", "ડાબ", "ବାମ", "بائیں", "بایاں", "baayein", "bayen", "baaye"], ["lt"]),
  e("RIGHT", ["right", "rlz", "rmz", "ruz", "rul", "rml", "rll", "दाहिन", "दाएं", "दायां", "दाएँ", "दायें", "उजव", "ডান", "வலது", "కుడి", "ಬಲ", "വലത", "જમણ", "ଡାହାଣ", "دائیں", "دایاں", "daayein", "dayen", "dahine"], ["rt"]),
  e("BILATERAL", ["bilateral", "both", "दोनों", "दोन्ही", "উভয়", "இரண்டு", "రెండు", "ಎರಡೂ", "രണ്ട", "બંને", "ଉଭୟ", "دونوں"], ["bilateral", "both"]),
];
/** Words that make a side anatomical even without a named body part ("left lower zone"). */
const ANATOMIC_CONTEXT = ["zone", "zones", "lobe", "lobes", "side", "sided", "limb", "limbs", "upper", "lower", "bilateral", "lung", "lungs", "apex", "apical", "basal"];

/**
 * RAG Phase 7b (2c): imaging zones, lobes and positions are subjects of their own, anatomic like a side: a question about
 * the left lower zone needs a source naming that side and that zone together, never the right lower zone; an upper
 * zone question is not answered by a lower zone finding. Lobes and zones are distinct (a zone is a radiograph's region,
 * a lobe the anatomy): neither stands in for the other. "Lateral" is not a position here (a "lateral view" is not).
 * STATUS: PENDING CLINICAL REVIEW (the zone, lobe and position terms and their abbreviations).
 */
export const ZONES_REVIEW_STATUS = "pending clinical review" as const;
const ZONES: Entry[] = [
  e("UPPER_ZONE", ["upper zone", "upper zones", "ruz", "luz"]), e("MIDDLE_ZONE", ["middle zone", "middle zones", "mid zone", "mid-zone", "rmz", "lmz"]),
  e("LOWER_ZONE", ["lower zone", "lower zones", "rlz", "llz"]),
  e("UPPER_LOBE", ["upper lobe", "rul", "lul"]), e("MIDDLE_LOBE", ["middle lobe", "rml"]), e("LOWER_LOBE", ["lower lobe", "rll", "lll"]), e("LINGULA", ["lingula", "lingular"]),
  e("APEX", ["apex", "apical", "apices"]), e("BASE", ["base", "bases", "basal"]),
  e("PROXIMAL", ["proximal"]), e("DISTAL", ["distal"]), e("MEDIAL", ["medial"]),
];

/** Studies (imaging and other investigations). */
const STUDIES: Entry[] = [
  e("XRAY", ["x-ray", "xray", "x ray", "xr", "radiograph", "एक्स-रे", "एक्सरे", "এক্স-রে", "எக்ஸ்ரே", "எக்ஸ்-ரே", "ఎక్స్‌రే", "ఎక్స్-రే", "ಎಕ್ಸ್-ರೇ", "ಎಕ್ಸ್‌ರೇ", "എക്സ്-റേ", "એક્સ-રે", "ଏକ୍ସ-ରେ", "ایکسرے", "ایکس رے"], ["x-ray", "radiograph"]),
  e("MRI", ["mri", "magnetic resonance"]),
  e("CT", ["ct", "cect", "hrct", "ncct", "computed tomography"]),
  e("USG", ["ultrasound", "usg", "sonography", "ultrasonography"]),
  e("ECHO", ["echo", "echocardiogram", "echocardiography", "2d echo"]),
  e("ECG", ["ecg", "ekg", "electrocardiogram"]),
  e("MAMMOGRAM", ["mammogram", "mammography"]),
  e("ENDOSCOPY", ["endoscopy", "gastroscopy"]),
  e("COLONOSCOPY", ["colonoscopy"]),
  e("DEXA", ["dexa", "bone density"]),
];

/** Laboratory analytes and tests a question may name (beyond the clinical abbreviations), each with what covers it. */
const LAB: Entry[] = [
  e("CALCIUM", ["calcium"]), e("MAGNESIUM", ["magnesium"]), e("PHOSPHATE", ["phosphate", "phosphorus"]), e("FERRITIN", ["ferritin"]),
  e("IRON", ["iron"]), e("B12", ["b12", "vitamin b12", "cobalamin"]), e("VITAMIN_D", ["vitamin d"]), e("FOLATE", ["folate", "folic acid"]),
  e("GLUCOSE", ["glucose", "sugar", "fbs", "rbs", "ppbs"], ["glucose", "fbs", "rbs", "ppbs"]), e("CHOLESTEROL", ["cholesterol", "ldl", "hdl", "triglyceride", "triglycerides", "lipid"]),
  e("URIC_ACID", ["uric acid", "urate"]), e("AMYLASE", ["amylase"]), e("LIPASE", ["lipase"]), e("PSA", ["psa"]), e("T3", ["t3", "triiodothyronine"]),
  e("HBA1C", ["hba1c", "a1c", "glycated", "glycosylated"]), e("ELECTROPHORESIS", ["electrophoresis"]), e("CULTURE", ["culture"]),
  e("BIOPSY", ["biopsy"]), e("HEPATITIS_B", ["hbsag", "hepatitis b"]), e("DENGUE_TEST", ["ns1", "dengue"]), e("HIV_TEST", ["hiv"]),
];

/** Specimens other than blood, serum or plasma (those are the default and name no test). */
const SPECIMENS: Entry[] = [
  e("URINE", ["urine", "urinary", "मूत्र", "पेशाब", "लघवी", "প্রস্রাব", "சிறுநீர்", "మూత్రం", "ಮೂತ್ರ", "മൂത്രം", "પેશાબ", "ପରିସ୍ରା", "پیشاب"]),
  e("STOOL", ["stool", "faecal", "fecal"]), e("CSF", ["csf", "cerebrospinal"]), e("SPUTUM", ["sputum"]),
  e("PLEURAL", ["pleural"]), e("ASCITIC", ["ascitic"]), e("SYNOVIAL", ["synovial"]),
];

/** Condition modifiers: a question naming one is about that form of the condition only. */
const MODIFIERS: Entry[] = [
  e("TYPE_1", ["type 1", "type i", "type-1"]), e("TYPE_2", ["type 2", "type ii", "type-2"]), e("SECONDARY", ["secondary"]), e("PRIMARY", ["primary"]),
  e("ESSENTIAL", ["essential"]), e("ACUTE", ["acute"]), e("CHRONIC", ["chronic"]), e("HOSPITAL_ACQUIRED", ["hospital-acquired", "hospital acquired", "nosocomial"]),
  e("COMMUNITY_ACQUIRED", ["community-acquired", "community acquired"]), e("GESTATIONAL", ["gestational"]),
];

/** Family words: a question with one is about family; a source with one is a family history. */
const FAMILY = ["family", "mother", "father", "mom", "dad", "parent", "parents", "sister", "brother", "sibling", "siblings", "maternal", "paternal",
  "grandmother", "grandfather", "aunt", "uncle", "माँ", "मां", "माता", "पिता", "पापा", "परिवार", "पारिवारिक", "आई", "वडील", "कुटुंब", "মা", "বাবা", "পরিবার",
  "அம்மா", "அப்பா", "தாய்", "தந்தை", "குடும்ப", "అమ్మ", "నాన్న", "తల్లి", "తండ్రి", "కుటుంబ", "ಅಮ್ಮ", "ಅಪ್ಪ", "ತಾಯಿ", "ತಂದೆ", "ಕುಟುಂಬ", "അമ്മ", "അച്ഛൻ",
  "കുടുംബ", "માતા", "પિતા", "મમ્મી", "પપ્પા", "પરિવાર", "ମା", "ବାପା", "ପରିବାର", "ماں", "والد", "والدہ", "ابو", "امی", "خاندان"];

/** A question about family history (not just naming a relative, as a proxy may about the patient herself). */
const FAMILY_HISTORY = ["family history", "family hx", "runs in the family", "runs in my family", "hereditary", "inherited", "पारिवारिक इतिहास",
  "कौटुंबिक इतिहास", "পারিবারিক ইতিহাস", "குடும்ப வரலாறு", "కుటుంబ చరిత్ర", "ಕುಟುಂಬದ ಇತಿಹಾಸ", "കുടുംബ ചരിത്രം", "કૌટુંબિક ઇતિહાસ", "ପାରିବାରିକ ଇତିହାସ", "خاندانی تاریخ"];

/** "Now" words: a question with one is about what is current; an inactive source doesn't answer it. */
const NOW = ["currently", "current", "now", "still", "presently", "ongoing", "due", "अभी", "वर्तमान", "सध्या", "এখন", "இப்போது", "தற்போது", "ఇప్పుడు",
  "ప్రస్తుత", "ಈಗ", "ಪ್ರಸ್ತುತ", "ഇപ്പോൾ", "നിലവിൽ", "હાલ", "હમણાં", "ବର୍ତ୍ତମାନ", "ابھی", "فی الحال"];
const INACTIVE = ["completed", "discontinued", "stopped", "cancelled", "canceled", "resolved", "inactive", "superseded"];

const LATIN = /^[a-z0-9][a-z0-9 '/+-]*$/;
const norm = (s: string) => s.toLowerCase().normalize("NFC");
/** Words of a text: Latin and Indic, split on anything else (hyphens kept inside Latin words: "x-ray"). */
function tokens(text: string): string[] { return norm(text).split(/[^\p{L}\p{M}\p{N}'-]+/u).filter(Boolean); }

/** Whether `form` appears in `text`: a Latin form as whole words; an Indic form at the start of a word (it inflects). */
export function hasForm(text: string, form: string): boolean {
  const f = norm(form);
  const t = ` ${tokens(text).join(" ")} `;
  // A Latin form as whole words, also inside a hyphenated word ("right-sided", "left-sided").
  if (LATIN.test(f)) { const w = tokens(f).join(" "); return t.includes(` ${w} `) || t.includes(` ${w}-`) || t.replace(/-/g, " ").includes(` ${w} `); }
  if (f.includes(" ")) return norm(text).includes(f);
  return tokens(text).some((w) => w.startsWith(f));
}
const hasAny = (text: string, forms: readonly string[]) => forms.some((f) => hasForm(text, f));

function conceptForms(c: Concept): string[] { return Object.values(c.names).flat().filter((n): n is string => !!n).map(norm); }

/** The typed subjects a question names (every language). Qualifiers (PERSON, TIME) are reported separately. */
export function subjectsOf(question: string): { subjects: Subject[]; family: boolean; familyHistory: boolean; now: boolean } {
  const q = norm(question);
  const out: Subject[] = [];
  const add = (kind: SubjectKind, id: string, forms: string[]) => { if (!out.some((s) => s.kind === kind && s.id === id)) out.push({ kind, id, forms: [...new Set(forms.map(norm))] }); };
  const body = BODY.filter((b) => hasAny(q, b.ask));
  for (const b of body) add("BODY", b.id, [...b.ask, ...(b.cover ?? [])]);
  const anatomic = body.length > 0 || hasAny(q, ANATOMIC_CONTEXT);
  if (anatomic) for (const s of SIDES) if (hasAny(q, s.ask)) add("LATERALITY", s.id, [...s.ask, ...(s.cover ?? [])]);
  for (const z of ZONES) if (hasAny(q, z.ask)) add("ZONE", z.id, [...z.ask, ...(z.cover ?? [])]);
  for (const s of STUDIES) if (hasAny(q, s.ask)) add("STUDY", s.id, [...s.ask, ...(s.cover ?? [])]);
  for (const l of LAB) if (hasAny(q, l.ask)) add("TEST", l.id, [...l.ask, ...(l.cover ?? [])]);
  for (const s of SPECIMENS) if (hasAny(q, s.ask)) add("SPECIMEN", s.id, s.ask);
  for (const m of MODIFIERS) if (hasAny(q, m.ask)) add("MODIFIER", m.id, m.ask);
  // Every analyte of the clinical list by its own name and long form too ("platelet count", "potassium"), so a panel
  // never stands in for a test the question names.
  for (const a of CLINICAL_ABBREVIATIONS) {
    if (a.target.kind !== "ANALYTE") continue;
    const names = [a.target.analyte, a.longForm].map(norm).filter((n) => n.length > 2);
    if (hasAny(q, names)) add("ANALYTE", a.target.analyte, [...names, ...a.forms]);
  }
  for (const a of abbreviationsIn(question)) {
    if (a.target.kind === "ANALYTE") add("ANALYTE", a.target.analyte, [a.target.analyte, a.longForm, ...a.forms]);
    else if (a.target.kind === "PANEL") add("TEST", a.longForm, [a.longForm, ...a.forms, ...a.target.analytes]);
    else add("STUDY", a.longForm, [a.longForm, ...a.forms, ...a.target.words]);
  }
  // Romanised too, so a transliterated question reaches the concept ("dast" for दस्त).
  for (const c of conceptsIn(question, { romanized: true })) {
    const kind: SubjectKind = c.kind === "MEDICINE" ? "MEDICINE" : c.kind === "TEST" ? "TEST" : "CONDITION";
    // A concept's names and their standard abbreviations ("blood pressure" is covered by a "BP 150/94" line).
    const names = conceptForms(c);
    const forms = [...names, ...Object.entries(ABBREVIATIONS).filter(([, longs]) => longs.some((l) => names.includes(norm(l)))).map(([short]) => short)];
    // A condition named after an organ ("thyroid") is also covered by what covers the organ (a TSH line).
    const organ = BODY.find((b) => b.ask.some((a) => forms.includes(norm(a))));
    add(kind, c.id, [...forms, ...(organ?.cover ?? [])]);
  }
  for (const w of tokens(question)) {
    const inn = canonicalMedicine(w);
    if (inn) add("MEDICINE", inn, [inn, ...(MEDICINE_VARIANTS[inn] ?? [])]);
  }
  const familyHistory = hasAny(q, FAMILY_HISTORY);
  return { subjects: out, family: familyHistory || hasAny(q, FAMILY), familyHistory, now: hasAny(q, NOW) };
}

/** Whether a source is a family history, or no longer current. */
/** A family history says so ("Family history of …", maternal, paternal): a source that only mentions a relative ("explain to the patient and family") is not one. */
export const isFamilySource = (text: string) => hasAny(text, [...FAMILY_HISTORY, "maternal", "paternal"]);
export const isInactiveSource = (text: string) => hasAny(text, INACTIVE);
export { hasAny as hasAnyForm };
