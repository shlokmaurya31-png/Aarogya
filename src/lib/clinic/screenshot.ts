/**
 * Clinic pilot (f) — the feedback screenshot, made by the app itself (no screen-capture permission; phones have
 * none): the page is copied with its computed styles, every letter and digit of text in the work area (<main>) is
 * replaced with "•" — except button labels, which are the app's own words — and form values are masked the same way;
 * the copy is drawn through an SVG into a canvas, as a JPEG. The person sees it before sending. Browser only.
 */
const MASK = /[\p{L}\p{N}]/gu;
export const maskText = (s: string) => s.replace(MASK, "•");

/** The live fields the copy also has, in the same order, so each value is paired with its own field. */
export const keptFields = <T extends { closest(selector: string): unknown }>(live: T[], skip?: string): T[] => live.filter((e) => !(skip && e.closest(skip)));

function inButton(n: Node | null): boolean {
  for (let e = n instanceof Element ? n : n?.parentElement ?? null; e; e = e.parentElement) {
    if (e.tagName === "BUTTON" || e.getAttribute("role") === "button") return true;
  }
  return false;
}

function copyStyles(src: Element, dst: Element) {
  const cs = getComputedStyle(src);
  let css = "";
  for (let i = 0; i < cs.length; i++) { const p = cs[i]; css += `${p}:${cs.getPropertyValue(p)};`; }
  (dst as HTMLElement).setAttribute("style", css);
  const s = src.children, d = dst.children;
  for (let i = 0; i < s.length && i < d.length; i++) copyStyles(s[i], d[i]);
}

/** The masked copy of `root` (with its text masked inside `main`), and the masked text (what the image can show). */
export function maskedClone(root: HTMLElement, opts: { skip?: string } = {}): { clone: HTMLElement; text: string } {
  const clone = root.cloneNode(true) as HTMLElement;
  copyStyles(root, clone);
  if (opts.skip) clone.querySelectorAll(opts.skip).forEach((e) => e.remove());
  clone.querySelectorAll("script, noscript, iframe, video, canvas").forEach((e) => e.remove());
  const main = clone.querySelector("main") ?? clone;
  // Form values: the copy doesn't carry what was typed, so set them, masked.
  // Paired by position, so leave out what the copy left out (else the feedback text lands in another field).
  const live = keptFields([...root.querySelectorAll("input, textarea, select")], opts.skip);
  const copies = clone.querySelectorAll("input, textarea, select");
  live.forEach((el, i) => {
    const c = copies[i] as HTMLInputElement | undefined;
    if (!c) return;
    const value = el instanceof HTMLSelectElement ? el.selectedOptions[0]?.text ?? "" : (el as HTMLInputElement).value ?? "";
    const shown = main.contains(c) ? maskText(value) : value;
    if (c.tagName === "TEXTAREA") c.textContent = shown; else if (c.tagName === "SELECT") c.innerHTML = `<option>${shown.replace(/</g, "&lt;")}</option>`; else c.setAttribute("value", shown);
  });
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!inButton(n)) n.nodeValue = maskText(n.nodeValue ?? "");
  main.querySelectorAll("[placeholder], [aria-label], [title], [alt]").forEach((e) => {
    for (const a of ["placeholder", "aria-label", "title", "alt"]) if (e.hasAttribute(a) && !inButton(e)) e.setAttribute(a, maskText(e.getAttribute(a) ?? ""));
  });
  return { clone, text: main.textContent ?? "" };
}

/** Renders the masked page to a JPEG data URL (at most `maxWidth` wide and 600 KB). */
export async function screenshot(root: HTMLElement = document.body, opts: { skip?: string; maxWidth?: number } = {}): Promise<{ dataUrl: string; text: string }> {
  const { clone, text } = maskedClone(root, opts);
  const width = Math.ceil(root.getBoundingClientRect().width) || window.innerWidth;
  const height = Math.min(Math.ceil(root.scrollHeight), 2400);
  clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  const xhtml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.decoding = "sync";
  await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("The screen couldn't be drawn.")); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const scale = Math.min(1, (opts.maxWidth ?? 720) / width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  let q = 0.7, dataUrl = canvas.toDataURL("image/jpeg", q);
  while (dataUrl.length > 780_000 && q > 0.3) { q -= 0.15; dataUrl = canvas.toDataURL("image/jpeg", q); }
  return { dataUrl, text };
}
