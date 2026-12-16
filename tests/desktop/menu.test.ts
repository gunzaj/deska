// The menu bar's template (desktop/menu.ts), read without an app running.
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import { itemsById, menuTemplate, rolesIn, type MenuDeps } from "@/desktop/menu";
import { DEFAULT_MENU_STATE, GO_PAGES, MENU_COMMANDS, ROW_ONLY_COMMANDS, SHORTCUTS, type MenuState } from "@/desktop/menu-state";

const deps = (over: Partial<MenuDeps> = {}): MenuDeps => ({
  appName: "Deska",
  isPackaged: true,
  state: DEFAULT_MENU_STATE,
  quickAddShortcut: "Control+Alt+Space",
  showAbout: () => {},
  checkForUpdates: () => {},
  historyStep: () => {},
  run: () => {},
  quickAdd: () => {},
  showWindow: () => {},
  showBackups: () => {},
  openHelp: () => {},
  ...over,
});
const withState = (state: Partial<MenuState>, over: Partial<MenuDeps> = {}) => menuTemplate(deps({ state: { ...DEFAULT_MENU_STATE, ...state }, ...over }));
const item = (template: MenuItemConstructorOptions[], id: string) => {
  const found = itemsById(template).get(id);
  if (!found) throw new Error(`no menu item "${id}"`);
  return found;
};
/** The labels of one menu, separators as "―", a role without a label by its role. */
const labels = (template: MenuItemConstructorOptions[], menu: string) =>
  (template.find((m) => m.label === menu)!.submenu as MenuItemConstructorOptions[]).map((i) => (i.type === "separator" ? "―" : (i.label ?? String(i.role))));

const DEV_ROLES = ["reload", "forceReload", "toggleDevTools"];
const ISSUE = { count: 1, watched: false, open: true };
const OPTIONS = { priorities: [{ id: "p1", name: "High" }], statuses: [{ id: "s1", name: "To do" }], projects: [{ id: "pr1", name: "Errands" }] };

