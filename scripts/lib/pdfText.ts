/** Command centre gates: a PDF's text (every page), with pdfjs-dist, to look for "<5" and for canaries. */
import path from "node:path";
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: path.join(process.cwd(), "node_modules", "pdfjs-dist", "standard_fonts") + path.sep, useSystemFonts: false }).promise;
  let out = "";
  for (let i = 1; i <= doc.numPages; i++) { const p = await doc.getPage(i); const t = await p.getTextContent(); out += (t.items as { str?: string }[]).map((x) => x.str ?? "").join(" ") + "\n"; }
  await doc.cleanup();
  return out;
}
