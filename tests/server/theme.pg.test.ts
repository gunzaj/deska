// ADR-001: the colour theme lives in app_settings, so it survives a relaunch
// (the window's origin, and with it localStorage, changes every launch).
import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

describe("stored theme (ADR-001)", async () => {
  const { getDb } = await import("@/db");
  const { readColorTheme, readTheme, resetSettingsCache, saveColorTheme, saveTheme, settingsVersion } = await import("@/lib/settings");
  const { GET, POST } = await import("@/app/api/settings/theme/route");

  beforeEach(async () => {
    await getDb().execute(sql`DELETE FROM app_settings WHERE key IN ('ui.theme', 'ui.colorTheme')`);
    resetSettingsCache();
  });

  it("defaults to system, and a saved theme is read back after the cache is gone (a relaunch)", async () => {
    expect(await readTheme()).toBe("system");
    await saveTheme("dark");
    resetSettingsCache();
    expect(await readTheme()).toBe("dark");
  });

  it("a theme change does not bump the settings version (no data refetch)", async () => {
    await readTheme();
    const before = settingsVersion();
    await saveTheme("light");
    expect(settingsVersion()).toBe(before);
  });

  it("an unknown stored value reads as system", async () => {
    await getDb().execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES ('ui.theme', '"neon"'::jsonb, now())`);
    expect(await readTheme()).toBe("system");
  });

  it("the route saves only the three appearances", async () => {
    const post = (theme: unknown) =>
      POST(new Request("http://127.0.0.1:3000/api/settings/theme", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ theme }) }) as never);
    expect((await post("neon")).status).toBe(400);
    expect((await post("dark")).status).toBe(200);
    expect(await (await GET(new Request("http://127.0.0.1:3000/api/settings/theme") as never)).json()).toEqual({ theme: "dark", colorTheme: "default" });
  });

  it("the colour theme defaults to default, survives a relaunch and does not bump the settings version", async () => {
    expect(await readColorTheme()).toBe("default");
    const before = settingsVersion();
    await saveColorTheme("amber");
    expect(settingsVersion()).toBe(before);
    resetSettingsCache();
    expect(await readColorTheme()).toBe("amber");
    // The appearance is its own key: a colour theme never changes it.
    expect(await readTheme()).toBe("system");
  });

  it("a colour theme stored under its pre-1.5.6 id loads the renamed theme", async () => {
    await getDb().execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES ('ui.colorTheme', '"lakers"'::jsonb, now())`);
    expect(await readColorTheme()).toBe("royal");
  });

  it("an unknown stored colour theme reads as default", async () => {
    await getDb().execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES ('ui.colorTheme', '"neon"'::jsonb, now())`);
    expect(await readColorTheme()).toBe("default");
  });

  it("the route saves a known colour theme alone or with the appearance, and nothing else", async () => {
    const post = (body: unknown) =>
      POST(new Request("http://127.0.0.1:3000/api/settings/theme", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) as never);
    expect((await post({ colorTheme: "neon" })).status).toBe(400);
    expect((await post({})).status).toBe(400);
    expect((await post({ colorTheme: "royal", extra: 1 })).status).toBe(400);
    expect(await (await post({ colorTheme: "royal" })).json()).toEqual({ theme: "system", colorTheme: "royal" });
    expect(await (await post({ theme: "light", colorTheme: "czech" })).json()).toEqual({ theme: "light", colorTheme: "czech" });
    // Saving one leaves the other alone.
    expect(await (await post({ theme: "dark" })).json()).toEqual({ theme: "dark", colorTheme: "czech" });
  });
});
