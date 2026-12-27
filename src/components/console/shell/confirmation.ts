/**
 * The confirmation of a console action whose own form has left the screen. An action's answer shows beside its form;
 * when the action takes that form away (a retried dead letter leaves the list on the refresh), the answer moves here
 * and the shell shows it (ConfirmationBar) until it is dismissed, replaced by the next action, or the member leaves
 * the screen it belongs to. Browser memory only: nothing is stored.
 */
export interface Confirmation { path: string; text: string }

let current: Confirmation | null = null;
const listeners = new Set<() => void>();
const set = (c: Confirmation | null) => { if (c === current) return; current = c; listeners.forEach((l) => l()); };

export const showConfirmation = (c: Confirmation) => set(c);
export const clearConfirmation = () => set(null);
export const currentConfirmation = () => current;
export function subscribeConfirmation(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
