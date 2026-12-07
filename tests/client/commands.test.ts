import { describe, expect, it } from "vitest";
import { acceleratorText, goPath, scheduleDay, shortcutsFor, yieldsToTextField, type KeyPress } from "@/lib/client/commands";
import { GO_PAGES, SHORTCUTS } from "@/desktop/menu-state";

const press = (code: string, mods: Partial<Omit<KeyPress, "code" | "key">> = {}): KeyPress => ({ key: "", code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
const commands = (e: KeyPress, mac = true) => shortcutsFor(e, mac).map((s) => s.command);

describe("shortcutsFor", () => {
  it("finds the command of a key press on a Mac", () => {
    expect(commands(press("KeyT", { metaKey: true }))).toEqual(["tab.new"]);
    expect(commands(press("KeyO", { metaKey: true, shiftKey: true }))).toEqual(["issue.github"]);
    expect(commands(press("KeyC", { metaKey: true, altKey: true }))).toEqual(["issue.copyLink"]);
    expect(commands(press("KeyC", { metaKey: true, ctrlKey: true }))).toEqual(["issue.copyDeskaLink"]);
    expect(commands(press("KeyC", { metaKey: true, shiftKey: true }))).toEqual(["issue.copyNumber"]);
    expect(commands(press("Backspace", { metaKey: true }))).toEqual(["task.delete"]);
    expect(commands(press("KeyZ", { metaKey: true }))).toEqual(["undo"]);
    expect(commands(press("KeyZ", { metaKey: true, shiftKey: true }))).toEqual(["redo"]);
    expect(commands(press("KeyS", { metaKey: true, ctrlKey: true }))).toEqual(["sidebar.toggle"]);
    expect(commands(press("KeyS", { metaKey: true, altKey: true }))).toEqual(["sidebar.collapse"]);
  });

  it("⌘↩ is two commands: the caller picks by what is focused", () => {
    expect(commands(press("Enter", { metaKey: true })).sort()).toEqual(["issue.openTab", "task.complete"]);
  });

  it("is exact about modifiers", () => {
    expect(commands(press("KeyC", { metaKey: true }))).toEqual([]);
    expect(commands(press("KeyO", { metaKey: true, shiftKey: true, altKey: true }))).toEqual([]);
    expect(commands(press("KeyT"))).toEqual([]);
    // ⌃T is not ⌘T on a Mac.
    expect(commands(press("KeyT", { ctrlKey: true }))).toEqual([]);
  });

  it("uses Ctrl off the Mac, where ⌃⌘S does not exist", () => {
    expect(commands(press("KeyT", { ctrlKey: true }), false)).toEqual(["tab.new"]);
    expect(commands(press("KeyT", { metaKey: true }), false)).toEqual([]);
    expect(commands(press("KeyS", { metaKey: true, ctrlKey: true }), false)).toEqual([]);
  });

  it("never answers a shortcut the menu bar or a list row owns", () => {
    // ⌘N is the menu's (it works with the window hidden); A and ↩ are a focused row's.
    expect(commands(press("KeyN", { metaKey: true }))).toEqual([]);
    expect(commands(press("Comma", { metaKey: true }))).toEqual([]);
    expect(commands(press("KeyA"))).toEqual([]);
    expect(commands(press("Enter"))).toEqual([]);
  });

  it("every page shortcut of the table is reachable from the keyboard", () => {
    for (const s of SHORTCUTS.filter((x) => x.owner === "page")) {
      const parts = s.accelerator.split("+");
      const key = parts.pop()!;
      const code = /^[A-Z]$/.test(key) ? `Key${key}` : ({ Enter: "Enter", Backspace: "Backspace", "[": "BracketLeft", "]": "BracketRight" } as Record<string, string>)[key]!;
      const e = press(code, { metaKey: parts.includes("CmdOrCtrl") || parts.includes("Cmd"), ctrlKey: parts.includes("Ctrl"), altKey: parts.includes("Alt"), shiftKey: parts.includes("Shift") });
      expect(commands(e), s.accelerator).toContain(s.command);
    }
  });

  it("⌘Z, ⌘↩ and ⌘⌫ are the text field's while typing; the rest work there too", () => {
    for (const c of ["undo", "redo", "task.complete", "task.delete", "issue.openTab"] as const) expect(yieldsToTextField(c), c).toBe(true);
    for (const c of ["find", "tab.new", "issue.github", "sidebar.toggle"] as const) expect(yieldsToTextField(c), c).toBe(false);
  });
});

describe("acceleratorText", () => {
  it("a Mac menu's glyphs, modifiers in the order every Mac menu uses", () => {
    expect(acceleratorText("CmdOrCtrl+Shift+O", true)).toBe("⇧⌘O");
    expect(acceleratorText("CmdOrCtrl+Alt+C", true)).toBe("⌥⌘C");
    expect(acceleratorText("Ctrl+Cmd+S", true)).toBe("⌃⌘S");
    expect(acceleratorText("CmdOrCtrl+Enter", true)).toBe("⌘↩");
    expect(acceleratorText("CmdOrCtrl+Backspace", true)).toBe("⌘⌫");
    expect(acceleratorText("A", true)).toBe("A");
  });

  it("words elsewhere, Ctrl first", () => {
    expect(acceleratorText("CmdOrCtrl+Shift+O", false)).toBe("Ctrl+Shift+O");
    expect(acceleratorText("CmdOrCtrl+Enter", false)).toBe("Ctrl+Enter");
    expect(acceleratorText("A", false)).toBe("A");
  });
});

describe("goPath", () => {
  it("leads every Go item somewhere", () => {
    for (const p of GO_PAGES) expect(goPath(p.id, "e0000023"), p.id).toMatch(/^\//);
    expect(goPath("today", null)).toBe("/tasks/today");
    expect(goPath("inbox", null)).toBe("/tasks");
    expect(goPath("current", "e0000023")).toBe("/releases/e0000023");
    expect(goPath("current", null)).toBeNull();
  });
});

describe("scheduleDay", () => {
  it("Today, Tomorrow, and the coming Monday for Next Week", () => {
    // 2026-12-02 is a Wednesday.
    expect(scheduleDay("today", "2026-12-02")).toBe("2026-12-02");
    expect(scheduleDay("tomorrow", "2026-12-02")).toBe("2026-12-03");
    expect(scheduleDay("next-week", "2026-12-02")).toBe("2026-12-07");
    // On a Monday, next week is the Monday after; on a Sunday, tomorrow.
    expect(scheduleDay("next-week", "2026-12-07")).toBe("2026-12-14");
    expect(scheduleDay("next-week", "2026-12-06")).toBe("2026-12-07");
    expect(scheduleDay("pick", "2026-12-02")).toBeNull();
  });
});
