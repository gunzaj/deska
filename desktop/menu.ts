// The menu bar (DESIGN-PASS-2 §5.2). Pure: this builds the template and main.ts
// hands it to Electron, so a test can read every menu without an app running.
//
// The rules it keeps: every command the app has is in a menu; an item that does
// not apply right now is greyed, never hidden; labels are Title Case, with an
// ellipsis when the item opens a dialog; and a shortcut the page answers itself
// is shown but not registered (desktop/menu-state.ts says who answers which).
import type { MenuItemConstructorOptions } from "electron";
import { GO_PAGES, shortcutFor, TASK_SCHEDULES, type Appearance, type MenuCommand, type MenuOption, type MenuState } from "./menu-state";

type Item = MenuItemConstructorOptions;

export type MenuDeps = {
  appName: string;
  /** A packaged build is what users run: it has no Reload and no Developer Tools. */
  isPackaged: boolean;
  /** What the page last said applies (focus, selection, the write gate). */
  state: MenuState;
  /** The global quick-add shortcut as an Electron accelerator; "" when none is set or another app holds it. */
  quickAddShortcut: string;
  /**
   * The Quick Add panel has the keyboard. On a Mac the panel's key presses
   * still reach this menu: an "a" typed there ran Assign… in the main window
   * and brought it forward. So no item that acts on the main window has a key
   * then (picking one with the pointer still works), and Edit is the field's own.
   */
  panel?: boolean;
  showAbout: () => void;
  /** Check for Updates… (DESIGN-PASS-2 §11): main asks GitHub and shows the answer. */
  checkForUpdates: () => void;
  /** Back (-1) or Forward (1) in the active tab. */
  historyStep: (dir: 1 | -1) => void;
  /** Ask the page to run a command (the window is shown first when it was hidden). */
  run: (command: MenuCommand, arg?: string) => void;
  /** The floating quick-add window. */
  quickAdd: () => void;
  /** Show the main window (Window › Deska, ⌘0). */
  showWindow: () => void;
  /** Open the folder the backups are in. */
  showBackups: () => void;
  /** Help's three links: the user guide, the release notes, a new problem report. */
  openHelp: (page: "guide" | "releases" | "report") => void;
};

const SEP: Item = { type: "separator" };

/**
 * Reload throws away an unsaved draft without asking, and Developer Tools is
 * not a user feature: both exist only while developing Deska.
 */
function devItems(isPackaged: boolean): Item[] {
  return isPackaged ? [] : [SEP, { role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }];
}

