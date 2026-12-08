// The Dock icon's menu (DESIGN-PASS-2 §7.2). Pure: main hands the template to
// `app.dock.setMenu`. Every item is a command the menu bar has too.
import type { MenuItemConstructorOptions } from "electron";
import type { GoPage, MenuCommand } from "./menu-state";

export type DockDeps = {
  /** Tasks-only mode: there are no issues to create, triage or sync. */
  tasksOnly: boolean;
  /** The write gate (SPEC §3.4). */
  writes: boolean;
  quickAdd: () => void;
  run: (command: MenuCommand, arg?: string) => void;
  sync: () => void;
};

export function dockMenuTemplate(d: DockDeps): MenuItemConstructorOptions[] {
  const go = (label: string, page: GoPage, enabled = true): MenuItemConstructorOptions => ({ label, enabled, click: () => d.run("go", page) });
  return [
    { label: "Quick Add Task", click: d.quickAdd },
    { label: "New Issue…", enabled: !d.tasksOnly && d.writes, click: () => d.run("issue.new") },
    { type: "separator" },
    go("Today", "today"),
    go("Inbox", "inbox"),
    go("Triage", "triage", !d.tasksOnly),
    { type: "separator" },
    { label: "Sync Now", enabled: !d.tasksOnly, click: d.sync },
  ];
}
