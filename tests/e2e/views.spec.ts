import { expect, test, type Browser } from "@playwright/test";
import { as as asUser, newMenu } from "./helpers";

// Copy view / Import view (SPEC §4.2, D7) through the UI, on the mocked server.

const as = (browser: Browser, login = "alice") => asUser(browser, login, { permissions: ["clipboard-read", "clipboard-write"] });

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test("a copied view imports as a new view with the same filters and layout; there is no sharing", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = unique("Open bugs board");
  const created = await page.request.post("/api/views", {
    data: { id: "", name, layout: "board", filters: [{ field: "state", op: "in", values: ["open"] }], sort: [{ field: "updated", dir: "desc" }], groupBy: "status" },
  });
  expect(created.status()).toBe(200);
  const source = (await created.json()) as { id: string };

  await page.goto(`/views/${source.id}`);
  // No visibility mark or toggle: a view is local.
  await expect(page.getByTitle(/Shared view|Personal view/)).toHaveCount(0);
  await page.getByRole("button", { name: "View options" }).click();
  await expect(page.getByRole("option", { name: /Share with team|Make personal/ })).toHaveCount(0);
  await page.getByRole("option", { name: "Copy View" }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(text)).toMatchObject({ kind: "deska-view", view: { name, layout: "board" } });

  await page.goto("/views");
  await page.getByRole("button", { name: "Import View" }).click();
  const dialog = page.getByRole("dialog", { name: "Import View" });
  await dialog.getByLabel("View text").fill("not a view");
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog.getByRole("alert")).toContainText("isn't a Deska view");
  await dialog.getByLabel("View text").fill(text);
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(page).toHaveURL(/\/views\/v-/);
  await expect(page.url()).not.toContain(source.id);

  const views = (await (await page.request.get("/api/views")).json()) as { id: string; name: string; layout: string; groupBy?: string }[];
  const copies = views.filter((v) => v.name === name);
  expect(copies).toHaveLength(2);
  expect(new Set(copies.map((v) => `${v.layout}/${v.groupBy}`))).toEqual(new Set(["board/status"]));
  await context.close();
});

// DESIGN-PASS-2 §9: the sidebar's "+" moved into the window's New menu.
test("New › New View opens the New View page; the saved view is listed under Views", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = unique("Sidebar view");
  await page.goto("/home");
  const views = page.getByRole("navigation", { name: "Main" }).locator('[data-sidebar-section="Views"]');
  await expect(views.getByRole("link", { name: "New View" })).toHaveCount(0);
  // Under `next dev` the first push sometimes loses a request to a 404 (a page the dev
  // server is building again) and the address stays put; opening the page directly never
  // does. Choose the item again.
  await expect(async () => {
    if (!page.url().endsWith("/views/new")) await newMenu(page, "view");
    await expect(page).toHaveURL(/\/views\/new$/, { timeout: 5_000 });
  }).toPass();
  await expect(page.getByRole("heading", { name: "New View", level: 1 })).toBeVisible();
  await page.locator("main").getByRole("button", { name: "Save View" }).click();
  const dialog = page.getByRole("dialog", { name: "Save as View" });
  await dialog.getByLabel("View name").fill(name);
  await dialog.getByRole("button", { name: "Save View" }).click();
  await page.waitForURL(/\/views\/(?!new$)[^/]+$/);
  await expect(views.getByRole("link", { name })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").pop()!;
  await page.request.delete(`/api/views?id=${encodeURIComponent(id)}`);
  await context.close();
});

