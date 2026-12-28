// DESIGN-PASS-2 §7.8: where the window was survives a relaunch. It lives in
// app_settings (ADR-001) because localStorage is emptied every launch.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";

vi.mock("@/lib/session", () => ({ getViewerLogin: async () => "alice" }));

describe("stored UI state", async () => {
  const { getDb } = await import("@/db");
  const { readUiState, resetSettingsCache, settingsVersion } = await import("@/lib/settings");
  const { POST } = await import("@/app/api/settings/ui-state/route");

  beforeEach(async () => {
    await getDb().execute(sql`DELETE FROM app_settings WHERE key = 'ui.state'`);
    resetSettingsCache();
  });

  const post = (body: unknown) =>
    POST(new Request("http://127.0.0.1:3000/api/settings/ui-state", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) as never);

  it("starts as the defaults", async () => {
    expect(await readUiState()).toEqual({ recent: [], settingsPage: null, homeTab: null, sidebarHidden: false, sidebarCollapsed: false, sidebarWidth: null });
  });

  it("saves a change, keeps the rest, survives a relaunch, and does not bump the settings version", async () => {
    const before = settingsVersion();
    expect((await post({ recent: [101, 5], settingsPage: "desktop" })).status).toBe(200);
    expect((await post({ sidebarHidden: true, homeTab: "upcoming" })).status).toBe(200);
    expect(settingsVersion()).toBe(before);
    resetSettingsCache();
    expect(await readUiState()).toEqual({ recent: [101, 5], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true, sidebarCollapsed: false, sidebarWidth: null });
    // The sidebar's width and its rail are kept the same way, and the rest stays.
    expect((await post({ sidebarCollapsed: true, sidebarWidth: 300 })).status).toBe(200);
    expect(await readUiState()).toEqual({ recent: [101, 5], settingsPage: "desktop", homeTab: "upcoming", sidebarHidden: true, sidebarCollapsed: true, sidebarWidth: 300 });
    expect((await post({ sidebarCollapsed: false, sidebarWidth: null, sidebarHidden: false, recent: [], settingsPage: null, homeTab: null })).status).toBe(200);
    // A tab can be forgotten again.
    await post({ homeTab: null });
    expect((await readUiState()).homeTab).toBeNull();
  });

  it("two changes at once both stay", async () => {
    await Promise.all([post({ hiddenIssueFields: ["milestone"] }), post({ homeTab: "upcoming" }), post({ sidebarWidth: 300 })]);
    expect(await readUiState()).toMatchObject({ hiddenIssueFields: ["milestone"], homeTab: "upcoming", sidebarWidth: 300 });
  });

  it("stores eight recent issues at most and no page name that is not one", async () => {
    await post({ recent: Array.from({ length: 20 }, (_, i) => i + 1), settingsPage: "../../etc" });
    const s = await readUiState();
    expect(s.recent).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(s.settingsPage).toBeNull();
  });

  it("refuses anything that is not UI state", async () => {
    for (const bad of [{ recent: ["101"] }, { sidebarHidden: "yes" }, { sidebarCollapsed: "yes" }, { sidebarWidth: 5000 }, { sidebarWidth: 300.5 }, { extra: 1 }, { recent: Array(51).fill(1) }, "x"]) {
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await readUiState()).toEqual({ recent: [], settingsPage: null, homeTab: null, sidebarHidden: false, sidebarCollapsed: false, sidebarWidth: null });
  });
});
