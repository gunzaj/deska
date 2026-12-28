import { expect, test, type Page } from "@playwright/test";
import { as } from "./helpers";

// Settings is a dialog over the page that is open: a column of pages, one page
// at a time, and a search over the individual settings on them. The old
// `/settings/...` URLs still open it.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });

/** The sidebar's Settings entry. Retried: a click before the page is interactive does nothing. */
async function openFromSidebar(page: Page) {
  const entry = page.locator("[data-app-sidebar]").getByRole("button", { name: "Settings", exact: true });
  await expect(async () => {
    if (!(await settings(page).isVisible())) await entry.click();
    await expect(settings(page)).toBeVisible({ timeout: 2_000 });
  }).toPass();
}

test("the sidebar opens Settings over the page, at General and then the page last opened", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await openFromSidebar(page);
  const dialog = settings(page);
  await expect(dialog.getByLabel("Time zone")).toBeVisible();
  // The page it was opened from is still there, behind it.
  await expect(page).toHaveURL(/\/backlog$/);
  await expect(page.getByText("Bug: crash on start")).toBeVisible();

  await dialog.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Calendar" }).click();
  await expect(dialog.getByRole("heading", { name: "Calendar" })).toBeVisible();
  await expect(page).toHaveURL(/\/backlog$/);

  // Escape closes it; the next time it opens where it was left.
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await openFromSidebar(page);
  await expect(settings(page).getByRole("heading", { name: "Calendar" })).toBeVisible();
  await settings(page).getByRole("button", { name: "Close Settings" }).click();
  await expect(settings(page)).toHaveCount(0);
  await context.close();
});

test("the dialog keeps one size and place from page to page", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/home");
  await openFromSidebar(page);
  const dialog = settings(page);
  const nav = dialog.getByRole("navigation", { name: "Settings" });
  await nav.getByRole("button", { name: "General" }).click();
  await expect(dialog.getByLabel("Time zone")).toBeVisible();
  const short = await dialog.boundingBox();
  await nav.getByRole("button", { name: "AI" }).click();
  await expect(dialog.getByRole("heading", { name: "AI Assist" })).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(short);
  // Centred in the window.
  const view = page.viewportSize()!;
  expect(Math.abs(short!.x + short!.width / 2 - view.width / 2)).toBeLessThan(2);
  expect(Math.abs(short!.y + short!.height / 2 - view.height / 2)).toBeLessThan(2);
  await context.close();
});

test("the column shows one page, not the whole settings scroll", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  const dialog = settings(page);
  await expect(dialog.getByRole("heading", { name: "General" })).toBeVisible();
  // A setting from another page is not on this one.
  await expect(page.getByText("Write changes to GitHub")).toHaveCount(0);

  await dialog.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "GitHub", exact: true }).click();
  await expect(dialog.locator("#github-settings")).toBeVisible();
  await expect(dialog.getByText("Write changes to GitHub")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Closing issues" })).toBeVisible();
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
  await expect(results.getByRole("button", { name: /Export/ })).toBeVisible();
  await search.press("Enter");

  await expect(settings(page).getByRole("heading", { name: "Local data" })).toBeVisible();
  await expect(page.locator('[data-setting="data-export"]')).toBeInViewport();
  await expect(search).toHaveValue("");
  await context.close();
});

test("the arrow keys keep the chosen result in view", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  const search = page.getByPlaceholder("Search settings");
  // One letter matches nearly every setting: far more than fits.
  await search.fill("a");
  const active = async () => page.locator(`#${await search.getAttribute("aria-activedescendant")}`);
  for (let i = 0; i < 20; i++) await search.press("ArrowDown");
  await expect(await active()).toBeInViewport();
  // Up from the first one wraps to the last.
  for (let i = 0; i < 21; i++) await search.press("ArrowUp");
  await expect(await active()).toBeInViewport();
  await context.close();
});

test("a result on the page already open ends the search and points at its row", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  await page.getByPlaceholder("Search settings").fill("time zone");
  await page.locator("#settings-results").getByRole("button", { name: /Time zone/ }).click();
  await expect(page.locator("#settings-results")).toHaveCount(0);
  await expect(page.locator('[data-setting="time-zone"]')).toBeInViewport();
  await context.close();
});

test("Escape ends a search first, then closes Settings", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  const search = page.getByPlaceholder("Search settings");
  await search.fill("backup");
  await expect(page.locator("#settings-results")).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(settings(page)).toBeVisible();
  await search.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await context.close();
});

test("search says so when nothing matches", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/general");
  await page.getByPlaceholder("Search settings").fill("no such setting zebra");
  await expect(page.locator("#settings-results").getByRole("status")).toContainText("No settings match");
  await context.close();
});

test("the old settings URLs open the dialog over the start page", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/calendar");
  await expect(settings(page).getByRole("heading", { name: "Calendar" })).toBeVisible();
  await expect(page).toHaveURL(/\/home$/);

  // A row named in the URL is pointed at.
  await page.goto("/settings/data?highlight=data-export");
  await expect(page.locator('[data-setting="data-export"]')).toBeInViewport();

  // Plain /settings: the page last opened.
  await page.goto("/settings");
  await expect(settings(page).getByRole("heading", { name: "Local data" })).toBeVisible();
  // Off /settings first: from there, a URL that differs only by its anchor would not load anything.
  await expect(page).toHaveURL(/\/home$/);

  // An anchor from before Settings had pages.
  await page.goto("/settings#ai");
  await expect(settings(page).getByRole("heading", { name: "AI Assist" })).toBeVisible();
  await expect(page).toHaveURL(/\/home$/);
  await context.close();
});

test("a narrow window gets a page picker instead of the column", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 390, height: 844 } });
  await page.goto("/settings/general");
  await expect(page.getByRole("navigation", { name: "Settings" })).toBeHidden();
  const picker = page.getByLabel("Settings page");
  await expect(picker).toBeVisible();
  await picker.selectOption("calendar");
  await expect(settings(page).getByRole("heading", { name: "Calendar" })).toBeVisible();
  await context.close();
});

test("⌘K reaches the settings pages", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  const input = page.getByLabel("Search commands and issues");
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  await input.fill("backup");
  await page.getByRole("option", { name: "Data", exact: true }).click();
  await expect(settings(page).getByRole("heading", { name: "Local data" })).toBeVisible();
  await expect(page).toHaveURL(/\/backlog$/);
  await context.close();
});
