// Which fields the issue panel shows (SPEC §4.8). Every field is shown unless
// Settings → Project and fields turned it off; Status cannot be turned off.
// The choice is display state (`ui.state`), read by the open panel and written
// by Settings, so a change shows at once without a reload.
import { useSyncExternalStore } from "react";
import type { EditField } from "./edit";
import { HIDDEN_FIELDS_MAX, setUiState, uiState } from "./ui-state";

const EMPTY: readonly string[] = [];
const listeners = new Set<() => void>();
let cached: readonly string[] = EMPTY;

/** The same array until the stored list changes: `useSyncExternalStore` compares by identity. */
function snapshot(): readonly string[] {
  const stored = uiState().hiddenIssueFields ?? EMPTY;
  if (stored.length !== cached.length || stored.some((f, i) => f !== cached[i])) cached = stored;
  return cached;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The hidden fields, as `EditField` keys. */
export function useHiddenIssueFields(): readonly string[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

/** The list with `field` shown or hidden. Status stays shown whatever is asked. */
export function withIssueField(hidden: readonly string[], field: EditField, show: boolean): string[] {
  const rest = hidden.filter((f) => f !== field);
  return show || field === "status" ? rest : [...rest, field].slice(0, HIDDEN_FIELDS_MAX);
}

export function showIssueField(field: EditField, show: boolean): void {
  setUiState({ hiddenIssueFields: withIssueField(snapshot(), field, show) });
  for (const l of listeners) l();
}
