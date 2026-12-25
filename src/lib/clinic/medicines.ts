import { prisma } from "@/lib/db";
import { nlemNames, normalizeMedicineName, latestInnNames } from "@/lib/medicines/reference";
import { INN_STARTER } from "@/lib/medicines/innStarter";
import { BRAND_STARTER, BRAND_STARTER_VERSION } from "@/lib/medicines/brands";

/**
 * Clinic first — medicine search for the prescription screen (docs/CLINIC_DESIGN.md §4): NLEM 2022 and the WHO INN
 * names (the starter set and the latest imported version), plus common brands mapped to their INN (pending pharmacist
 * review). A brand result names its INN; picking it fills the INN. A name in none of the lists is still allowed and is
 * marked "not in the list" on the screen. Reference data only: no patient data.
 */
export interface MedicineHit { inn: string; brand?: string; strength?: string; form?: string; source: "NLEM" | "INN" | "BRAND"; review?: "PENDING_PHARMACIST_REVIEW" }
/** A doctor's own last choice for a medicine at this clinic (RxUsualLine), keyed by the normalised INN. */
export interface UsualLine { form?: string; strength?: string; dose: string; frequency: string; days?: number; timing: string }

let cache: { at: number; generic: { name: string; key: string; source: "NLEM" | "INN" }[] } | null = null;

async function generics() {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.generic;
  const seen = new Set<string>();
  const out: { name: string; key: string; source: "NLEM" | "INN" }[] = [];
  const add = (name: string, source: "NLEM" | "INN") => {
    const key = normalizeMedicineName(name);
    if (key.length < 3 || seen.has(key)) return;
    seen.add(key);
    out.push({ name: key, key, source });
  };
  for (const n of nlemNames()) add(n, "NLEM");
  for (const n of INN_STARTER) add(n, "INN");
  for (const n of (await latestInnNames()).names) add(n, "INN");
  cache = { at: Date.now(), generic: out };
  return out;
}

/** Up to 12 hits: brands whose name starts with the query, then generics that start with it, then that contain it. */
export async function searchMedicines(q: string): Promise<{ hits: MedicineHit[]; brandList: string }> {
  const key = normalizeMedicineName(q).slice(0, 40);
  if (key.length < 2) return { hits: [], brandList: BRAND_STARTER_VERSION };
  const dbBrands = await prisma.brandMedicine.findMany({ where: { brandKey: { startsWith: key } }, take: 8, select: { brand: true, innName: true, strength: true, form: true, reviewStatus: true } });
  const brands: MedicineHit[] = [
    ...BRAND_STARTER.filter((b) => normalizeMedicineName(b.brand).startsWith(key)).map((b) => ({ inn: b.inn, brand: b.brand, strength: b.strength, form: b.form, source: "BRAND" as const, review: "PENDING_PHARMACIST_REVIEW" as const })),
    ...dbBrands.map((b) => ({ inn: b.innName, brand: b.brand, strength: b.strength ?? undefined, form: b.form ?? undefined, source: "BRAND" as const, ...(b.reviewStatus === "PENDING_PHARMACIST_REVIEW" ? { review: "PENDING_PHARMACIST_REVIEW" as const } : {}) })),
  ];
  const g = await generics();
  const starts = g.filter((x) => x.key.startsWith(key));
  const contains = g.filter((x) => !x.key.startsWith(key) && x.key.includes(key));
  const seen = new Set<string>();
  const hits: MedicineHit[] = [];
  // A generic also comes in the strengths and forms its listed brands have, so a tablet can be picked by its generic
  // name with its strength (and needs no dose typed). Only what the brand list says; never an invented strength.
  const generic: MedicineHit[] = [...starts, ...contains].flatMap((x) => [...variantsOf(x.key).slice(0, 2).map((v) => ({ inn: x.name, ...v, source: x.source })), { inn: x.name, source: x.source }]);
  for (const h of [...brands, ...generic]) {
    const k = `${h.brand ?? ""}|${h.inn}|${h.strength ?? ""}|${h.form ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    hits.push(h);
    if (hits.length >= 12) break;
  }
  return { hits, brandList: BRAND_STARTER_VERSION };
}

function variantsOf(innKey: string): { strength: string; form: string }[] {
  const seen = new Set<string>();
  const out: { strength: string; form: string }[] = [];
  for (const b of BRAND_STARTER) {
    if (normalizeMedicineName(b.inn) !== innKey || !b.strength || !b.form) continue;
    const k = `${b.strength}|${b.form}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ strength: b.strength, form: b.form });
  }
  return out;
}

/** The strengths the brand list has for a generic, to choose from (never an invented one). */
export function listedStrengths(inn: string): string[] {
  return [...new Set(variantsOf(normalizeMedicineName(inn)).map((v) => v.strength))];
}

/** This doctor's last choice, at this clinic, for each medicine in the hits. */
export async function usualFor(facilityId: string, staffId: string, hits: MedicineHit[]): Promise<Record<string, UsualLine>> {
  const keys = [...new Set(hits.map((h) => normalizeMedicineName(h.inn)))];
  if (!keys.length) return {};
  const rows = await prisma.rxUsualLine.findMany({ where: { facilityId, staffId, innKey: { in: keys } } });
  return Object.fromEntries(rows.map((r) => [r.innKey, { ...(r.form ? { form: r.form } : {}), ...(r.strength ? { strength: r.strength } : {}), dose: r.dose, frequency: r.frequency, ...(r.days ? { days: r.days } : {}), timing: r.timing }]));
}

/** Is this INN in the reference lists (else the screen marks it "not in the list")? */
export async function innKnown(inn: string): Promise<boolean> {
  const key = normalizeMedicineName(inn);
  const g = await generics();
  if (g.some((x) => x.key === key)) return true;
  return key.split(/\s\+\s/).every((part) => g.some((x) => x.key === part.trim()));
}
