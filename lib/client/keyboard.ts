/** What a slider does with the keyboard; every other key is the page's. */
const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

/**
 * True while the user is typing, a popover/dialog owns the keyboard, or Enter
 * or Space would activate the focused button or link (not the focused row).
 *
 * Lives here, not in the explorer, so the global shortcuts and other lists do
 * not pull the explorer, the board and `@dnd-kit` into every route (v5 3.9).
 */
export function keyboardBusy(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  const slider = el?.tagName === "INPUT" && (el as HTMLInputElement).type === "range";
  if (slider && SLIDER_KEYS.has(e.key)) return true;
  if (el && !slider && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return true;
  if (el && (e.key === "Enter" || e.key === " ") && el.closest("button, a[href], [role='button']")) return true;
  return !!document.querySelector('[role="dialog"]');
}

/**
 * True when the focused element takes this Alt+arrow itself and says so in
 * `aria-keyshortcuts` (a planned task on the calendar moves with it). Off
 * macOS, Back and Forward are Alt+← / Alt+→ and must leave it alone.
 */
export function claimsAltArrow(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return !!el?.closest?.(`[aria-keyshortcuts~="Alt+${e.key}"]`);
}
