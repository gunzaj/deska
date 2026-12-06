import { expect, test } from "@playwright/test";
import { as, done, editRoute, writesOn } from "./helpers";

// W4: bulk edit in the issue list. The fixtures have 3 open issues
// (#100 High, #101 Medium, #102 no priority).

const LOW = "b0000001";

test("select 3, set Priority: 3 requests, rows update", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  await page.goto("/issues");
  for (const n of [100, 101, 102]) await page.getByRole("checkbox", { name: `Select #${n}` }).check();
  const bar = page.getByRole("toolbar", { name: "Bulk Edit" });
  await expect(bar).toContainText("3 selected");
  await bar.getByRole("button", { name: "Priority" }).click();
  await page.getByRole("option", { name: /Low/ }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: /Set Priority to Low.*: 3 issues done/ })).toBeVisible();
  expect(sent).toHaveLength(3);
  expect(sent.every((s) => s.field === "priority" && s.next === LOW)).toBe(true);
  // The rows show it: open one.
  await page.getByText("Bug: crash on start").click();
  await expect(page.getByRole("complementary", { name: "Issue #102" }).getByRole("button", { name: "Priority: change" })).toContainText("Low");
  await context.close();
});

test("Shift+click selects a range; x toggles the focused row", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await page.goto("/issues");
  const rows = page.locator("[data-issue]");
  await expect(rows).toHaveCount(3);
  await rows.nth(0).click({ modifiers: ["ControlOrMeta"] });
  await rows.nth(2).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Bulk Edit" });
  await expect(bar).toContainText("3 selected");
  await rows.nth(1).hover();
  await page.keyboard.press("x");
  await expect(bar).toContainText("2 selected");
  await context.close();
});

test("selecting 51 and applying asks first; Cancel sends nothing", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page, { extraIssues: 48 });
  const sent = await editRoute(page, done);
  await page.goto("/issues");
  await expect(page.getByText("51 issues")).toBeVisible();
  await page.getByRole("heading", { name: /Issues|All issues/ }).first().click();
  await page.keyboard.press("ControlOrMeta+a");
  const bar = page.getByRole("toolbar", { name: "Bulk Edit" });
  await expect(bar).toContainText("51 selected");
  await bar.getByRole("button", { name: "Priority" }).click();
  await page.getByRole("option", { name: /Low/ }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm Bulk Edit" });
  await expect(dialog).toContainText(/Set Priority to Low.* on 51 issues\?/);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([]);
  await context.close();
});

test("one failure leaves the others applied and lists the failed issue", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await page.route("**/api/issues/*/edit", (route) =>
    route.request().url().includes("/issues/101/")
      ? route.fulfill({ status: 502, contentType: "application/json", json: { entry: { status: "failed", error: "nope" } } })
      : route.fulfill({ status: 200, contentType: "application/json", json: { entry: { status: "done" } } }),
  );
  await page.goto("/issues");
  for (const n of [100, 101, 102]) await page.getByRole("checkbox", { name: `Select #${n}` }).check();
  await page.getByRole("toolbar", { name: "Bulk Edit" }).getByRole("button", { name: "Priority" }).click();
  await page.getByRole("option", { name: /Low/ }).click();
  const toast = page.locator("[data-toast]").filter({ hasText: "2 of 3 done, 1 failed (#101)" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Show Failed" }).click();
  await expect(page.locator("[data-issue]")).toHaveCount(1);
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "Show All Issues Again" })).toContainText("Failed edits (1)");
  await context.close();
});

/**
 * The server queues an edit (202) when GitHub is slow or briefly refuses it; the
 * outbox finishes it later. Serve that: every edit comes back pending, and
 * GET /api/outbox reports the sent edits with the status `later` gives each issue.
 */
async function queueEdits(page: import("@playwright/test").Page, later: (issueNumber: number) => { status: string; error: string | null }) {
  const sent: { key: string; number: number; next: unknown }[] = [];
  await page.route("**/api/issues/*/edit", async (route) => {
    const body = route.request().postDataJSON() as { idempotencyKey: string; next: unknown };
    sent.push({ key: body.idempotencyKey, number: Number(/\/issues\/(\d+)\//.exec(route.request().url())![1]), next: body.next });
    await route.fulfill({ status: 202, contentType: "application/json", json: { entry: { id: body.idempotencyKey, status: "pending", error: null, next: body.next } } });
  });
  await page.route("**/api/outbox*", (route) =>
    route.fulfill({
      contentType: "application/json",
      // Done rows are not listed; failed and conflicting ones are.
      json: {
        entries: sent
          .map((s) => ({ id: s.key, issueNodeId: "x", op: "update", field: "priority", idempotencyKey: `alice:${s.key}`, remote: null, next: s.next, ...later(s.number) }))
          .filter((e) => e.status !== "done"),
      },
    }),
  );
  return sent;
}

test("queued edits are not reported as done, and one that fails later is reported with Show failed", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  // The first edit (#100) fails in the outbox; the second (#101) is saved.
  await queueEdits(page, (n) => (n === 100 ? { status: "failed", error: "Resource not accessible by personal access token" } : { status: "done", error: null }));
  await page.goto("/issues");
  for (const n of [100, 101]) await page.getByRole("checkbox", { name: `Select #${n}` }).check();
  await page.getByRole("toolbar", { name: "Bulk Edit" }).getByRole("button", { name: "Priority" }).click();
  await page.getByRole("option", { name: /Low/ }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: /Set Priority to Low.*: 2 still saving to GitHub/ })).toBeVisible();
  await expect(page.locator("[data-toast]").filter({ hasText: /issues done/ })).toHaveCount(0);
  const late = page.locator("[data-toast]").filter({ hasText: /Set Priority to Low.*: 1 of 2 couldn't be saved \(#100\): Resource not accessible/ });
  await expect(late).toBeVisible({ timeout: 25_000 });
  await late.getByRole("button", { name: "Show Failed" }).click();
  await expect(page.locator("[data-issue]")).toHaveCount(1);
  await expect(page.locator('[data-issue="100"]')).toBeVisible();
  await context.close();
});

test("queued edits that are all saved later say so", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await queueEdits(page, () => ({ status: "done", error: null }));
  await page.goto("/issues");
  for (const n of [100, 101]) await page.getByRole("checkbox", { name: `Select #${n}` }).check();
  await page.getByRole("toolbar", { name: "Bulk Edit" }).getByRole("button", { name: "Priority" }).click();
  await page.getByRole("option", { name: /Low/ }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: /: 2 still saving to GitHub/ })).toBeVisible();
  await expect(page.locator("[data-toast]").filter({ hasText: /Set Priority to Low.*: 2 saved to GitHub/ })).toBeVisible({ timeout: 25_000 });
  await context.close();
});
