// Right-click menus (DESIGN-PASS-2 §3 #5). Pure: given what Electron reports
// about the click (its `context-menu` event), this returns the menu to show.
// An empty list means "no menu".
import type { MenuItemConstructorOptions } from "electron";

type Item = MenuItemConstructorOptions;

/** The parts of Electron's `ContextMenuParams` this reads. */
export type TextMenuParams = {
  isEditable: boolean;
  selectionText: string;
  misspelledWord: string;
  dictionarySuggestions: string[];
};

export type TextMenuActions = {
  /** Replace the misspelled word under the click with a suggestion. */
  replaceMisspelling: (word: string) => void;
  /** Add the misspelled word to the user's dictionary. */
  learnSpelling: (word: string) => void;
  /** The macOS dictionary popover for the selection. */
  lookUp: () => void;
};

const SEP: Item = { type: "separator" };
const LOOK_UP_MAX = 24;

/** `Look Up “export fails on…”`: the selection on one line, cut to a menu's width. */
export function lookUpLabel(selection: string): string {
  const text = selection.replace(/\s+/g, " ").trim();
  return `Look Up “${text.length > LOOK_UP_MAX ? `${text.slice(0, LOOK_UP_MAX).trimEnd()}…` : text}”`;
}

/**
 * The menu for text: a field being typed in, or selected text on the page.
 * - A misspelled word: its suggestions and Learn Spelling come first.
 * - Any editable field: Look Up (with a selection), Cut, Copy, Paste, Select All.
 * - Selected text that is not editable: Copy and Look Up.
 * - Anything else: no menu.
 */
export function textContextMenu(p: TextMenuParams, a: TextMenuActions): Item[] {
  const selection = p.selectionText.trim();
  const lookUp: Item[] = selection ? [{ label: lookUpLabel(selection), click: a.lookUp }] : [];
  if (!p.isEditable) return selection ? [{ role: "copy" }, ...lookUp] : [];

  const word = p.misspelledWord;
  const spelling: Item[] = word
    ? [
        ...(p.dictionarySuggestions.length
          ? p.dictionarySuggestions.map((s): Item => ({ label: s, click: () => a.replaceMisspelling(s) }))
          : [{ label: "No Guesses Found", enabled: false } satisfies Item]),
        { label: "Learn Spelling", click: () => a.learnSpelling(word) },
        SEP,
      ]
    : [];
  return [...spelling, ...(lookUp.length ? [...lookUp, SEP] : []), { role: "cut" }, { role: "copy" }, { role: "paste" }, SEP, { role: "selectAll" }];
}
