import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// Settings → Local data (D8) against the database-backed e2e server. The final
// "Yes, Reset Everything" is never clicked here: the server's database is
// shared with the other specs (the route itself is covered by Vitest).

test("Reset everything asks twice, and Cancel changes nothing", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/data");
  await expect(page.getByRole("heading", { name: "Local data" })).toBeVisible();

  await page.getByRole("button", { name: "Reset Everything…" }).click();
  await expect(page.getByText("This deletes every task, project, label, saved view, snooze and watch on this Mac.")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Last chance. Reset everything now?")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Reset Everything…" })).toBeVisible();

  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "Inbox" }).first()).toBeVisible();
  await context.close();
});

test("Export downloads a JSON file and Import merges it without adding duplicates", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/data");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^deska-export-\d{4}-\d{2}-\d{2}\.json$/);

  const res = await page.request.get("/api/local-data/export");
  const buffer = Buffer.from(await res.body());
  await page.locator('input[type="file"]').setInputFiles({ name: "export.json", mimeType: "application/json", buffer });
  await expect(page.getByRole("status").filter({ hasText: "Imported 0 new rows" })).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from("not json") });
  await expect(page.getByRole("alert").filter({ hasText: "not valid JSON" })).toBeVisible();
  await context.close();
});

test("imported views show in the sidebar without a reload", async ({ browser }) => {
  const { context, page } = await as(browser);
  // The import and the views are answered here: the database is shared with the other specs.
  let imported = false;
  await page.route("**/api/local-data/import", (route) => {
    imported = true;
    return route.fulfill({ json: { added: 2, tables: { views: { rows: 2, added: 2, skipped: 0, remapped: 0 } } } });
  });
  await page.route("**/api/views", (route) => route.fulfill({ json: imported ? [{ id: "v-imported", name: "Imported board", layout: "board", filters: [], sort: [] }] : [] }));
  await page.route("**/api/views?kind=tasks", (route) => route.fulfill({ json: imported ? [{ id: "imported-tasks", kind: "tasks", name: "Imported today", filter: {} }] : [] }));
  try {
    await page.goto("/settings/data");
    await expect(page.getByRole("heading", { name: "Local data" })).toBeVisible();
    const sidebar = page.locator("[data-app-sidebar]");
    await expect(sidebar.locator('[href="/views/v-imported"]')).toHaveCount(0);
    await page.locator('input[type="file"]').setInputFiles({ name: "export.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await expect(page.getByRole("status").filter({ hasText: "Imported 2 new rows" })).toBeVisible();
    await expect(sidebar.locator('[href="/views/v-imported"]')).toHaveCount(1);
    await expect(sidebar.locator('[href="/tasks/views/imported-tasks"]')).toHaveCount(1);
  } finally {
    await context.close();
  }
});
