import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// The panel for an issue the cache does not hold: GitHub is asked on demand,
// and the answer says what happened and whether asking again can help.

test("a lookup that failed or hit the rate limit offers Try again; one GitHub does not have does not", async ({ browser }) => {
  const { context, page } = await as(browser);
  let mode: "failed" | "rate-limited" | "not-found" = "failed";
  let calls = 0;
  await page.route("**/api/issues/999/lookup", async (route) => {
    calls += 1;
    if (mode === "failed") return route.fulfill({ status: 503, json: { error: "GitHub is unavailable" } });
    return route.fulfill({ json: { found: false, reason: mode } });
  });
  try {
    await page.goto("/backlog?issue=999");
    const state = page.locator("[data-issue-lookup]");
    await expect(state).toHaveAttribute("data-issue-lookup", "failed");
    await expect(state).toContainText("Issue #999 wasn't found");
    const retry = state.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();

    // A rate limit is worth another try too. (React StrictMode mounts the
    // panel's effect twice in dev, hence the count before the retry.)
    const before = calls;
    mode = "rate-limited";
    await retry.click();
    await expect(state).toHaveAttribute("data-issue-lookup", "rate-limited");
    await expect(state).toContainText("rate limit");
    await expect(state.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(calls).toBe(before + 1);

    // An issue GitHub does not have: no button that would only ask again.
    mode = "not-found";
    await state.getByRole("button", { name: "Try again" }).click();
    await expect(state).toHaveAttribute("data-issue-lookup", "not-found");
    await expect(state.getByRole("button", { name: "Try again" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("closing the panel aborts the lookup request", async ({ browser }) => {
  const { context, page } = await as(browser);
  // Count the abort on the fetch the panel started.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    (window as unknown as { __lookupAborts: number }).__lookupAborts = 0;
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/lookup")) {
        init?.signal?.addEventListener("abort", () => ((window as unknown as { __lookupAborts: number }).__lookupAborts += 1));
      }
      return original(input, init);
    };
  });
  await page.route("**/api/issues/998/lookup", async (route) => {
    // Hold the answer; the panel is closed while it waits.
    await new Promise((r) => setTimeout(r, 1_500));
    await route.fulfill({ json: { found: false, reason: "failed" } }).catch(() => undefined);
  });
  // "looking" is also the server-rendered first paint, before React has attached
  // the peek's Escape handler. The request only starts after hydration, so wait
  // for it before pressing the key; otherwise the key lands on an inert page.
  const requested = page.waitForRequest("**/api/issues/998/lookup");
  try {
    await page.goto("/backlog?issue=998");
    await expect(page.locator("[data-issue-lookup]")).toHaveAttribute("data-issue-lookup", "looking");
    await requested;
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-issue-lookup]")).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __lookupAborts: number }).__lookupAborts))
      .toBeGreaterThanOrEqual(1);
  } finally {
    await context.close();
  }
});
