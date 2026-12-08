// What the page may tell the menu bar (desktop/menu-state.ts): main builds a native menu from it, so it is checked first.
import { describe, expect, it } from "vitest";
import { DEFAULT_MENU_STATE, isMenuCommand, parseCommandArg, parseMenuState, SHORTCUTS, MENU_COMMANDS } from "@/desktop/menu-state";

describe("parseMenuState", () => {
  it("anything that is not a state is the default: nothing focused, nothing writes", () => {
    for (const raw of [null, undefined, 3, "x", []]) expect(parseMenuState(raw)).toEqual(DEFAULT_MENU_STATE);
    expect(DEFAULT_MENU_STATE.writes).toBe(false);
    expect(DEFAULT_MENU_STATE.issue).toBeNull();
  });

  it("keeps a well-formed state", () => {
    const state = {
      tasksOnly: false,
      writes: true,
      editing: false,
      issue: { count: 3, watched: true, open: false },
      task: { done: true },
      tabs: { count: 4, canReopen: true },
      sidebarShown: false,
      sidebarCollapsed: true,
      appearance: "dark" as const,
      undo: "Complete Task",
      redo: null,
      currentRelease: true,
      sprints: true,
      ai: true,
      priorities: [{ id: "p1", name: "High" }],
      statuses: [{ id: "s1", name: "To do" }],
      projects: [{ id: "x", name: "Errands" }],
    };
    expect(parseMenuState(state)).toEqual(state);
  });

  it("a wrong field falls back to its greyed value", () => {
    const s = parseMenuState({ writes: "yes", issue: "102", task: 1, tabs: { count: -2, canReopen: 1 }, appearance: "sepia", undo: 7, priorities: "all" });
    expect(s).toMatchObject({ writes: false, issue: null, task: null, tabs: { count: 1, canReopen: false }, appearance: "system", undo: null, priorities: [] });
  });

  it("a label is one short line of text", () => {
    const s = parseMenuState({ undo: `Move\n “${"x".repeat(200)}”\u0007`, statuses: [{ id: "a", name: "  In\tprogress  " }, { id: "", name: "No id" }, { id: "b", name: "" }, { id: 4, name: "Number id" }, null] });
    expect(s.undo).toHaveLength(60);
    expect(s.undo).toMatch(/^Move “x+…$/);
    expect(s.statuses).toEqual([{ id: "a", name: "In progress" }]);
  });

  it("takes at most 40 options", () => {
    expect(parseMenuState({ projects: Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}` })) }).projects).toHaveLength(40);
  });
});

describe("commands", () => {
  it("only a listed command is one", () => {
    expect(isMenuCommand("task.new")).toBe(true);
    expect(isMenuCommand("shell.exec")).toBe(false);
    expect(isMenuCommand(null)).toBe(false);
  });

  it("an argument is a short string or nothing", () => {
    expect(parseCommandArg("p1")).toBe("p1");
    expect(parseCommandArg("")).toBeUndefined();
    expect(parseCommandArg("x".repeat(201))).toBeUndefined();
    expect(parseCommandArg({ id: 1 })).toBeUndefined();
  });

  it("every shortcut names a real command, and no two page shortcuts of one surface share keys", () => {
    for (const s of SHORTCUTS) expect(MENU_COMMANDS, s.command).toContain(s.command);
    const seen = new Map<string, string>();
    for (const s of SHORTCUTS.filter((x) => x.owner !== "list")) {
      // ⌘↩ is Complete on a task and Open in New Tab on an issue: the page picks by what is focused.
      const surface = s.command.startsWith("task.") && s.command !== "task.new" ? "task" : s.command.startsWith("issue.") && s.command !== "issue.new" ? "issue" : "app";
      const key = `${s.accelerator}`;
      const other = seen.get(key);
      if (other) expect([other, surface].sort(), key).toEqual(["issue", "task"]);
      seen.set(key, surface);
    }
  });
});
