import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Cell, ReportData } from "./templates";

/**
 * Command centre §19: a stored report as CSV and as PDF. Both come from the same stored, already-suppressed JSON as the
 * HTML page, so all three show the same numbers ("<5" included). The PDF uses a standard font (no font file to load):
 * text is reduced to what it can encode (₹ → Rs, dashes and arrows to ASCII).
 */
const cellText = (v: Cell | undefined) => (v === null || v === undefined ? "" : String(v));

export function reportCsv(d: ReportData, meta: { template: string; version: number; generatedAt: Date }): string {
  const rows: string[][] = [["report", d.title], ["range", d.subtitle], ["template", meta.template], ["version", String(meta.version)], ["generated", meta.generatedAt.toISOString()], []];
  rows.push(["section", "row", "column", "value"]);
  for (const s of d.sections) {
    if (s.kind === "kpis") for (const i of s.items) { rows.push([s.title, i.label, "value", cellText(i.value)]); if (i.prev !== undefined) rows.push([s.title, i.label, "previous period", cellText(i.prev)]); }
    else if (s.kind === "table") for (const r of s.rows) s.columns.slice(1).forEach((col, j) => rows.push([s.title, cellText(r[0]), col, cellText(r[j + 1])]));
    else if (s.kind === "chart") for (const p of s.points) rows.push([s.title, p.t, "value", cellText(p.value)]);
    else rows.push([s.title, "", "text", s.text]);
  }
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
}

const ascii = (s: string) => s.replace(/₹/g, "Rs ").replace(/[–—]/g, "-").replace(/[→]/g, "->").replace(/[≤]/g, "<=").replace(/[≥]/g, ">=").replace(/[·•]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, "...").replace(/[^\x20-\x7E]/g, "?");

export async function reportPdf(d: ReportData, meta: { template: string; version: number; generatedAt: Date }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(ascii(d.title)); doc.setCreator("Aarogya console"); doc.setProducer("Aarogya console");
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 42, ink = rgb(0.06, 0.09, 0.13), ink2 = rgb(0.24, 0.29, 0.35), line = rgb(0.86, 0.88, 0.9), accent = rgb(0.04, 0.43, 0.47);
  let page: PDFPage = doc.addPage([W, H]); let y = H - M;
  const need = (h: number) => { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } };
  const text = (s: string, x: number, size: number, f: PDFFont = font, color = ink, maxW = W - M - x) => {
    let t = ascii(s);
    while (t.length > 1 && f.widthOfTextAtSize(t, size) > maxW) t = t.slice(0, -2) + "…".replace("…", ".");
    page.drawText(t, { x, y, size, font: f, color });
  };
  text(d.title, M, 20, bold); y -= 22;
  text(`${d.subtitle} - ${meta.template} v${meta.version} - generated ${meta.generatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`, M, 9, font, ink2); y -= 14;
  text("Internal. Aggregates only; counts from 1 to 4 are shown as <5.", M, 9, font, ink2); y -= 20;
  for (const s of d.sections) {
    need(40); text(s.title, M, 13, bold, accent); y -= 18;
    if (s.kind === "text") { need(14); text(s.text, M, 10); y -= 16; continue; }
    if (s.kind === "kpis") {
      const colW = (W - 2 * M) / 3;
      s.items.forEach((i, k) => {
        if (k % 3 === 0) { need(34); if (k) y -= 34; }
        const x = M + (k % 3) * colW;
        const yy = y; text(i.label, x, 8, font, ink2, colW - 6); y -= 13; text(cellText(i.value) || "-", x, 13, bold, ink, colW - 6);
        if (i.prev !== undefined || i.note) { y -= 11; text(i.note ?? `before ${cellText(i.prev) || "-"}`, x, 7, font, ink2, colW - 6); }
        y = yy;
      });
      y -= 44; continue;
    }
    if (s.kind === "chart") {
      const vals = s.points.map((p) => (typeof p.value === "number" ? p.value : null));
      const max = Math.max(1, ...vals.filter((v): v is number => v !== null));
      const h = 90, w = W - 2 * M, bw = Math.max(1, w / Math.max(1, s.points.length) - 1);
      need(h + 24);
      page.drawLine({ start: { x: M, y: y - h }, end: { x: M + w, y: y - h }, thickness: 0.5, color: line });
      s.points.forEach((p, i) => { const v = vals[i]; if (v === null) return; const bh = (v / max) * h; page.drawRectangle({ x: M + i * (w / s.points.length), y: y - h, width: bw, height: bh, color: accent }); });
      y -= h + 10; text(`${s.points[0]?.t ?? ""} to ${s.points[s.points.length - 1]?.t ?? ""} · peak ${max}. A gap is a day under 5 (shown <5 in the CSV).`, M, 7, font, ink2); y -= 16; continue;
    }
    // table
    const cols = s.columns.length, colW = (W - 2 * M) / cols;
    need(16); s.columns.forEach((c, i) => text(c, M + i * colW, 8, bold, ink2, colW - 4)); y -= 4;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: line }); y -= 11;
    if (!s.rows.length) { text("Nothing in this range.", M, 9, font, ink2); y -= 14; }
    for (const r of s.rows) { need(13); r.forEach((c, i) => text(cellText(c), M + i * colW, 9, font, ink, colW - 4)); y -= 12; }
    y -= 10;
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => p.drawText(`Aarogya console - internal - page ${i + 1} of ${pages.length}`, { x: M, y: 22, size: 7, font, color: ink2 }));
  return doc.save();
}
