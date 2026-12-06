// The menu bar's template (desktop/menu.ts), read without an app running.
import { describe, expect, it } from "vitest";
import { menuTemplate, rolesIn, type MenuDeps } from "@/desktop/menu";

const deps = (over: Partial<MenuDeps> = {}): MenuDeps => ({ appName: "Deska", isPackaged: true, showAbout: () => {}, historyStep: () => {}, ...over });

const DEV_ROLES = ["reload", "forceReload", "toggleDevTools"];

describe("the menu bar", () => {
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
});
