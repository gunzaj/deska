// What a command acts on (DESIGN-PASS-2 §5.2). The issue list on screen says
// which row is focused and which rows are ticked; the menu bar, the keyboard
// shortcuts and (DP3) the context menus ask here instead of each keeping their
// own idea of "the current issue".
import type { ClientIssue } from "./types";

/** The list on screen: its focused row and its ticked rows (those still shown). */
export type ListTarget = {
  focused: ClientIssue | null;
  selected: readonly ClientIssue[];
  /** Move the list's focus to a row (a right-click selects the row first, as Finder does). */
  focusRow?: (key: string) => void;
  /** Untick every row. */
  clearSelection?: () => void;
};

let current: ListTarget | null = null;
const listeners = new Set<() => void>();

/** The list on screen changed its focus or selection; null when it left the screen. */
export function setListTarget(next: ListTarget | null): void {
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

export const listTarget = (): ListTarget | null => current;

export function subscribeListTarget(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * The issues a command acts on, most deliberate choice first:
 * 1. the ticked rows (a selection is made on purpose),
 * 2. the open issue (the side panel or the issue page: what is being read),
 * 3. the list's focused row.
 * The focused row comes last because it follows the pointer: on the way up to
 * the menu bar the pointer crosses other rows, and the menu must not act on one of those
 * while an issue is open.
 */
export function issueTargets(list: ListTarget | null, open: ClientIssue | null): ClientIssue[] {
  if (list?.selected.length) return [...list.selected];
  if (open) return [open];
  return list?.focused ? [list.focused] : [];
}

/** True when the targets are the list's ticked rows: writes then go through the bulk bar. */
export function isSelection(list: ListTarget | null): boolean {
  return (list?.selected.length ?? 0) > 0;
}