export function menuTemplate(d: MenuDeps): Item[] {
  const s = d.state;
  /** An item that asks the page to run a command, with the shortcut the table gives it. */
  const item = (label: string, command: MenuCommand, opts: { arg?: string; enabled?: boolean; key?: string | false } & Pick<Item, "type" | "checked"> = {}): Item => {
    const shortcut = opts.key === false || d.panel ? undefined : shortcutFor(command, opts.key ?? opts.arg);
    return {
      label,
      id: opts.arg ? `${command}:${opts.arg}` : command,
      enabled: opts.enabled ?? true,
      ...(opts.type ? { type: opts.type, checked: opts.checked ?? false } : {}),
      ...(shortcut ? { accelerator: shortcut.accelerator, registerAccelerator: shortcut.owner === "menu" } : {}),
      click: () => d.run(command, opts.arg),
    };
  };
  /** A submenu of named options; with none to offer it is one greyed line, not an empty flyout. */
  const choices = (label: string, command: MenuCommand, list: readonly MenuOption[], enabled: boolean): Item => ({
    label,
    id: command,
    enabled: enabled && list.length > 0,
    submenu: list.map((o) => item(o.name, command, { arg: o.id, enabled, key: false })),
  });

  const issues = !s.tasksOnly;
  const onIssue = issues && s.issue != null;
  /** Items that write to GitHub follow the write gate (SPEC §3.4). */
  const canWrite = onIssue && s.writes;
  /** One issue, not a selection: what opens it, closes it or asks about it. */
  const onOne = onIssue && s.issue!.count === 1;
  const onTask = s.task != null;
  const appearance = (value: Appearance, label: string): Item => item(label, "appearance.set", { arg: value, type: "radio", checked: s.appearance === value, key: false });

  return [
    {
      label: d.appName,
      submenu: [
        { label: `About ${d.appName}`, click: d.showAbout },
        { label: "Check for Updates…", id: "updates.check", click: d.checkForUpdates },
        SEP,
        item("Settings…", "settings.open"),
        SEP,
        { role: "services" },
        SEP,
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        SEP,
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        item("New Task", "task.new"),
        item("New Issue…", "issue.new", { enabled: issues && s.writes }),
        { label: "Quick Add Task…", id: "quick-add", click: d.quickAdd, ...(d.quickAddShortcut ? { accelerator: d.quickAddShortcut, registerAccelerator: false } : {}) },
        SEP,
        item("New Tab", "tab.new"),
        item("Close Tab", "tab.close"),
        item("Reopen Closed Tab", "tab.reopen", { enabled: s.tabs.canReopen }),
        SEP,
        item("Export…", "data.export"),
        item("Import…", "data.import"),
        SEP,
        { label: "Show Backups in Finder", id: "backups", click: d.showBackups },
      ],
    },
    {
      label: "Edit",
      submenu: [
        // In a text field Undo is the field's own. Elsewhere it names what it will undo.
        ...(s.editing || d.panel
          ? [{ role: "undo" } satisfies Item, { role: "redo" } satisfies Item]
          : [item(s.undo ? `Undo ${s.undo}` : "Undo", "undo", { enabled: s.undo != null }), item(s.redo ? `Redo ${s.redo}` : "Redo", "redo", { enabled: s.redo != null })]),
        SEP,
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
        SEP,
        item("Copy Link to This Page", "page.copyLink"),
        SEP,
        item("Find", "find"),
        item("Find in Deska…", "palette.open"),
        SEP,
        { label: "Spelling and Grammar", submenu: [{ role: "toggleSpellChecker" }] },
        { label: "Substitutions", submenu: [{ role: "showSubstitutions" }, SEP, { role: "toggleSmartQuotes" }, { role: "toggleSmartDashes" }, { role: "toggleTextReplacement" }] },
        { label: "Speech", submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] },
      ],
    },
    {
      label: "View",
      submenu: [
        item(s.sidebarShown ? "Hide Sidebar" : "Show Sidebar", "sidebar.toggle"),
        // A hidden sidebar comes back as the rail, so the item still says what it will do.
        item(s.sidebarShown && s.sidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar to Icons", "sidebar.collapse"),
        item("Customize Sidebar…", "sidebar.customize"),
        SEP,
        { label: "Appearance", submenu: [appearance("system", "System"), appearance("light", "Light"), appearance("dark", "Dark")] },
        SEP,
        { role: "togglefullscreen" },
        ...devItems(d.isPackaged),
      ],
    },
    {
      label: "Go",
      submenu: [
        { label: "Back", id: "back", ...(d.panel ? {} : { accelerator: "CmdOrCtrl+[" }), click: () => d.historyStep(-1) },
        { label: "Forward", id: "forward", ...(d.panel ? {} : { accelerator: "CmdOrCtrl+]" }), click: () => d.historyStep(1) },
        SEP,
        // No shortcuts here: the G-sequences stay in the page, and a menu cannot show a two-key sequence.
        ...GO_PAGES.flatMap((p): Item[] => [
          ...(p.id === "my" ? [SEP] : []),
          item(p.label, "go", { arg: p.id, key: false, enabled: (!p.issues || issues) && (p.id !== "current" || s.currentRelease) }),
        ]),
        SEP,
        item("Previous Tab", "tab.prev", { enabled: s.tabs.count > 1 }),
        item("Next Tab", "tab.next", { enabled: s.tabs.count > 1 }),
      ],
    },
    {
      label: "Issue",
      submenu: [
        item("Open", "issue.open", { enabled: onOne }),
        item("Open in New Tab", "issue.openTab", { enabled: onIssue }),
        item("Open on GitHub", "issue.github", { enabled: onIssue }),
        SEP,
        item("Add to Tasks", "issue.addTask", { enabled: onIssue }),
        item("Assign…", "issue.assign", { enabled: canWrite }),
        choices("Set Priority", "issue.priority", s.priorities, canWrite),
        choices("Set Status", "issue.status", s.statuses, canWrite),
        item("Move to Sprint…", "issue.sprint", { enabled: canWrite && s.sprints }),
        SEP,
        // Two addresses (DESIGN-PASS-2 §10): one that opens Deska again, one for everybody else.
        item("Copy Deska Link", "issue.copyDeskaLink", { enabled: onIssue }),
        item("Copy GitHub Link", "issue.copyLink", { enabled: onIssue }),
        item("Copy Number", "issue.copyNumber", { enabled: onIssue }),
        item(s.issue?.watched ? "Stop Watching" : "Watch", "issue.watch", { enabled: onIssue }),
        SEP,
        item(s.issue && !s.issue.open ? "Reopen Issue…" : "Close Issue…", "issue.close", { enabled: canWrite && onOne }),
        item("Suggest Labels and Priority", "issue.suggest", { enabled: onOne && s.ai }),
      ],
    },
    {
      label: "Task",
      submenu: [
        item(s.task?.done ? "Mark as Not Done" : "Complete", "task.complete", { enabled: onTask }),
        item("Edit", "task.edit", { enabled: onTask }),
        { label: "Schedule", id: "task.schedule", enabled: onTask, submenu: TASK_SCHEDULES.map((t) => item(t.label, "task.schedule", { arg: t.id, enabled: onTask, key: false })) },
        choices("Move to Project", "task.project", s.projects, onTask),
        SEP,
        item("Copy Link", "task.copyLink", { enabled: onTask }),
        SEP,
        item("Delete", "task.delete", { enabled: onTask }),
      ],
    },
    {
      label: "Window",
      role: "window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, SEP, { label: d.appName, id: "show-window", accelerator: "CmdOrCtrl+0", click: d.showWindow }, SEP, { role: "front" }],
    },
    {
      label: "Help",
      role: "help",
      submenu: [
        { label: `${d.appName} Help`, id: "help.guide", click: () => d.openHelp("guide") },
        item("Keyboard Shortcuts", "help.shortcuts"),
        { label: "Release Notes", id: "help.releases", click: () => d.openHelp("releases") },
        SEP,
        { label: "Report a Problem…", id: "help.report", click: () => d.openHelp("report") },
      ],
    },
  ];
}

/** Every role in a template, submenus included: what the tests look for. */
export function rolesIn(items: Item[]): string[] {
  return items.flatMap((i) => [...(i.role ? [String(i.role)] : []), ...(Array.isArray(i.submenu) ? rolesIn(i.submenu) : [])]);
}

/** Every item with an id, submenus included, by id. */
export function itemsById(items: Item[], out = new Map<string, Item>()): Map<string, Item> {
  for (const i of items) {
    if (i.id) out.set(i.id, i);
    if (Array.isArray(i.submenu)) itemsById(i.submenu, out);
  }
  return out;
}
