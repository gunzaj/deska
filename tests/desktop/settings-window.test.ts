// DESIGN-PASS-2 §7.9: Settings is its own window.
import { describe, expect, it } from "vitest";
import { appPath, isSettingsWindow, SETTINGS_MIN_HEIGHT, SETTINGS_UA_TAG, SETTINGS_WIDTH, settingsHeight, settingsPath, settingsWindowOptions } from "../../desktop/settings-window";

describe("the Settings window", () => {
  it("has a fixed width and cannot be resized, minimised or made full screen", () => {
    const o = settingsWindowOptions();
    expect(o.width).toBe(SETTINGS_WIDTH);
    expect(o.title).toBe("Settings");
    expect([o.resizable, o.minimizable, o.maximizable, o.fullscreenable]).toEqual([false, false, false, false]);
  });

  it("is recognised by a tag in its user agent", () => {
    expect(isSettingsWindow(`Mozilla/5.0 Deska/1.0 ${SETTINGS_UA_TAG}`)).toBe(true);
    for (const ua of ["Mozilla/5.0 Deska/1.0", "", null, undefined]) expect(isSettingsWindow(ua)).toBe(false);
  });

  it("is as tall as the tab it shows, within the display", () => {
    expect(settingsHeight(600, 900)).toBe(600);
    expect(settingsHeight(600.4, 900)).toBe(600);
    expect(settingsHeight(100, 900)).toBe(SETTINGS_MIN_HEIGHT);
    expect(settingsHeight(5000, 900)).toBe(820);
    // A very small display still gets the minimum.
    expect(settingsHeight(5000, 300)).toBe(SETTINGS_MIN_HEIGHT);
    expect(settingsHeight(Number.NaN, 900)).toBe(560);
  });
});

describe("settingsPath", () => {
  it("accepts a page under /settings, with its query and anchor", () => {
    for (const ok of ["/settings", "/settings/desktop", "/settings/data?tab=import", "/settings/github#token"]) expect(settingsPath(ok), ok).toBe(ok);
  });

  it("anything else opens Settings itself", () => {
    for (const bad of [undefined, null, 5, "", "/issues", "/settingsx", "/settings/../issues", "//evil.example/settings", "https://evil.example/settings", "/settings/a/b", `/settings/${"a".repeat(400)}`]) {
      expect(settingsPath(bad), String(bad)).toBe("/settings");
    }
  });
});

describe("appPath", () => {
  it("is a path in the app that is not Settings", () => {
    for (const ok of ["/issues", "/tasks/today", "/home?tab=upcoming", "/issue/acme/widgets/5"]) expect(appPath(ok), ok).toBe(ok);
  });

  it("refuses Settings, the API, the Quick Add page and anything that is not a path here", () => {
    for (const bad of ["/settings", "/settings/desktop", "/api/tasks", "/quick-add", "//evil.example/", "https://evil.example/", "issues", "", null, 5, `/${"a".repeat(2001)}`]) {
      expect(appPath(bad), String(bad)).toBeNull();
    }
  });
});
