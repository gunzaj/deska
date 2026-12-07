// Right-click menus for rows (DESIGN-PASS-2 §6). Pure and shared: the page
// builds a menu from the same command list as the menu bar, so the two cannot
// disagree; the desktop app shows it as a native menu (main checks every item
// first), a browser shows the same items in the page.
import type { MenuItemConstructorOptions } from "electron";
import { isMenuCommand, parseCommandArg, shortcutFor, TASK_SCHEDULES, type MenuCommand, type MenuOption } from "./menu-state";

export type RowMenuEntry = { label: string; command: MenuCommand; arg?: string; enabled?: boolean; checked?: boolean; submenu?: RowMenuEntry[] };
export type RowMenuItem = { separator: true } | RowMenuEntry;
/** What was chosen from a menu. */
export type RowMenuPick = { command: MenuCommand; arg?: string };

const SEP: RowMenuItem = { separator: true };
export const isSeparator = (i: RowMenuItem): i is { separator: true } => "separator" in i;

/** Task › Move to Project › Inbox: a task without a project. */
export const INBOX_OPTION = "inbox";

/** One or several: "Copy GitHub Link" for one row, "Copy GitHub Links" for the selection. */
const plural = (count: number, one: string, many: string) => (count > 1 ? many : one);

export type IssueRowContext = {
  /** How many issues the menu acts on: the ticked rows when the clicked row is one of them, else one. */
  count: number;
  /** Every one of them is watched. */
  watched: boolean;
  /** The write gate (SPEC §3.4). */
  writes: boolean;
  /** The project has a Sprint field. */
  sprints: boolean;
  priorities: readonly MenuOption[];
  /** A board card that can change column: its move menu is one item further. */
  movable?: boolean;
};

/** An issue row: a list row, a board card, an issue on Home. */
export function issueRowMenu(c: IssueRowContext): RowMenuItem[] {
  const n = c.count;
  return [
    { label: plural(n, "Open in New Tab", "Open in New Tabs"), command: "issue.openTab" },
    { label: "Open on GitHub", command: "issue.github" },
    SEP,
    { label: "Add to Tasks", command: "issue.addTask" },
    { label: "Assign…", command: "issue.assign", enabled: c.writes },
    { label: "Priority", command: "issue.priority", enabled: c.writes && c.priorities.length > 0, submenu: c.priorities.map((o) => ({ label: o.name, command: "issue.priority", arg: o.id, enabled: c.writes })) },
    { label: "Move to Sprint…", command: "issue.sprint", enabled: c.writes && c.sprints },
    ...(c.movable ? [{ label: "Move to Column…", command: "issue.move", enabled: c.writes && n === 1 } satisfies RowMenuEntry] : []),
    SEP,
    { label: plural(n, "Copy Deska Link", "Copy Deska Links"), command: "issue.copyDeskaLink" },
    { label: plural(n, "Copy GitHub Link", "Copy GitHub Links"), command: "issue.copyLink" },
    { label: c.watched ? "Stop Watching" : "Watch", command: "issue.watch" },
  ];
}

export type TaskRowContext = { done: boolean; projectId: string | null; projects: readonly MenuOption[] };

export function taskRowMenu(c: TaskRowContext): RowMenuItem[] {
  const current = c.projectId ?? INBOX_OPTION;
  return [
    { label: c.done ? "Mark as Not Done" : "Complete", command: "task.complete" },
    { label: "Edit", command: "task.edit" },
    { label: "Schedule", command: "task.schedule", submenu: TASK_SCHEDULES.map((s) => ({ label: s.label, command: "task.schedule", arg: s.id })) },
    { label: "Move to Project", command: "task.project", enabled: c.projects.length > 0, submenu: c.projects.map((p) => ({ label: p.name, command: "task.project", arg: p.id, ...(p.id === current && { checked: true }) })) },
    SEP,
    { label: "Copy", command: "task.copy" },
    { label: "Copy Link", command: "task.copyLink" },
    SEP,
    { label: "Delete", command: "task.delete" },
  ];
}

/** A page in the sidebar. */
export function sidebarPageMenu(c: { favorite: boolean }): RowMenuItem[] {
  return [
    { label: "Open in New Tab", command: "page.openTab" },
    SEP,
    { label: c.favorite ? "Remove from Favorites" : "Add to Favorites", command: "sidebar.favorite" },
    { label: "Hide from Sidebar", command: "sidebar.hide" },
    SEP,
    { label: "Customize Sidebar…", command: "sidebar.customize" },
  ];
}

/** A task project in the sidebar. */
export function sidebarProjectMenu(): RowMenuItem[] {
  return [
    { label: "Rename…", command: "project.rename" },
    { label: "Add Section", command: "project.addSection" },
    SEP,
    { label: "Hide from Sidebar", command: "sidebar.hide" },
  ];
}

const LABEL_MAX = 60;
const ITEMS_MAX = 40;

function text(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const one = Array.from(v, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!one) return null;
  return one.length > LABEL_MAX ? `${one.slice(0, LABEL_MAX - 1).trimEnd()}…` : one;
}

function entries(raw: unknown, depth: number): RowMenuItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RowMenuItem[] = [];
  for (const item of raw.slice(0, ITEMS_MAX)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (r.separator === true) {
      out.push(SEP);
      continue;
    }
    const label = text(r.label);
    if (!label || !isMenuCommand(r.command)) continue;
    const arg = parseCommandArg(r.arg);
    // One level of submenu, as the menus above have; deeper is dropped.
    const submenu = depth === 0 && Array.isArray(r.submenu) ? entries(r.submenu, 1).filter((i): i is RowMenuEntry => !isSeparator(i)) : undefined;
    out.push({ label, command: r.command, ...(arg !== undefined && { arg }), ...(r.enabled === false && { enabled: false }), ...(r.checked === true && { checked: true }), ...(submenu && { submenu }) });
  }
  return out;
}

/** The menu the page asked for, made safe: main builds a native menu from it. Anything malformed is dropped. */
export function parseRowMenu(raw: unknown): RowMenuItem[] {
  return entries(raw, 0);
}

/**
 * The native menu. A shortcut is shown beside its item and never registered
 * here: the page (or the menu bar) already answers it.
 */
export function rowMenuTemplate(items: readonly RowMenuItem[], pick: (p: RowMenuPick) => void): MenuItemConstructorOptions[] {
  return items.map((i): MenuItemConstructorOptions => {
    if (isSeparator(i)) return { type: "separator" };
    const shortcut = i.arg === undefined && !i.submenu ? shortcutFor(i.command) : undefined;
    return {
      label: i.label,
      enabled: i.enabled !== false,
      ...(i.checked && { type: "checkbox", checked: true }),
      ...(shortcut && { accelerator: shortcut.accelerator, registerAccelerator: false }),
      ...(i.submenu ? { submenu: rowMenuTemplate(i.submenu, pick) } : { click: () => pick({ command: i.command, ...(i.arg !== undefined && { arg: i.arg }) }) }),
    };
  });
}
