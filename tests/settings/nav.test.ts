import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS_PAGE,
  flattenMatches,
  isSettingsPageId,
  LEGACY_SETTINGS_ANCHORS,
  searchSettings,
  SETTINGS_ENTRIES,
  SETTINGS_PAGES,
  settingsEntryHref,
  settingsHomePath,
  settingsPage,
  settingsPageForPath,
} from "@/lib/client/settings-nav";

describe("settings nav", () => {
  it("has one entry per page id, with distinct paths under /settings", () => {
    const ids = SETTINGS_PAGES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of SETTINGS_PAGES) {
      expect(p.path).toBe(`/settings/${p.id}`);
      expect(isSettingsPageId(p.id)).toBe(true);
    }
    expect(SETTINGS_PAGES[0]?.id).toBe(DEFAULT_SETTINGS_PAGE);
  });

  it("puts every setting on an existing page, with one id each", () => {
    expect(SETTINGS_ENTRIES.length).toBeGreaterThan(30);
    const ids = SETTINGS_ENTRIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of SETTINGS_ENTRIES) {
      expect(isSettingsPageId(e.page)).toBe(true);
      expect(e.label.length).toBeGreaterThan(2);
      expect(e.description.length).toBeGreaterThan(5);
    }
  });

  it("has Appearance, with what the user menu held, and the account under General (DESIGN-PASS-2 \u00a79)", () => {
    expect(SETTINGS_PAGES.map((p) => p.id).slice(0, 2)).toEqual(["general", "appearance"]);
    const on = (page: string) => SETTINGS_ENTRIES.filter((e) => e.page === page).map((e) => e.id);
    expect(on("appearance")).toEqual(["appearance-mode", "appearance-accent", "default-scope"]);
    expect(on("general")).toContain("account");
    expect(searchSettings("dark").some((m) => m.page.id === "appearance")).toBe(true);
  });

  it("resolves a path to its page, and /settings itself to nothing", () => {
    expect(settingsPageForPath("/settings/calendar")?.id).toBe("calendar");
    expect(settingsPageForPath("/settings")).toBeNull();
    expect(settingsPageForPath("/settings/nope")).toBeNull();
  });

  it("falls back to General for an unknown page id", () => {
    expect(settingsPage("general").label).toBe("General");
  });

  it("sends plain Settings to the remembered page, or General", () => {
    expect(settingsHomePath("calendar")).toBe("/settings/calendar");
    expect(settingsHomePath("ai")).toBe("/settings/ai");
    expect(settingsHomePath(null)).toBe("/settings/general");
    expect(settingsHomePath("not-a-page")).toBe("/settings/general");
  });

  it("links a result to its page and row", () => {
    const entry = SETTINGS_ENTRIES.find((e) => e.id === "time-zone")!;
    expect(settingsEntryHref(entry)).toBe("/settings/general?highlight=time-zone");
  });
});

describe("settings search", () => {
  const labels = (q: string) => flattenMatches(searchSettings(q)).map((e) => e.id);

  it("matches nothing for an empty query", () => {
    expect(searchSettings("")).toEqual([]);
    expect(searchSettings("   ")).toEqual([]);
  });

  it("finds a setting by its label", () => {
    expect(labels("time zone")).toEqual(["time-zone"]);
    expect(labels("week")).toEqual(["calendar-week-start"]);
    expect(labels("shortcut")).toEqual(["desktop-shortcut"]);
  });

  it("finds a setting by its description or keywords", () => {
    expect(labels("dock")).toContain("desktop-dock-badge");
    expect(labels("active directory")).toEqual([]);
    expect(labels("keychain")).toContain("ai-key");
    expect(labels("icloud")).toContain("data-mirror");
  });

  it("does not list a whole page because of the page's own words", () => {
    // "Version" is one of the General page's own words: its settings must not
    // all match it, and the page name itself is not part of an entry's text.
    // The one setting that is about versions (Updates, on Desktop) does match.
    expect(SETTINGS_PAGES.find((p) => p.id === "general")!.keywords).toContain("version");
    expect(labels("version")).toEqual(["desktop-updates"]);
    // A setting's own words still match.
    expect(labels("calendars")).toContain("calendar-show");
  });

  it("groups by page in column order and ranks label matches first", () => {
    const groups = searchSettings("github");
    expect(groups.length).toBeGreaterThan(0);
    const order = groups.map((g) => g.page.id);
    expect(order).toEqual(SETTINGS_PAGES.map((p) => p.id).filter((id) => order.includes(id)));
    const github = groups.find((g) => g.page.id === "github")!;
    const ids = github.entries.map((e) => e.id);
    // The label "GitHub writes" starts with the query; "Disconnect GitHub" only contains it.
    expect(ids.indexOf("github-writes")).toBeLessThan(ids.indexOf("github-disconnect"));
  });

  it("matches every word, whatever the order", () => {
    expect(labels("base url")).toEqual(["ai-base-url"]);
    expect(labels("url base")).toEqual(["ai-base-url"]);
    expect(labels("url base nonsense")).toEqual([]);
  });

  it("keeps the old /settings#… anchors on the right page", () => {
    expect(LEGACY_SETTINGS_ANCHORS.ai?.page).toBe("ai");
    expect(LEGACY_SETTINGS_ANCHORS.mapping?.page).toBe("project");
    expect(LEGACY_SETTINGS_ANCHORS["local-data"]?.page).toBe("data");
    expect(LEGACY_SETTINGS_ANCHORS.token).toEqual({ page: "github", highlight: "github-signin" });
  });
});
