import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// F4: scoped Insights. Fixture Release Sprint 23 (e0000023) is current.

test("the scope picker narrows the numbers, and the URL keeps the scope", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/insights");
  const openTile = page.getByRole("link", { name: /^Open issues/ });
  await expect(openTile).toBeVisible();
  const all = Number((await openTile.innerText()).match(/\d[\d,]*/)![0].replace(/,/g, ""));

  await page.getByLabel("Scope").selectOption("release:e0000023");
  await expect(page).toHaveURL(/scope=release(%3A|:)e0000023/);
  const data = await (await page.request.get("/api/data")).json();
  const inRelease = data.issues.filter((i: { o: number; rl?: string }) => i.o === 1 && i.rl === "e0000023").length;
  await expect(page.getByRole("link", { name: /^Open issues/ })).toContainText(String(inRelease));
  expect(inRelease).toBeLessThan(all);

  // The tile links to the explorer with the scope's filter, so it opens what it counts.
  await page.getByRole("link", { name: /^Open issues/ }).click();
  await expect(page).toHaveURL(/\/issues\?s=/);
  await page.goBack();
  await expect(page.getByLabel("Scope")).toHaveValue("release:e0000023");

  await page.reload();
  await expect(page.getByLabel("Scope")).toHaveValue("release:e0000023");
  await context.close();
});

test("Insights has no pull request tile (D6)", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/insights");
  await expect(page.getByLabel("Scope")).toBeVisible();
  await expect(page.locator("[data-review-wait]")).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toMatch(/pull request|\bPRs?\b/i);
  await context.close();
});

test("the chart tooltip appears where it stays", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/insights");
  // The first and the last week are the ones a centred tooltip would have to be moved for.
  for (const week of [0, 5, 11]) {
    const column = page.locator(`[data-week="${week}"]`);
    await expect(column).toBeVisible();
    // Its place on the first frame it is painted in, read inside the page so no round trip is in between.
    const first = page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const seen = new MutationObserver(() => {
            const tip = document.querySelector<HTMLElement>('[role="tooltip"]');
            if (!tip) return;
            seen.disconnect();
            requestAnimationFrame(() => resolve(tip.getBoundingClientRect().left));
          });
          seen.observe(document.body, { childList: true, subtree: true });
        }),
    );
    await column.hover();
    const left = await first;
    await page.waitForTimeout(200);
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toContainText("Week of");
    const box = (await tooltip.boundingBox())!;
    expect(box.x).toBe(left);
    // Inside the chart: never past its right edge.
    const chart = (await page.locator('[data-week="11"]').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(chart.x + chart.width + 1);
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
  }
  await context.close();
});

// DESIGN-PASS-2 §9: a chart can be read without seeing it and walked without a mouse.
test("each chart says itself in one line, labels its points, and the arrow keys move between them", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/insights");
  await expect(page.getByRole("link", { name: /^Open issues/ })).toBeVisible();

  // A summary above every chart.
  const charts = page.locator("[data-chart]");
  expect(await charts.count()).toBeGreaterThan(3);
  for (const chart of await charts.all()) await expect(chart.locator("[data-chart-summary]")).toHaveText(/\S.*\.$/);
  const flow = page.locator('[data-chart="Opened vs closed per week"]');
  await expect(flow.locator("[data-chart-summary]")).toHaveText(/^(\d+ opened and \d+ closed in the last 12 weeks: the backlog .+\. Busiest week: .+\(\d+ opened, \d+ closed\)\.|Nothing was opened or closed in the last 12 weeks\.)$/);

  // The weeks: one Tab stop, a label per week, arrows between them, and the tooltip follows the focus.
  const weeks = flow.locator("[data-chart-point]");
  await expect(weeks).toHaveCount(12);
  await expect(flow.locator('[data-chart-point][tabindex="0"]')).toHaveCount(1);
  for (const week of await weeks.all()) await expect(week).toHaveAttribute("aria-label", /^Week of \d+ \w+: \d+ opened, \d+ closed$/);
  await weeks.last().focus();
  await expect(weeks.last()).toBeFocused();
  await expect(flow.getByRole("tooltip")).toContainText("Week of");
  await page.keyboard.press("ArrowLeft");
  await expect(weeks.nth(10)).toBeFocused();
  await expect(flow.locator('[data-chart-point][tabindex="0"]')).toHaveCount(1);
  await expect(weeks.nth(10)).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("Home");
  await expect(weeks.first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(weeks.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(weeks.last()).toBeFocused();

  // The bars: each is a link with its number and share in its name; the arrows walk the list.
  const priority = page.locator('[data-chart="Open issues by priority"]');
  const bars = priority.locator("[data-chart-point]");
  expect(await bars.count()).toBeGreaterThan(1);
  for (const bar of await bars.all()) await expect(bar).toHaveAttribute("aria-label", /^.+: [\d,]+ issues?, \d+% of open$/);
  await bars.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(bars.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(bars.first()).toBeFocused();
  await context.close();
});
