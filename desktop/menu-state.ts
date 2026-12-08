// What the menu bar and the page say to each other (DESIGN-PASS-2 §5.2).
// The page pushes a `MenuState` whenever focus or selection changes; a menu
// item sends a `MenuCommand` back. Pure and shared: main, the preload types and
// the renderer all import it, and nothing here imports Electron.

/**
 * Everything a menu item can ask the page to do: the menu bar's commands, then
 * the ones only a right-click menu has (desktop/row-menus.ts). Main validates
 * against this list before sending.
 */
export const MENU_COMMANDS = [
  // File
  "task.new",
  "issue.new",
  "tab.new",
  "tab.close",
  "tab.reopen",
  "data.export",
  "data.import",
  // Edit
  "undo",
  "redo",
  "find",
  "palette.open",
  "page.copyLink",
  // Deska
  "settings.open",
  // View
  "sidebar.toggle",
  "sidebar.collapse",
  "sidebar.customize",
  "appearance.set",
  // Go
  "go",
  "tab.prev",
  "tab.next",
  // Issue
  "issue.open",
  "issue.openTab",
  "issue.github",
  "issue.addTask",
  "issue.assign",
  "issue.priority",
  "issue.status",
  "issue.sprint",
  "issue.copyDeskaLink",
  "issue.copyLink",
  "issue.copyNumber",
  "issue.watch",
  "issue.close",
  "issue.suggest",
  // Task
  "task.complete",
  "task.edit",
  "task.schedule",
  "task.project",
  "task.copyLink",
  "task.delete",
  // Help
  "help.shortcuts",
  // Right-click menus only (ROW_ONLY_COMMANDS)
  "issue.move",
  "task.copy",
  "page.openTab",
  "sidebar.favorite",
  "sidebar.hide",
  "project.rename",
  "project.addSection",
] as const;
export type MenuCommand = (typeof MENU_COMMANDS)[number];
/**
 * Commands that are not in the menu bar, because they are about the thing under
 * the pointer: a sidebar item, a board card's column. A task's Copy is the menu
 * bar's Edit › Copy. Every other command is in a menu (the tests hold both to it).
 */
export const ROW_ONLY_COMMANDS: readonly MenuCommand[] = ["issue.move", "task.copy", "page.openTab", "sidebar.favorite", "sidebar.hide", "project.rename", "project.addSection"];
export const isMenuCommand = (v: unknown): v is MenuCommand => typeof v === "string" && (MENU_COMMANDS as readonly string[]).includes(v);

/** The pages of the Go menu, in menu order. `issues: true` = hidden data in tasks-only mode, so the item is greyed there. */
export const GO_PAGES = [
  { id: "home", label: "Home", issues: false },
  { id: "today", label: "Today", issues: false },
  { id: "inbox", label: "Inbox", issues: false },
  { id: "upcoming", label: "Upcoming", issues: false },
  { id: "my", label: "My Issues", issues: true },
  { id: "triage", label: "Triage", issues: true },
  { id: "backlog", label: "Backlog", issues: true },
  { id: "board", label: "Board", issues: true },
  { id: "current", label: "Current Release", issues: true },
  { id: "epics", label: "Epics", issues: true },
  { id: "views", label: "Views", issues: true },
  { id: "insights", label: "Insights", issues: true },
] as const;
export type GoPage = (typeof GO_PAGES)[number]["id"];

export const APPEARANCES = ["system", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];

export const TASK_SCHEDULES = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "next-week", label: "Next Week" },
  { id: "pick", label: "Pick Date…" },
] as const;
export type TaskSchedule = (typeof TASK_SCHEDULES)[number]["id"];

/** A named choice in a submenu (a Priority or Status option, a task project). */
export type MenuOption = { id: string; name: string };

/**
 * What applies in the window right now. Everything a menu item's enabled,
 * checked or label depends on, and nothing else: no issue titles, no task text.
 */
