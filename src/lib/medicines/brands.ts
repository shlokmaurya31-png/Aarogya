/**
 * Clinic first (docs/CLINIC_DESIGN.md §4, decided Q10) — a small curated starter list of brand names common in Indian
 * prescriptions, each mapped to its INN (or the INNs of a fixed combination). Hand-curated, PENDING PHARMACIST REVIEW:
 * every row carries that status (BrandMedicine.reviewStatus), the prescription screen says so, and the INN, never the
 * brand, is what prints first and what the allergy check reads. Brand names are trademarks of their owners and are
 * listed only so a doctor can find the generic they mean.
 */
export const BRAND_STARTER_VERSION = "brands-starter-2026-12 (curated; pending pharmacist review)";

export interface BrandEntry { brand: string; inn: string; strength?: string; form?: "TAB" | "CAP" | "SYRUP" | "INHALER" | "SACHET" }

export const BRAND_STARTER: readonly BrandEntry[] = [
  { brand: "Crocin", inn: "paracetamol", strength: "500 mg", form: "TAB" },
  { brand: "Calpol", inn: "paracetamol", strength: "500 mg", form: "TAB" },
  { brand: "Dolo 650", inn: "paracetamol", strength: "650 mg", form: "TAB" },
  { brand: "Brufen", inn: "ibuprofen", strength: "400 mg", form: "TAB" },
  { brand: "Combiflam", inn: "ibuprofen + paracetamol", strength: "400 mg + 325 mg", form: "TAB" },
  { brand: "Voveran", inn: "diclofenac", strength: "50 mg", form: "TAB" },
  { brand: "Augmentin 625", inn: "amoxicillin + clavulanic acid", strength: "500 mg + 125 mg", form: "TAB" },
  { brand: "Mox", inn: "amoxicillin", strength: "500 mg", form: "CAP" },
  { brand: "Azithral", inn: "azithromycin", strength: "500 mg", form: "TAB" },
  { brand: "Azee", inn: "azithromycin", strength: "500 mg", form: "TAB" },
  { brand: "Zifi", inn: "cefixime", strength: "200 mg", form: "TAB" },
  { brand: "Taxim-O", inn: "cefixime", strength: "200 mg", form: "TAB" },
  { brand: "Cifran", inn: "ciprofloxacin", strength: "500 mg", form: "TAB" },
  { brand: "Metrogyl", inn: "metronidazole", strength: "400 mg", form: "TAB" },
  { brand: "Flagyl", inn: "metronidazole", strength: "400 mg", form: "TAB" },
  { brand: "Pan 40", inn: "pantoprazole", strength: "40 mg", form: "TAB" },
  { brand: "Pantocid", inn: "pantoprazole", strength: "40 mg", form: "TAB" },
  { brand: "Omez", inn: "omeprazole", strength: "20 mg", form: "CAP" },
  { brand: "Razo", inn: "rabeprazole", strength: "20 mg", form: "TAB" },
  { brand: "Ondem", inn: "ondansetron", strength: "4 mg", form: "TAB" },
  { brand: "Emeset", inn: "ondansetron", strength: "4 mg", form: "TAB" },
  { brand: "Domstal", inn: "domperidone", strength: "10 mg", form: "TAB" },
  { brand: "Glycomet", inn: "metformin", strength: "500 mg", form: "TAB" },
  { brand: "Amaryl", inn: "glimepiride", strength: "1 mg", form: "TAB" },
  { brand: "Januvia", inn: "sitagliptin", strength: "100 mg", form: "TAB" },
  { brand: "Telma 40", inn: "telmisartan", strength: "40 mg", form: "TAB" },
  { brand: "Amlong", inn: "amlodipine", strength: "5 mg", form: "TAB" },
  { brand: "Stamlo", inn: "amlodipine", strength: "5 mg", form: "TAB" },
  { brand: "Ecosprin 75", inn: "acetylsalicylic acid", strength: "75 mg", form: "TAB" },
  { brand: "Clopilet", inn: "clopidogrel", strength: "75 mg", form: "TAB" },
  { brand: "Atorva", inn: "atorvastatin", strength: "10 mg", form: "TAB" },
  { brand: "Rosuvas", inn: "rosuvastatin", strength: "10 mg", form: "TAB" },
  { brand: "Thyronorm", inn: "levothyroxine", strength: "50 mcg", form: "TAB" },
  { brand: "Eltroxin", inn: "levothyroxine", strength: "50 mcg", form: "TAB" },
  { brand: "Montair", inn: "montelukast", strength: "10 mg", form: "TAB" },
  { brand: "Allegra", inn: "fexofenadine", strength: "120 mg", form: "TAB" },
  { brand: "Cetzine", inn: "cetirizine", strength: "10 mg", form: "TAB" },
  { brand: "Xyzal", inn: "levocetirizine", strength: "5 mg", form: "TAB" },
  { brand: "Asthalin", inn: "salbutamol", strength: "100 mcg/dose", form: "INHALER" },
  { brand: "Budecort", inn: "budesonide", strength: "200 mcg/dose", form: "INHALER" },
  { brand: "Shelcal", inn: "calcium carbonate + colecalciferol", strength: "500 mg + 250 IU", form: "TAB" },
  { brand: "Electral", inn: "oral rehydration salts", form: "SACHET" },
];
