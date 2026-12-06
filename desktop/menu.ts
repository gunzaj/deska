// The menu bar (DESIGN-PASS-2 §5.2). Pure: this builds the template and main.ts
// hands it to Electron, so a test can read every menu without an app running.
import type { MenuItemConstructorOptions } from "electron";

type Item = MenuItemConstructorOptions;

export type MenuDeps = {
  appName: string;
  /** A packaged build is what users run: it has no Reload and no Developer Tools. */
  isPackaged: boolean;
  showAbout: () => void;
  /** Back (-1) or Forward (1) in the active tab. */
  historyStep: (dir: 1 | -1) => void;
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
  return [
    {
      label: d.appName,
      submenu: [{ label: `About ${d.appName}`, click: d.showAbout }, SEP, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, SEP, { role: "quit" }],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [{ role: "togglefullscreen" }, ...devItems(d.isPackaged)],
    },
    {
      label: "Go",
      submenu: [
        { label: "Back", accelerator: "CmdOrCtrl+[", click: () => d.historyStep(-1) },
        { label: "Forward", accelerator: "CmdOrCtrl+]", click: () => d.historyStep(1) },
      ],
    },
    { role: "windowMenu" },
  ];
}

/** Every role in a template, submenus included: what the tests look for. */
export function rolesIn(items: Item[]): string[] {
  return items.flatMap((i) => [...(i.role ? [String(i.role)] : []), ...(Array.isArray(i.submenu) ? rolesIn(i.submenu) : [])]);
}
