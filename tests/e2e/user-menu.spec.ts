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
    // Settings is a dialog: a reload shows the page behind it, so open it again.
    await page.goto("/settings/appearance");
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
    await page.goto("/settings/appearance");
    await expect(page.getByRole("radio", { name: "Amber" })).toHaveAttribute("aria-checked", "true");
    const plain = page.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.request().method() === "POST");
    await page.getByRole("radio", { name: "Deska", exact: true }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-color-theme", /./);
    expect(await brand()).toBe(defaultBrand);
    await plain;
  } finally {
    await reset(page);
    await context.close();
  }
});

// The desktop app's Settings is its own window (D-09) with its own page: what
// is picked there shows in the main window at once, not at the next launch.
test("the appearance and the colour picked in one window show in the app's other windows at once", async ({ browser }) => {
  const { context, page } = await as(browser);
  const other = await context.newPage();
  try {
    await other.goto("/my");
    await expect(other.getByRole("heading", { level: 1 })).toBeVisible();
    await page.goto("/settings/appearance");
    await expect(page.getByRole("heading", { name: "Appearance", level: 2 })).toBeVisible();
    // Retried as one step: either page may not have hydrated at the first click.
    await expect(async () => {
      await page.getByRole("radio", { name: "Deska", exact: true }).click();
      await page.getByRole("radio", { name: "Amber" }).click();
      await expect(other.locator("html")).toHaveAttribute("data-color-theme", "amber", { timeout: 1_500 });
    }).toPass();
    await expect(page.locator("html")).toHaveAttribute("data-color-theme", "amber");
    const brand = (p: typeof page) => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--brand").trim());
    expect(await brand(other)).toBe(await brand(page));

    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(other.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("radio", { name: "System" }).click();
    await expect(other.locator("html")).not.toHaveAttribute("data-theme", /./);
    await page.getByRole("radio", { name: "Deska", exact: true }).click();
    await expect(other.locator("html")).not.toHaveAttribute("data-color-theme", /./);
  } finally {
    await reset(page);
    await context.close();
  }
});

// DESIGN-PASS-2 D-02: "Mac Accent" follows the accent colour of System Settings.
// The desktop app reports the colour; the page derives its tokens, saves the
// colour, and the server then draws the next page in it.
test("Mac Accent draws the page in the system's accent, follows a change, and Deska puts the green back", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    // The bridge's accent part only, as the desktop app's preload exposes it.
    await page.addInitScript(() => {
      const w = window as unknown as { deska: unknown; __accent?: (a: string | null) => void };
      w.deska = {
        accent: {
          get: async () => "bf5af2ff",
          onChange: (l: (a: string | null) => void) => {
            w.__accent = l;
            return () => {};
          },
        },
      };
    });
    const inline = (name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
    await page.goto("/settings/appearance");
    const mac = page.getByRole("radio", { name: "Mac Accent" });
    await expect(mac).toBeVisible();
    // The colour the app reported is saved, whichever theme is on.
    await expect.poll(async () => (await (await page.request.get("/api/settings/theme")).json()).macAccent).toBe("#bf5af2");
    expect(await inline("--brand")).toBe("");

    await expect(async () => {
      await mac.click();
      await expect(page.locator("html")).toHaveAttribute("data-color-theme", "mac", { timeout: 1_500 });
    }).toPass();
    expect(await inline("--brand")).toBe("light-dark(#bf5af2, #bf5af2)");
    await expect(page.locator("[data-accent-note]")).toContainText("follows System Settings");
    await expect.poll(async () => (await (await page.request.get("/api/settings/theme")).json()).colorTheme).toBe("mac");

    // The server draws the next page in it: no green first.
    const html = await (await page.request.get("/settings/appearance")).text();
    expect(html).toContain('data-mac-accent="#bf5af2"');
    expect(html).toMatch(/--brand:\s*light-dark\(#bf5af2/);

    // The accent changes in System Settings: the page follows at once and saves it.
    await page.evaluate(() => (window as unknown as { __accent(a: string): void }).__accent("32d74bff"));
    await expect.poll(() => inline("--brand")).toBe("light-dark(#32d74b, #32d74b)");
    await expect.poll(async () => (await (await page.request.get("/api/settings/theme")).json()).macAccent).toBe("#32d74b");

    // Deska green is still a choice, and takes the system colour off the page.
    await page.getByRole("radio", { name: "Deska", exact: true }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-color-theme", /./);
    expect(await inline("--brand")).toBe("");
  } finally {
    await context.close();
  }
});
