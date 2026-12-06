// Right-click on text (desktop/context-menu.ts): the three menus and no menu.
import { describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";
import { lookUpLabel, textContextMenu, type TextMenuParams } from "@/desktop/context-menu";

const params = (over: Partial<TextMenuParams> = {}): TextMenuParams => ({ isEditable: false, selectionText: "", misspelledWord: "", dictionarySuggestions: [], ...over });
const actions = () => ({ replaceMisspelling: vi.fn(), learnSpelling: vi.fn(), lookUp: vi.fn() });
/** Each item as the user reads it: its label, or its role, or a rule. */
const read = (items: MenuItemConstructorOptions[]) => items.map((i) => (i.type === "separator" ? "―" : (i.label ?? String(i.role))));

describe("the text context menu", () => {
  it("a misspelled word in a field: its suggestions and Learn Spelling come first", () => {
    const a = actions();
    const menu = textContextMenu(params({ isEditable: true, misspelledWord: "wigdet", selectionText: "wigdet", dictionarySuggestions: ["widget", "widgets"] }), a);
    expect(read(menu)).toEqual(["widget", "widgets", "Learn Spelling", "―", "Look Up “wigdet”", "―", "cut", "copy", "paste", "―", "selectAll"]);
    menu[0]!.click!({} as never, undefined as never, {} as never);
    expect(a.replaceMisspelling).toHaveBeenCalledWith("widget");
    menu[2]!.click!({} as never, undefined as never, {} as never);
    expect(a.learnSpelling).toHaveBeenCalledWith("wigdet");
  });

  it("a misspelled word nothing is suggested for says so, and can still be learned", () => {
    const menu = textContextMenu(params({ isEditable: true, misspelledWord: "zxqv" }), actions());
    expect(read(menu).slice(0, 3)).toEqual(["No Guesses Found", "Learn Spelling", "―"]);
    expect(menu[0]!.enabled).toBe(false);
  });

  it("a plain field: Cut, Copy, Paste and Select All, with Look Up only when text is selected", () => {
    expect(read(textContextMenu(params({ isEditable: true }), actions()))).toEqual(["cut", "copy", "paste", "―", "selectAll"]);
    expect(read(textContextMenu(params({ isEditable: true, selectionText: "export" }), actions()))).toEqual(["Look Up “export”", "―", "cut", "copy", "paste", "―", "selectAll"]);
  });

  it("selected text that is not editable: Copy and Look Up", () => {
    const a = actions();
    const menu = textContextMenu(params({ selectionText: "Export fails on large files" }), a);
    expect(read(menu)).toEqual(["copy", "Look Up “Export fails on large fi…”"]);
    menu[1]!.click!({} as never, undefined as never, {} as never);
    expect(a.lookUp).toHaveBeenCalled();
  });

  it("nothing selected and nothing editable: no menu", () => {
    expect(textContextMenu(params(), actions())).toEqual([]);
    expect(textContextMenu(params({ selectionText: "   " }), actions())).toEqual([]);
  });

  it("Look Up shows the selection on one line", () => {
    expect(lookUpLabel("two\n  lines")).toBe("Look Up “two lines”");
  });
});
