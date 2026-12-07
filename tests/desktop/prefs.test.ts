import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { APP_ICONS, DEFAULT_DESKTOP_PREFS } from "../../desktop/bridge";
import { parseDesktopPrefs, parsePrefsPatch, validAccelerator } from "../../desktop/prefs";

describe("global shortcut accelerators (D12)", () => {
  it("accepts a modifier plus one key, and the empty string for none", () => {
    for (const ok of ["Control+Alt+Space", "Command+Shift+K", "Alt+F5", "Control+1", "CommandOrControl+Plus", ""]) expect(validAccelerator(ok), ok).toBe(true);
  });

  it("refuses what would steal typing from every app or is not a shortcut", () => {
    // A bare key, Shift alone, two keys, a repeated or unknown modifier, junk.
    for (const bad of ["A", "Shift+A", "Control+A+B", "Control+Control+A", "Meta+A", "Control+", "+A", "Control+Alt+Shift+Command+A", "Control+ab", "Control+F25", "rm -rf"]) {
      expect(validAccelerator(bad), bad).toBe(false);
    }
  });
});

describe("desktop prefs (D12)", () => {
  it("defaults: ⌃⌥Space, notifications and badge on, launch at login and the menu bar icon off", () => {
    expect(parseDesktopPrefs(null)).toEqual({ shortcut: "Control+Alt+Space", notifications: true, launchAtLogin: false, dockBadge: true, backupFolder: "", githubAuthSource: "token", appIcon: "deska", menuBarIcon: false, autoUpdateCheck: false });
    expect(DEFAULT_DESKTOP_PREFS.launchAtLogin).toBe(false);
    expect(DEFAULT_DESKTOP_PREFS.menuBarIcon).toBe(false);
  });

  it("replaces each wrong field with its default and keeps the right ones", () => {
    expect(parseDesktopPrefs({ shortcut: "nope", notifications: "yes", launchAtLogin: true, dockBadge: false })).toEqual({
      shortcut: "Control+Alt+Space",
      notifications: true,
      launchAtLogin: true,
      dockBadge: false,
      backupFolder: "",
      githubAuthSource: "token",
      appIcon: "deska",
      menuBarIcon: false,
      autoUpdateCheck: false,
    });
  });

  it("the menu bar icon is on only when it says true", () => {
    expect(parseDesktopPrefs({ menuBarIcon: true }).menuBarIcon).toBe(true);
    for (const bad of ["true", 1, null, {}]) expect(parseDesktopPrefs({ menuBarIcon: bad }).menuBarIcon, String(bad)).toBe(false);
    expect(parsePrefsPatch({ menuBarIcon: true })).toEqual({ patch: { menuBarIcon: true }, error: null });
    expect(parsePrefsPatch({ menuBarIcon: "yes" })).toEqual({ patch: {}, error: null });
  });

  it("the second backup folder must be an absolute path; anything else is no folder", () => {
    expect(parseDesktopPrefs({ backupFolder: "/Volumes/Backup/Deska" }).backupFolder).toBe("/Volumes/Backup/Deska");
    for (const bad of ["relative/dir", "~/Documents", 5, null, "/tmp/a\0b"]) expect(parseDesktopPrefs({ backupFolder: bad }).backupFolder, String(bad)).toBe("");
  });

  it("the automatic update check is off unless it says true", () => {
    expect(DEFAULT_DESKTOP_PREFS.autoUpdateCheck).toBe(false);
    expect(parseDesktopPrefs({ autoUpdateCheck: true }).autoUpdateCheck).toBe(true);
    for (const bad of ["true", 1, null, {}]) expect(parseDesktopPrefs({ autoUpdateCheck: bad }).autoUpdateCheck, String(bad)).toBe(false);
    expect(parsePrefsPatch({ autoUpdateCheck: true })).toEqual({ patch: { autoUpdateCheck: true }, error: null });
    expect(parsePrefsPatch({ autoUpdateCheck: "yes" })).toEqual({ patch: {}, error: null });
  });

  it("the app icon is one of the offered icons, Deska green by default; the earlier icons stay", () => {
    expect(APP_ICONS.map((i) => i.id)).toEqual(["deska", "coral", "ocean-blue", "green", "violet", "sunny-yellow", "charcoal", "coral-pink-gradient", "orange"]);
    expect(parseDesktopPrefs({ appIcon: "violet" }).appIcon).toBe("violet");
    for (const bad of [undefined, "", "Violet", "../../etc/passwd", 3, null, { id: "violet" }]) expect(parseDesktopPrefs({ appIcon: bad }).appIcon, String(bad)).toBe("deska");
    // A pick made before the flat icon existed is kept.
    expect(parseDesktopPrefs({ appIcon: "coral" }).appIcon).toBe("coral");
    expect(parsePrefsPatch({ appIcon: "charcoal" })).toEqual({ patch: { appIcon: "charcoal" }, error: null });
    const bad = parsePrefsPatch({ appIcon: "../icon" });
    expect(bad.patch).toEqual({});
    expect(bad.error).toMatch(/app icon/);
  });

  it("every offered icon has its Dock image and its Settings thumbnail", () => {
    for (const { id } of APP_ICONS) {
      expect(existsSync(`desktop/assets/app-icons/${id}.png`), id).toBe(true);
      expect(existsSync(`public/app-icons/${id}-128.png`), id).toBe(true);
    }
  });

  it("the page cannot set the backup folder through a patch", () => {
    expect(parsePrefsPatch({ backupFolder: "/Users/someone/Documents" })).toEqual({ patch: {}, error: null });
  });

  it("a patch takes known fields of the right type and names a refused shortcut", () => {
    expect(parsePrefsPatch({ dockBadge: false, extra: 1, notifications: "x" })).toEqual({ patch: { dockBadge: false }, error: null });
    const bad = parsePrefsPatch({ shortcut: "A" });
    expect(bad.patch).toEqual({});
    expect(bad.error).toMatch(/shortcut/);
    expect(parsePrefsPatch({ shortcut: "" }).patch).toEqual({ shortcut: "" });
    expect(parsePrefsPatch(null)).toEqual({ patch: {}, error: null });
  });
});