export type MenuState = {
  /** Tasks-only mode (no GitHub project): the Issue menu and the issue pages are greyed. */
  tasksOnly: boolean;
  /** The write gate (SPEC §3.4): false greys every item that writes to GitHub. */
  writes: boolean;
  /** Focus is in a text field: Undo and Redo are then the field's own. */
  editing: boolean;
  /** The issue the Issue menu acts on: the focused row, the selection, or the open issue. Null greys the menu. */
  issue: { count: number; watched: boolean; open: boolean } | null;
  /** The task the Task menu acts on. Null greys its items. */
  task: { done: boolean } | null;
  /** Tabs: Close Tab hides the window when one is left; Reopen needs a closed one. */
  tabs: { count: number; canReopen: boolean };
  sidebarShown: boolean;
  /** The sidebar is the rail (icons only). */
  sidebarCollapsed: boolean;
  appearance: Appearance;
  /** What Undo and Redo would do ("Complete Task"), or null when there is nothing. */
  undo: string | null;
  redo: string | null;
  /** A sprint is in progress: Go › Current Release has somewhere to go. */
  currentRelease: boolean;
  /** The project has a Sprint field: Move to Sprint… has somewhere to move to. */
  sprints: boolean;
  /** AI assist is set up: Suggest Labels and Priority can run. */
  ai: boolean;
  priorities: MenuOption[];
  statuses: MenuOption[];
  projects: MenuOption[];
};

/** Before the page has said anything (the window is still loading): nothing is focused, nothing writes. */
export const DEFAULT_MENU_STATE: MenuState = {
  tasksOnly: false,
  writes: false,
  editing: false,
  issue: null,
  task: null,
  tabs: { count: 1, canReopen: false },
  sidebarShown: true,
  sidebarCollapsed: false,
  appearance: "system",
  undo: null,
  redo: null,
  currentRelease: false,
  sprints: false,
  ai: false,
  priorities: [],
  statuses: [],
  projects: [],
};

const LABEL_MAX = 60;
const OPTIONS_MAX = 40;