// DESIGN-PASS-2 §9: table columns can be resized, and the view keeps the widths.
test("a table column is resized by drag and by keyboard, the view saves the width, and a double-click puts it back", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = unique("Wide table");
  const created = await page.request.post("/api/views", {
    data: { id: "", name, layout: "table", filters: [{ field: "state", op: "in", values: ["open"] }], sort: [{ field: "updated", dir: "desc" }], columns: ["id", "status", "priority", "updated"] },
  });
  expect(created.status()).toBe(200);
  const { id } = (await created.json()) as { id: string };
  const stored = async () => ((await (await page.request.get("/api/views")).json()) as { id: string; columnWidths?: Record<string, number> }[]).find((v) => v.id === id)?.columnWidths;
  const widthOf = async (column: string) => Math.round((await page.locator(`[role="columnheader"][data-column="${column}"]`).boundingBox())!.width);

  await page.goto(`/views/${id}`);
  const table = page.getByRole("table");
  await expect(table.locator("[data-issue]").first()).toBeVisible();
  const status = table.getByRole("separator", { name: "Resize Status column" });
  await expect(status).toHaveAttribute("aria-valuenow", "150");
  expect(await widthOf("status")).toBe(150);
  const save = page.locator("main").getByRole("button", { name: "Save", exact: true });
  await expect(save).toHaveCount(0);

  // Drag the right edge of Status 70 px to the right: the header and every cell follow.
  const grip = (await status.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 40, grip.y + grip.height / 2, { steps: 4 });
  expect(await widthOf("status")).toBe(190);
  await page.mouse.move(grip.x + grip.width / 2 + 70, grip.y + grip.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(status).toHaveAttribute("aria-valuenow", "220");
  expect(await widthOf("status")).toBe(220);
  const cellUnder = await page.evaluate(() => {
    const head = document.querySelector('[role="columnheader"][data-column="status"]')!.getBoundingClientRect();
    const cells = [...document.querySelectorAll("[data-issue]")[0]!.querySelectorAll('[role="cell"]')].map((c) => c.getBoundingClientRect());
    return cells.filter((c) => Math.abs(c.left - head.left) < 1).map((c) => Math.round(c.width));
  });
  expect(cellUnder).toEqual([220]);
  // A drag does not sort the column, and the view is now modified: nothing is stored until Save.
  await expect(table.getByRole("button", { name: /^Status, sort/ })).toHaveCount(0);
  expect(await stored()).toBeUndefined();
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await stored()).toEqual({ status: 220 });

  // The keyboard: the handle is a Tab stop; the arrows step, and nothing else on the page moves.
  const priority = table.getByRole("separator", { name: "Resize Priority column" });
  await priority.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(priority).toHaveAttribute("aria-valuenow", "142");
  await page.keyboard.press("ArrowLeft");
  await expect(priority).toHaveAttribute("aria-valuenow", "126");
  expect(await widthOf("priority")).toBe(126);
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await stored()).toEqual({ status: 220, priority: 126 });

  // A reload draws the saved widths.
  await page.reload();
  await expect(table.locator("[data-issue]").first()).toBeVisible();
  expect(await widthOf("status")).toBe(220);
  expect(await widthOf("priority")).toBe(126);

  // Double-click one handle: that column is standard again. The Display menu resets the rest.
  await table.getByRole("separator", { name: "Resize Status column" }).dblclick();
  await expect(table.getByRole("separator", { name: "Resize Status column" })).toHaveAttribute("aria-valuenow", "150");
  expect(await widthOf("priority")).toBe(126);
  await page.getByRole("button", { name: "Display" }).click();
  await page.locator("[data-reset-column-widths]").click();
  await expect(page.locator("[data-reset-column-widths]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await widthOf("priority")).toBe(110);
  await save.click();
  await expect(save).toHaveCount(0);
  expect(await stored()).toBeUndefined();

  await page.request.delete(`/api/views?id=${encodeURIComponent(id)}`);
  await context.close();
});

test("a view that could not be saved says so and keeps the dialog with the name", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route("**/api/views", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fallback()));
  await page.goto("/views/new");
  const dialog = page.getByRole("dialog", { name: "Save as View" });
  // A click before the page hydrated opens nothing.
  await expect(async () => {
    await page.locator("main").getByRole("button", { name: "Save View" }).click();
    await expect(dialog).toBeVisible({ timeout: 1_500 });
  }).toPass();
  await dialog.getByLabel("View name").fill("Kept name");
  await dialog.getByRole("button", { name: "Save View" }).click();
  await expect(page.getByText("Could not save this view")).toBeVisible();
  await expect(dialog.getByLabel("View name")).toHaveValue("Kept name");
  await context.close();
});
