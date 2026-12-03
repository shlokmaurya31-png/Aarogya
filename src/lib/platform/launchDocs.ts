import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { AI_LANGUAGES } from "@/lib/ai/languages";

/**
 * Console 2 (§14 h): the launch trackers' starting items, read from the docs (the pre-launch checklist, the ASVS fails,
 * the real-provider plan) and fixed lists (clinical sign-off, native-speaker review per language, legal review,
 * external applications). "launch.sync" adds what's missing; an item's status, owner and dates are the console's.
 * A checklist row whose title says "(non-blocking)" is tracked but doesn't block launch (Console 3: the India map).
 */
type Item = { tracker: string; key: string; title: string; blocking: boolean; evidenceUrl?: string };
const doc = (f: string) => { const p = path.join(process.cwd(), "docs", f); return existsSync(p) ? readFileSync(p, "utf8") : ""; };
const strip = (s: string) => s.replace(/\*\*/g, "").replace(/`/g, "").trim();

export async function launchItemsFromDocs(): Promise<Item[]> {
  const items: Item[] = [];
  for (const m of doc("PRE_LAUNCH_CHECKLIST.md").matchAll(/^\| (\d+) \| ([^|]+) \|/gm)) items.push({ tracker: "CHECKLIST", key: `item-${m[1]}`, title: `${m[1]}. ${strip(m[2])}`, blocking: !/\(non-blocking\)/i.test(m[2]), evidenceUrl: "docs/PRE_LAUNCH_CHECKLIST.md" });
  for (const m of doc("SECURITY_CHECKLIST.md").matchAll(/^\| (V[\d.–-]+) \| ([^|]+) \| \*\*Fail\*\* \|/gm)) items.push({ tracker: "ASVS", key: m[1], title: `${m[1]} ${strip(m[2])}`, blocking: true, evidenceUrl: "docs/SECURITY_CHECKLIST.md" });
  for (const m of doc("PHASE8_REAL_PROVIDER_PLAN.md").matchAll(/^## (\d)\. (.+)$/gm)) items.push({ tracker: "REAL_PROVIDER", key: `step-${m[1]}`, title: `${m[1]}. ${strip(m[2])}`, blocking: false, evidenceUrl: "docs/PHASE8_REAL_PROVIDER_PLAN.md" });
  for (const [key, title] of [["news2", "NEWS2 placeholder thresholds"], ["urgent-symptoms", "The urgent-symptom message"], ["concept-lexicon", "The concept lexicon"], ["abbreviations", "The clinical abbreviation list"], ["body-parts", "The body-part list"], ["zones", "The zone vocabulary"], ["offline-rules", "The offline nursing rules"]])
    items.push({ tracker: "CLINICAL_SIGNOFF", key, title, blocking: true });
  for (const lang of AI_LANGUAGES.filter((l) => l !== "en")) for (const [k, t] of [["notifications", "notifications"], ["app", "app strings"], ["lexicon", "lexicon"], ["router", "router vocabulary"]])
    items.push({ tracker: "NATIVE_REVIEW", key: `${lang}-${k}`, title: `${lang}: ${t}`, blocking: false });
  for (const [key, title] of [["dpdp", "DPDP Act compliance review"], ["children", "Children's data and parental consent"], ["telemedicine", "Telemedicine guidelines"], ["insurance-cards", "Insurance card handling"], ["cross-border-ai", "Cross-border AI processing"]])
    items.push({ tracker: "LEGAL", key, title, blocking: true });
  for (const [key, title] of [["abdm-sandbox", "ABDM sandbox application"], ["nhcx", "NHCX participation"], ["razorpay", "Razorpay partner onboarding"]])
    items.push({ tracker: "EXTERNAL", key, title, blocking: false });
  return items;
}
