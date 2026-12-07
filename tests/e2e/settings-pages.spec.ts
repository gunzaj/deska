import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// Settings is a column of pages, one page at a time, each with its own URL,
// and a search over the individual settings on them.

test("plain /settings opens General, then the page last opened", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings\/general$/);
  await expect(page.getByLabel("Time zone")).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Settings" });
  await nav.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/settings\/calendar$/);
  await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible();

  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings\/calendar$/);

  // The sidebar's Settings link opens that same page, and Back leaves Settings
  // instead of bouncing through the /settings redirect again.
  await page.goto("/home");
  const settings = page.locator("[data-app-sidebar]").getByRole("link", { name: "Settings", exact: true });
  await expect(async () => {
    if (!/\/settings\//.test(page.url())) await settings.click();
    await expect(page).toHaveURL(/\/settings\/calendar$/, { timeout: 2_000 });
  }).toPass();
  await expect(page).toHaveURL(/\/settings\/calendar$/);
  await page.getByRole("button", { name: "Go back" }).click();
  await expect(page).toHaveURL(/\/home$/);
  await context.close();
});

test("the column shows one page, not the whole settings scroll", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  await expect(page.getByRole("heading", { name: "General" })).toBeVisible();
  // A setting from another page is not on this one.
  await expect(page.getByText("Write changes to GitHub")).toHaveCount(0);

  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "GitHub", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/github$/);
  await expect(page.locator("#github-settings")).toBeVisible();
  await expect(page.getByText("Write changes to GitHub")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Closing issues" })).toBeVisible();
  await context.close();
});

test("search finds an individual setting and points at its row", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  const search = page.getByPlaceholder("Search settings");
  await search.fill("export");
  // Grouped under the page it lives on, not just named as a page.
  const results = page.locator("#settings-results");
  await expect(results.getByRole("heading", { name: "Data" })).toBeVisible();
  await expect(results.getByRole("link", { name: /Export/ })).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(/\/settings\/data\?highlight=data-export$/);

  await expect(page.locator('[data-setting="data-export"]')).toBeInViewport();
  // The parameter is taken out of the URL once the row has been pointed at.
  await expect(page).toHaveURL(/\/settings\/data$/);
  await context.close();
});

test("a result on the page already open ends the search and points at its row", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  await page.getByPlaceholder("Search settings").fill("time zone");
  await page.locator("#settings-results").getByRole("link", { name: /Time zone/ }).click();
  await expect(page.locator("#settings-results")).toHaveCount(0);
  await expect(page.locator('[data-setting="time-zone"]')).toBeInViewport();
  await expect(page).toHaveURL(/\/settings\/general$/);
  await context.close();
});

test("search says so when nothing matches", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  await page.getByPlaceholder("Search settings").fill("no such setting zebra");
  await expect(page.locator("#settings-results").getByRole("status")).toContainText("No settings match");
  await context.close();
});

test("an old /settings#ai link lands on the AI page", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings#ai");
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await expect(page.getByRole("heading", { name: "AI Assist" })).toBeVisible();
  await context.close();
});

test("a narrow window gets a page picker instead of the column", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 390, height: 844 } });
  await page.goto("/settings/general");
  await expect(page.getByRole("navigation", { name: "Settings" })).toBeHidden();
  const picker = page.getByLabel("Settings page");
  await expect(picker).toBeVisible();
  await picker.selectOption("calendar");
  await expect(page).toHaveURL(/\/settings\/calendar$/);
  await expect(page.getByRole("heading", { name: "Calendar" })).toBeVisible();
  await context.close();
});

test("⌘K reaches the settings pages", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/home");
  const input = page.getByLabel("Search commands and issues");
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  await input.fill("backup");
  await page.getByRole("option", { name: "Data", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/data$/);
  await expect(page.getByRole("heading", { name: "Local data" })).toBeVisible();
  await context.close();
});
