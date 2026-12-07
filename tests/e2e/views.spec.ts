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
  await newMenu(page, "view");
  await expect(page).toHaveURL(/\/views\/new$/);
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
