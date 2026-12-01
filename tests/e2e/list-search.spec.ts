import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// The list's own search box: it narrows the rows, the clear button brings them
// all back, and a number that matches nothing offers to open that issue (the
// panel then looks it up on GitHub).

test("the search box narrows the list and the clear button restores it", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    await page.goto("/issues");
    const rows = page.locator("[data-row-id]");
    await expect(rows.first()).toBeVisible();
    const all = await rows.count();
    expect(all).toBeGreaterThan(1);

    const search = page.getByLabel("Search issues");
    await search.fill("dashboard");
    await expect.poll(() => rows.count()).toBeLessThan(all);
    expect(await rows.count()).toBeGreaterThan(0);

    const clear = page.locator("[data-clear-search]");
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(all);
    // The filter lived in the URL: clearing it takes it out again.
    await expect(page).not.toHaveURL(/[?&]s=/);
    // The box keeps focus, so typing can start again.
    await expect(search).toBeFocused();
  } finally {
    await context.close();
  }
});

test("a number that matches nothing offers to open that issue in the panel", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    await page.route("**/api/issues/98765/lookup", (route) => route.fulfill({ json: { found: false, reason: "sample-data" } }));
    await page.goto("/issues");
    await expect(page.locator("[data-row-id]").first()).toBeVisible();
    await page.getByLabel("Search issues").fill("98765");
    await expect(page.locator("[data-list-state=empty]")).toBeVisible();

    const open = page.locator("[data-open-searched]");
    await expect(open).toHaveText("Open #98765");
    await open.click();
    await expect(page).toHaveURL(/issue=98765/);
    // The cache has no such issue, so the panel says why instead of showing one.
    const panel = page.locator("[data-issue-lookup]");
    await expect(panel).toHaveAttribute("data-issue-lookup", "sample-data");
    await expect(panel).toContainText("Issue #98765 wasn't found");
  } finally {
    await context.close();
  }
});
