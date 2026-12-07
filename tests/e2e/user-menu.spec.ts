import { expect, test, type Page } from "@playwright/test";
import { as, resetSharedSettings } from "./helpers";

// Shared server settings start and end at their defaults (issue #6).
test.beforeEach(({ request }) => resetSharedSettings(request));
test.afterEach(({ request }) => resetSharedSettings(request));

// Settings › Appearance (the user menu, until the sidebar became navigation only:
// DESIGN-PASS-2 §9): light or dark, the accent colour and "My default", a default
// value of a mapped dimension (here the fixtures' Team field) that lists and
// Insights filter by (§4.1, §4.2).

const reset = (page: Page) => page.request.patch("/api/me/prefs", { data: { defaultTeam: null } });

test("My default filters lists and Insights by default; the chip switches it off; appearance and accent are in Settings", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    const data = await (await page.request.get("/api/data")).json();
    const dim = data.meta.dimensions[0] as { id: string; key: string; options: { id: string; name: string }[] };
    const [team, other] = dim.options;
    const inTeam = data.issues.filter((i: { o: number; dm?: Record<string, string> }) => i.o === 1 && i.dm?.[dim.id] === team!.id).length;
    const allOpen = data.issues.filter((i: { o: number }) => i.o === 1).length;
    expect(inTeam).toBeGreaterThan(0);
    expect(inTeam).toBeLessThan(allOpen);

    await page.goto("/issues");
    const rows = page.locator("[data-row-id]");
    await expect(rows.first()).toBeVisible();
    const before = await rows.count();
    await expect(page.locator("[data-team-scope-chip]")).toHaveCount(0);

    // Pick the team in Settings › Appearance. Retried: a choice made before the page hydrated is not saved.
    await page.goto("/settings/appearance");
    await expect(async () => {
      await page.getByLabel("My default").selectOption(team!.id);
      await expect.poll(async () => (await (await page.request.get("/api/me/prefs")).json()).defaultTeam, { timeout: 2_000 }).toBe(team!.id);
    }).toPass();
    await page.goto("/issues");

    // The list is filtered, with a chip to turn it off.
    await expect(page.locator("[data-team-scope-chip]")).toBeVisible();
    await expect.poll(() => rows.count()).toBeLessThanOrEqual(before);
    await expect.poll(() => rows.count()).toBe(inTeam);
    await page.locator("[data-team-scope-chip]").click();
    await expect.poll(() => rows.count()).toBe(before);
    await page.locator("[data-team-scope-chip]").click();

    // It survives a reload and applies to Insights.
    await page.goto("/insights");
    await expect(page.getByLabel("Scope")).toHaveValue(`dim:${dim.id}:${team!.id}`);
    await expect(page.getByRole("link", { name: /^Open issues/ })).toContainText(String(inTeam));
    // Explicitly choosing the whole repo wins over the default.
    await page.getByLabel("Scope").selectOption("");
    await expect(page.getByLabel("Scope")).toHaveValue("");
    await expect(page.getByRole("link", { name: /^Open issues/ })).toContainText(String(allOpen));

    // A page that filters that dimension itself keeps its own filter.
    const s = Buffer.from(JSON.stringify({ filters: [{ field: dim.key, op: "in", values: [other!.id] }], sort: [], layout: "list" })).toString("base64url");
    await page.goto(`/issues?s=${s}`);
    await expect(page.locator("[data-team-scope-chip]")).toHaveCount(0);

    // Light or dark is in Settings › Appearance, and nowhere in the sidebar.
    await expect(page.locator("[data-user-menu]")).toHaveCount(0);
    await page.goto("/settings/appearance");
    await expect(page.getByRole("heading", { name: "Appearance", level: 2 })).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.request().method() === "POST");
    // Retried: a click before the page hydrated changes nothing.
    await expect(async () => {
      await page.getByRole("radio", { name: "Dark" }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark", { timeout: 1_500 });
    }).toPass();
    // Stored in the app's settings (ADR-001), not localStorage: a fresh load renders it from the server.
    expect((await saved).status()).toBe(200);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const back = page.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.request().method() === "POST");
    await page.getByRole("radio", { name: "System" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", /./);
    await back;

    // The accent colour sits beside it: a swatch re-tints the page at once, is
    // stored the same way, and Deska (the default) is the attribute being absent.
    const brand = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim());
    const defaultBrand = await brand();
    const themed = page.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.request().method() === "POST");
    await page.getByRole("radio", { name: "Amber" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-color-theme", "amber");
    expect(await brand()).not.toBe(defaultBrand);
    expect((await themed).status()).toBe(200);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-color-theme", "amber");
    await expect(page.getByRole("radio", { name: "Amber" })).toHaveAttribute("aria-checked", "true");
    const plain = page.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.request().method() === "POST");
    await page.getByRole("radio", { name: "Deska" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-color-theme", /./);
    expect(await brand()).toBe(defaultBrand);
    await plain;
  } finally {
    await reset(page);
    await context.close();
  }
});
