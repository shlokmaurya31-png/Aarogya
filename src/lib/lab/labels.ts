import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { code128Modules } from "./barcode";

/**
 * Clinic pilot (d) — sample labels, printed at collection: one 50 × 25 mm label per sample (a label printer's roll,
 * or A4 cut), each with the sample's barcode (Code 128), its code, the patient's UHID and name (Latin letters only:
 * the built-in font can't print other scripts, so a name in another script is left off and the UHID identifies),
 * age and sex, the sample type and the date. Made on request, never stored.
 */
const MM = 72 / 25.4;
const W = 50 * MM, H = 25 * MM;

export interface LabelSample { code: string; sample: string | null; tests: string[] }
export interface LabelPatient { uhid: string; name: string; age: number | null; sex: string }

const latin = (s: string) => (/^[\x20-\x7E]*$/.test(s) ? s : "");

export async function labelsPdf(patient: LabelPatient, samples: LabelSample[], date: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Sample labels");
  doc.setProducer("Aarogya");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const s of samples) {
    const page = doc.addPage([W, H]);
    const modules = code128Modules(s.code);
    const total = modules.reduce((a, b) => a + b, 0) + 20; // with a 10-module quiet zone each side
    const unit = Math.min(0.33 * MM, (W - 4 * MM) / total);
    let x = (W - total * unit) / 2 + 10 * unit;
    const barTop = H - 3 * MM, barH = 9 * MM;
    modules.forEach((w, i) => {
      if (i % 2 === 0) page.drawRectangle({ x, y: barTop - barH, width: w * unit, height: barH, color: rgb(0, 0, 0) });
      x += w * unit;
    });
    page.drawText(s.code, { x: 2 * MM, y: barTop - barH - 3 * MM, size: 7, font: bold });
    const name = latin(patient.name).slice(0, 28);
    page.drawText(`${patient.uhid}${name ? ` · ${name}` : ""}`.slice(0, 44), { x: 2 * MM, y: 5.5 * MM, size: 6, font });
    const who = `${patient.age ?? "?"} y / ${patient.sex.charAt(0) || "?"}`;
    page.drawText(`${who} · ${latin(s.sample ?? "") || "sample"} · ${date}`.slice(0, 48), { x: 2 * MM, y: 3 * MM, size: 6, font });
    const tests = latin(s.tests.join(", ")).slice(0, 48);
    if (tests) page.drawText(tests, { x: 2 * MM, y: 0.8 * MM, size: 5, font });
  }
  return doc.save();
}
