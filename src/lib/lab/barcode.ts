/**
 * Clinic pilot (d) — Code 128 (set B) for sample labels: any printable ASCII, read by every handheld and phone
 * scanner (and the browser's BarcodeDetector). Returns the module widths, bar first: bar, space, bar, … with the
 * start (104), the data, the modulo-103 check symbol and the stop; the caller adds a quiet zone of 10 modules.
 */
const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
] as const;
export const CODE128_PATTERNS: readonly string[] = PATTERNS;
const START_B = 104, STOP = 106;

/** The symbol values for `text` in set B, with the start and the check symbol (not the stop). */
export function code128Values(text: string): number[] {
  if (!text.length || text.length > 40) throw new Error("A label code is 1 to 40 characters.");
  const values = [START_B];
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 127) throw new Error("A label code is printable ASCII only.");
    values.push(c - 32);
  }
  const check = values.reduce((sum, v, i) => sum + v * (i === 0 ? 1 : i), 0) % 103;
  return [...values, check];
}

/** Module widths, bar first, start to stop. */
export function code128Modules(text: string): number[] {
  return [...code128Values(text), STOP].flatMap((v) => PATTERNS[v].split("").map(Number));
}