describe("the menu bar", () => {
  it("has every menu, in the Mac's order", () => {
    expect(menuTemplate(deps()).map((m) => m.label)).toEqual(["Deska", "File", "Edit", "View", "Go", "Issue", "Task", "Window", "Help"]);
  });

  it("lists each menu's items in Title Case, with an ellipsis where a dialog opens", () => {
    const t = menuTemplate(deps());
    expect(labels(t, "Deska")).toEqual(["About Deska", "Check for Updates…", "―", "Settings…", "―", "services", "―", "hide", "hideOthers", "unhide", "―", "quit"]);
    expect(labels(t, "File")).toEqual(["New Task", "New Issue…", "Quick Add Task…", "―", "New Tab", "Close Tab", "Reopen Closed Tab", "―", "Export…", "Import…", "―", "Show Backups in Finder"]);
    expect(labels(t, "Edit")).toEqual(["Undo", "Redo", "―", "cut", "copy", "paste", "pasteAndMatchStyle", "delete", "selectAll", "―", "Copy Link to This Page", "―", "Find", "Find in Deska…", "―", "Spelling and Grammar", "Substitutions", "Speech"]);
    expect(labels(t, "View")).toEqual(["Hide Sidebar", "Collapse Sidebar to Icons", "Customize Sidebar…", "―", "Appearance", "―", "togglefullscreen"]);
    expect(labels(t, "Go")).toEqual(["Back", "Forward", "―", "Home", "Today", "Inbox", "Upcoming", "―", "My Issues", "Triage", "Backlog", "Board", "Current Release", "Epics", "Views", "Insights", "―", "Previous Tab", "Next Tab"]);
    expect(labels(t, "Issue")).toEqual(["Open", "Open in New Tab", "Open on GitHub", "―", "Add to Tasks", "Assign…", "Set Priority", "Set Status", "Move to Sprint…", "―", "Copy Deska Link", "Copy GitHub Link", "Copy Number", "Watch", "―", "Close Issue…", "Suggest Labels and Priority"]);
    expect(labels(t, "Task")).toEqual(["Complete", "Edit", "Schedule", "Move to Project", "―", "Copy Link", "―", "Delete"]);
    expect(labels(t, "Window")).toEqual(["minimize", "zoom", "―", "Deska", "―", "front"]);
    expect(labels(t, "Help")).toEqual(["Deska Help", "Keyboard Shortcuts", "Release Notes", "―", "Report a Problem…"]);
  });

  it("every command the page can run is in a menu, and every Go page", () => {
    const ids = [...itemsById(withState({ issue: ISSUE, task: { done: false }, ...OPTIONS })).keys()];
    // All but the ones that are about the thing under the pointer, which its right-click menu has (DP3).
    for (const command of MENU_COMMANDS) expect(ids.some((id) => id === command || id.startsWith(`${command}:`)), command).toBe(!ROW_ONLY_COMMANDS.includes(command));
    for (const page of GO_PAGES) expect(ids, page.id).toContain(`go:${page.id}`);
  });

  it("a packaged build has no Reload and no Developer Tools", () => {
    const roles = rolesIn(menuTemplate(deps({ isPackaged: true })));
    for (const role of DEV_ROLES) expect(roles, role).not.toContain(role);
    // The whole View menu is built by hand: the stock one would bring them back.
    expect(roles).not.toContain("viewMenu");
    expect(roles).toContain("togglefullscreen");
  });

  it("a development build keeps them", () => {
    const roles = rolesIn(menuTemplate(deps({ isPackaged: false })));
    for (const role of DEV_ROLES) expect(roles, role).toContain(role);
  });

  it("an item that does not apply is greyed, never hidden: the Issue menu without an issue", () => {
    const none = withState({ issue: null, writes: true, ai: true, sprints: true, ...OPTIONS });
    const one = withState({ issue: ISSUE, writes: true, ai: true, sprints: true, ...OPTIONS });
    expect(labels(none, "Issue")).toEqual(labels(one, "Issue"));
    for (const id of ["issue.open", "issue.openTab", "issue.github", "issue.addTask", "issue.assign", "issue.priority", "issue.status", "issue.sprint", "issue.copyDeskaLink", "issue.copyLink", "issue.copyNumber", "issue.watch", "issue.close", "issue.suggest"]) {
      expect(item(none, id).enabled, id).toBe(false);
      expect(item(one, id).enabled, id).toBe(true);
    }
  });

  it("a selection greys what acts on one issue; a project without a Sprint field greys Move to Sprint", () => {
    const many = withState({ issue: { count: 3, watched: false, open: true }, writes: true, ai: true, sprints: true, ...OPTIONS });
    for (const id of ["issue.open", "issue.close", "issue.suggest"]) expect(item(many, id).enabled, id).toBe(false);
    for (const id of ["issue.openTab", "issue.addTask", "issue.assign", "issue.priority", "issue.sprint", "issue.copyDeskaLink", "issue.copyLink", "issue.watch"]) expect(item(many, id).enabled, id).toBe(true);
    expect(item(withState({ issue: ISSUE, writes: true, sprints: false }), "issue.sprint").enabled).toBe(false);
  });

  it("items that write to GitHub follow the write gate", () => {
    const off = withState({ issue: ISSUE, writes: false, sprints: true, ...OPTIONS });
    for (const id of ["issue.assign", "issue.priority", "issue.status", "issue.sprint", "issue.close", "issue.new"]) expect(item(off, id).enabled, id).toBe(false);
    // Reading, copying, watching and local tasks do not write to GitHub.
    for (const id of ["issue.open", "issue.github", "issue.addTask", "issue.copyDeskaLink", "issue.copyLink", "issue.watch"]) expect(item(off, id).enabled, id).toBe(true);
    expect(item(withState({ issue: ISSUE, writes: true }), "issue.new").enabled).toBe(true);
  });

  it("tasks-only mode greys the Issue menu and the issue pages of Go", () => {
    const t = withState({ tasksOnly: true, issue: ISSUE, writes: true, currentRelease: true });
    expect(item(t, "issue.open").enabled).toBe(false);
    expect(item(t, "issue.new").enabled).toBe(false);
    expect(item(t, "go:triage").enabled).toBe(false);
    expect(item(t, "go:today").enabled).toBe(true);
    expect(item(withState({ currentRelease: false }), "go:current").enabled).toBe(false);
    expect(item(withState({ currentRelease: true }), "go:current").enabled).toBe(true);
  });

  it("the Task menu needs a task, and names what Complete will do", () => {
    const none = withState({ task: null, ...OPTIONS });
    for (const id of ["task.complete", "task.edit", "task.schedule", "task.project", "task.delete"]) expect(item(none, id).enabled, id).toBe(false);
    const open = withState({ task: { done: false }, ...OPTIONS });
    for (const id of ["task.complete", "task.edit", "task.schedule", "task.project", "task.delete"]) expect(item(open, id).enabled, id).toBe(true);
    expect(item(open, "task.complete").label).toBe("Complete");
    expect(item(withState({ task: { done: true } }), "task.complete").label).toBe("Mark as Not Done");
    expect((item(open, "task.schedule").submenu as MenuItemConstructorOptions[]).map((i) => i.label)).toEqual(["Today", "Tomorrow", "Next Week", "Pick Date…"]);
    expect((item(open, "task.project").submenu as MenuItemConstructorOptions[]).map((i) => i.label)).toEqual(["Errands"]);
  });

  it("a shortcut the page answers is shown but not registered; only the app-level ones are", () => {
    const t = withState({ issue: ISSUE, task: { done: false }, writes: true });
    // Single keys: typing "a" in a field must type an "a".
    for (const id of ["issue.assign", "issue.open", "task.edit", "help.shortcuts"]) {
      expect(item(t, id).accelerator, id).toBeTruthy();
      expect(item(t, id).registerAccelerator, id).toBe(false);
    }
    // ⌘↩ and ⌘⌫ belong to the text field being typed in.
    for (const id of ["task.complete", "task.delete", "issue.openTab", "undo", "tab.close"]) expect(item(t, id).registerAccelerator, id).toBe(false);
    // These work with the window hidden.
    for (const id of ["task.new", "issue.new", "settings.open"]) expect(item(t, id).registerAccelerator, id).toBe(true);
    expect(item(t, "task.new").accelerator).toBe("CmdOrCtrl+N");
    expect(item(t, "issue.new").accelerator).toBe("Shift+CmdOrCtrl+N");
    expect(item(t, "show-window").accelerator).toBe("CmdOrCtrl+0");
    // Go pages carry none: the G-sequences stay in the page.
    for (const page of GO_PAGES) expect(item(t, `go:${page.id}`).accelerator, page.id).toBeUndefined();
    // Every row of the table is on an item.
    for (const s of SHORTCUTS) expect(item(t, s.arg ? `${s.command}:${s.arg}` : s.command).accelerator, s.command).toBe(s.accelerator);
  });

  it("while the Quick Add panel has the keyboard, no key runs anything in the main window", () => {
    // On a Mac the panel's keys reach the menu bar: an "a" typed there ran Assign… and brought the main window up.
    const run = vi.fn();
    const t = withState({ issue: ISSUE, task: { done: false }, writes: true, undo: "Complete Task" }, { panel: true, run });
    const byId = itemsById(t);
    for (const s of SHORTCUTS) expect(byId.get(s.arg ? `${s.command}:${s.arg}` : s.command)?.accelerator, s.command).toBeUndefined();
    for (const id of ["back", "forward"]) expect(item(t, id).accelerator, id).toBeUndefined();
    // ⌘Z undoes the typing in the panel, not the last thing done in the main window.
    expect(itemsById(t).has("undo")).toBe(false);
    expect(rolesIn(t)).toEqual(expect.arrayContaining(["undo", "redo", "cut", "copy", "paste", "selectAll"]));
    // The items are all still there for the pointer, and the app's own keys stay.
    (item(t, "issue.assign").click as () => void)();
    expect(run).toHaveBeenCalledWith("issue.assign", undefined);
    expect(item(t, "show-window").accelerator).toBe("CmdOrCtrl+0");
    expect(item(t, "quick-add").accelerator).toBe("Control+Alt+Space");
  });

  it("Undo names what it will undo, and is the text field's own while typing", () => {
    expect(item(withState({ undo: null }), "undo")).toMatchObject({ label: "Undo", enabled: false });
    expect(item(withState({ undo: "Complete Task" }), "undo")).toMatchObject({ label: "Undo Complete Task", enabled: true });
    expect(item(withState({ redo: "Move to Sprint 23" }), "redo")).toMatchObject({ label: "Redo Move to Sprint 23", enabled: true });
    const typing = withState({ editing: true, undo: "Complete Task" });
    expect(itemsById(typing).has("undo")).toBe(false);
    expect(rolesIn(typing)).toEqual(expect.arrayContaining(["undo", "redo"]));
    expect(rolesIn(withState({ editing: false }))).not.toContain("undo");
  });

  it("View follows the window: the sidebar's label and the appearance that is on", () => {
    expect(item(withState({ sidebarShown: true }), "sidebar.toggle").label).toBe("Hide Sidebar");
    expect(item(withState({ sidebarShown: false }), "sidebar.toggle").label).toBe("Show Sidebar");
    // Full or icons only (⌥⌘S). A hidden sidebar comes back as the rail, so the item says Collapse then too.
    expect(item(withState({ sidebarCollapsed: false }), "sidebar.collapse").label).toBe("Collapse Sidebar to Icons");
    expect(item(withState({ sidebarCollapsed: true }), "sidebar.collapse").label).toBe("Expand Sidebar");
    expect(item(withState({ sidebarShown: false, sidebarCollapsed: true }), "sidebar.collapse").label).toBe("Collapse Sidebar to Icons");
    expect(item(withState({}), "sidebar.collapse").accelerator).toBe("Alt+CmdOrCtrl+S");
    const t = withState({ appearance: "dark" });
    expect(["system", "light", "dark"].map((a) => [item(t, `appearance.set:${a}`).type, item(t, `appearance.set:${a}`).checked])).toEqual([["radio", false], ["radio", false], ["radio", true]]);
  });

  it("the Issue menu says Stop Watching and Reopen when that is what it would do", () => {
    const t = withState({ issue: { count: 1, watched: true, open: false }, writes: true });
    expect(item(t, "issue.watch").label).toBe("Stop Watching");
    expect(item(t, "issue.close").label).toBe("Reopen Issue…");
  });

  it("Quick Add shows the global shortcut, or none when there is none", () => {
    expect(item(menuTemplate(deps({ quickAddShortcut: "Control+Alt+Space" })), "quick-add")).toMatchObject({ accelerator: "Control+Alt+Space", registerAccelerator: false });
    expect(item(menuTemplate(deps({ quickAddShortcut: "" })), "quick-add").accelerator).toBeUndefined();
  });

  it("a click sends the command and its argument", () => {
    const run = vi.fn();
    const quickAdd = vi.fn();
    const openHelp = vi.fn();
    const t = withState({ issue: ISSUE, task: { done: false }, writes: true, ...OPTIONS }, { run, quickAdd, openHelp });
    const click = (id: string) => (item(t, id).click as () => void)();
    click("task.new");
    click("go:triage");
    click("issue.priority:p1");
    click("task.schedule:tomorrow");
    click("appearance.set:light");
    expect(run.mock.calls).toEqual([["task.new", undefined], ["go", "triage"], ["issue.priority", "p1"], ["task.schedule", "tomorrow"], ["appearance.set", "light"]]);
    click("quick-add");
    expect(quickAdd).toHaveBeenCalledTimes(1);
    click("help.report");
    expect(openHelp).toHaveBeenCalledWith("report");
  });
});
