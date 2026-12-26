/** Sex is stored as typed by whichever screen registered the person ("F", "female", "FEMALE"); one form for display. */
export function sexCode(raw: string | null | undefined): "FEMALE" | "MALE" | "OTHER" | null {
  const s = raw?.trim().toUpperCase();
  if (!s) return null;
  return s === "F" || s === "FEMALE" ? "FEMALE" : s === "M" || s === "MALE" ? "MALE" : "OTHER";
}
