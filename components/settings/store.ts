"use client";

// Settings is a dialog over whatever page is open, not a page of its own: this
// is its state, outside React so a link, the menu, ⌘K and the old `/settings`
// URLs can all open it at a page (and point at a row on it).
import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS_PAGE, isSettingsPageId, type SettingsPageId } from "@/lib/client/settings-nav";
import { setUiState, uiState } from "@/lib/client/ui-state";

export type SettingsState = {
  open: boolean;
  page: SettingsPageId;
  /** The `data-setting` row to point at once the page shows it, or null. */
  highlight: string | null;
};

let state: SettingsState = { open: false, page: DEFAULT_SETTINGS_PAGE, highlight: null };
const listeners = new Set<() => void>();

function set(next: SettingsState) {
  state = next;
  for (const l of listeners) l();
}

/** The page Settings had open last (after a relaunch too, in the desktop app), or General. */
function lastPage(): SettingsPageId {
  const stored = uiState().settingsPage;
  return isSettingsPageId(stored) ? stored : DEFAULT_SETTINGS_PAGE;
}

/** Opens Settings: at `page`, or where it was left. Open already, it moves to the page. */
export function openSettings(target: { page?: SettingsPageId; highlight?: string | null } = {}) {
  const page = target.page ?? (state.open ? state.page : lastPage());
  if (uiState().settingsPage !== page) setUiState({ settingsPage: page });
  set({ open: true, page, highlight: target.highlight ?? null });
}

export function closeSettings() {
  if (state.open) set({ ...state, open: false, highlight: null });
}

/** The row was pointed at (or is not on the page): stop looking for it. */
export function clearSettingsHighlight() {
  if (state.highlight !== null) set({ ...state, highlight: null });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const CLOSED: SettingsState = { open: false, page: DEFAULT_SETTINGS_PAGE, highlight: null };

export function useSettingsState(): SettingsState {
  return useSyncExternalStore(subscribe, () => state, () => CLOSED);
}