/** One line of plain text, short enough for a menu. */
function label(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // Control characters out (a name is one line in a menu), spaces collapsed.
  const text = Array.from(v, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1).trimEnd()}…` : text;
}

function options(v: unknown): MenuOption[] {
  if (!Array.isArray(v)) return [];
  const out: MenuOption[] = [];
  for (const raw of v.slice(0, OPTIONS_MAX)) {
    if (!raw || typeof raw !== "object") continue;
    const { id, name } = raw as Record<string, unknown>;
    const text = label(name);
    if (typeof id === "string" && id.length > 0 && id.length <= 200 && text) out.push({ id, name: text });
  }
  return out;
}

const count = (v: unknown, min: number): number => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= 100_000 ? v : min);

/**
 * The state the page sent, made safe: main builds a native menu from it, so
 * every field is checked and every label is cut to one short line. Anything
 * missing or wrong falls back to the default (greyed) value.
 */
export function parseMenuState(raw: unknown): MenuState {
  if (!raw || typeof raw !== "object") return DEFAULT_MENU_STATE;
  const r = raw as Record<string, unknown>;
  const issue = r.issue && typeof r.issue === "object" ? (r.issue as Record<string, unknown>) : null;
  const task = r.task && typeof r.task === "object" ? (r.task as Record<string, unknown>) : null;
  const tabs = r.tabs && typeof r.tabs === "object" ? (r.tabs as Record<string, unknown>) : {};
  return {
    tasksOnly: r.tasksOnly === true,
    writes: r.writes === true,
    editing: r.editing === true,
    issue: issue ? { count: count(issue.count, 1), watched: issue.watched === true, open: issue.open !== false } : null,
    task: task ? { done: task.done === true } : null,
    tabs: { count: count(tabs.count, 1), canReopen: tabs.canReopen === true },
    sidebarShown: r.sidebarShown !== false,
    sidebarCollapsed: r.sidebarCollapsed === true,
    appearance: (APPEARANCES as readonly unknown[]).includes(r.appearance) ? (r.appearance as Appearance) : "system",
    undo: label(r.undo),
    redo: label(r.redo),
    currentRelease: r.currentRelease === true,
    sprints: r.sprints === true,
    ai: r.ai === true,
    priorities: options(r.priorities),
    statuses: options(r.statuses),
    projects: options(r.projects),
  };
}

/** A command's argument as main may pass it on: a short plain string, or nothing. */
export function parseCommandArg(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 && v.length <= 200 ? v : undefined;
}

/**
 * Who answers a shortcut:
 * - `menu`: the menu bar registers it, so it works with the window hidden (⌘N).
 * - `page`: the page's own key handler runs it; the menu only shows it. A menu
 *   that registered ⌘↩ or ⌘⌫ would take them from the text field being typed in.
 * - `list`: a single key a focused list row answers (A, ↩). Shown, never
 *   registered: typing "a" in a field must type an "a".
 */
export type ShortcutOwner = "menu" | "page" | "list";
export type Shortcut = { command: MenuCommand; arg?: string; accelerator: string; owner: ShortcutOwner };

/** Every shortcut the menu bar shows, once. The page's key handler reads the `page` rows from here too. */
export const SHORTCUTS: readonly Shortcut[] = [
  { command: "task.new", accelerator: "CmdOrCtrl+N", owner: "menu" },
  { command: "issue.new", accelerator: "Shift+CmdOrCtrl+N", owner: "menu" },
  { command: "settings.open", accelerator: "CmdOrCtrl+,", owner: "menu" },
  { command: "tab.new", accelerator: "CmdOrCtrl+T", owner: "page" },
  { command: "tab.close", accelerator: "CmdOrCtrl+W", owner: "page" },
  { command: "tab.reopen", accelerator: "Shift+CmdOrCtrl+T", owner: "page" },
  { command: "tab.prev", accelerator: "Shift+CmdOrCtrl+[", owner: "page" },
  { command: "tab.next", accelerator: "Shift+CmdOrCtrl+]", owner: "page" },
  { command: "undo", accelerator: "CmdOrCtrl+Z", owner: "page" },
  { command: "redo", accelerator: "Shift+CmdOrCtrl+Z", owner: "page" },
  { command: "find", accelerator: "CmdOrCtrl+F", owner: "page" },
  { command: "palette.open", accelerator: "CmdOrCtrl+K", owner: "page" },
  { command: "sidebar.toggle", accelerator: "Ctrl+Cmd+S", owner: "page" },
  { command: "sidebar.collapse", accelerator: "Alt+CmdOrCtrl+S", owner: "page" },
  { command: "issue.open", accelerator: "Enter", owner: "list" },
  { command: "issue.openTab", accelerator: "CmdOrCtrl+Enter", owner: "page" },
  { command: "issue.github", accelerator: "Shift+CmdOrCtrl+O", owner: "page" },
  { command: "issue.addTask", accelerator: "Shift+CmdOrCtrl+A", owner: "page" },
  { command: "issue.assign", accelerator: "A", owner: "list" },
  { command: "issue.sprint", accelerator: "Shift+CmdOrCtrl+M", owner: "page" },
  { command: "issue.copyLink", accelerator: "Alt+CmdOrCtrl+C", owner: "page" },
  { command: "issue.copyDeskaLink", accelerator: "Ctrl+Cmd+C", owner: "page" },
  { command: "issue.copyNumber", accelerator: "Shift+CmdOrCtrl+C", owner: "page" },
  { command: "issue.watch", accelerator: "Shift+CmdOrCtrl+W", owner: "page" },
  { command: "issue.suggest", accelerator: "Shift+CmdOrCtrl+I", owner: "page" },
  { command: "task.complete", accelerator: "CmdOrCtrl+Enter", owner: "page" },
  { command: "task.edit", accelerator: "Enter", owner: "list" },
  { command: "task.delete", accelerator: "CmdOrCtrl+Backspace", owner: "page" },
  { command: "help.shortcuts", accelerator: "Shift+/", owner: "list" },
];

export function shortcutFor(command: MenuCommand, arg?: string): Shortcut | undefined {
  return SHORTCUTS.find((s) => s.command === command && s.arg === arg);
}
