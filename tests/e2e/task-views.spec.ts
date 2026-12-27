import { expect, test } from "@playwright/test";
import { as, newMenu } from "./helpers";

// Item 12: saved task views. The store lives for the whole dev server, so every
// test uses a unique view and task title.

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// A test that fails before its own Delete would leave its view in every later
// spec's sidebar (a stray "Urgent today …" link, issue #6): remove them all.
test.afterEach(async ({ request }) => {
  const headers = { "x-e2e-login": "alice" };
  const body = await (await request.get("/api/views?kind=tasks", { headers })).json();
  const views = (Array.isArray(body) ? body : (body.views ?? [])) as { id: string; name: string }[];
  for (const v of views) await request.delete(`/api/views?kind=tasks&id=${encodeURIComponent(v.id)}`, { headers });
});

test("saving a task view puts it after Completed and opens it with its filters", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = unique("Urgent today");
  const mine = unique("Call the dentist");
  const other = unique("Read a book");
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  expect((await page.request.post("/api/tasks", { data: { title: mine, dueDate: today, priority: 1 } })).status()).toBe(201);
  expect((await page.request.post("/api/tasks", { data: { title: other, priority: 4 } })).status()).toBe(201);

  await page.goto("/tasks");
  const nav = page.getByRole("navigation", { name: "Main" });
  // Built-in lists come first, then saved views (none yet).
  await expect(nav.getByRole("link", { name: "Completed" })).toBeVisible();
  await newMenu(page, "task-view");
  const dialog = page.getByRole("dialog", { name: "Save View" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("View name").fill(name);
  await dialog.getByLabel("Project").selectOption("none");
  await dialog.getByLabel("Priority").selectOption("1");
  await dialog.getByLabel("Due").selectOption("today");
  await dialog.getByRole("button", { name: "Save View" }).click();

  await page.waitForURL(/\/tasks\/views\//);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: mine })).toBeVisible();
  await expect(page.getByText(other)).toHaveCount(0);
  await expect(nav.getByRole("link", { name })).toBeVisible();
  // Saved views follow the built-in task lists.
  await expect.poll(() => nav.locator('[data-sidebar-section="Tasks"]').getByRole("link").evaluateAll((els) => els.slice(0, 6).map((e) => e.querySelector("span")?.textContent ?? ""))).toEqual(["Inbox", "All Tasks", "Today", "Upcoming", "Completed", name]);

  // It survives a reload: the view is in the sidebar and its filter still runs.
  await page.reload();
  await expect(nav.getByRole("link", { name })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: mine })).toBeVisible();

  // Deleting the view leaves the tasks alone and returns to Inbox.
  await page.getByRole("button", { name: "Delete View" }).click();
  await page.getByRole("dialog", { name: "Delete View" }).getByRole("button", { name: "Delete" }).click();
  await page.waitForURL(/\/tasks$/);
  await expect(nav.getByRole("link", { name })).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: mine })).toBeVisible();
  await context.close();
});

test("a saved view can be renamed and its filters changed; Cancel changes nothing", async ({ browser }) => {
  const { context, page } = await as(browser);
  const mine = unique("Water the plants");
  const label = unique("garden").replace(/\s+/g, "-");
  expect((await page.request.post("/api/tasks", { data: { title: mine, priority: 3, labels: [label] } })).status()).toBe(201);
  const before = unique("Urgent");
  const view = (await (await page.request.post("/api/views", { data: { kind: "tasks", name: before, filter: { priority: 1, due: "today" } } })).json()) as { id: string };
  await page.goto(`/tasks/views/${view.id}`);
  await expect(page.getByRole("heading", { name: before, level: 1 })).toBeVisible();
  await expect(page.getByText(mine)).toHaveCount(0);

  const dialog = page.getByRole("dialog", { name: "Edit View" });
  const edit = page.getByRole("button", { name: "Edit View…" });
  await edit.click();
  // It opens with what the view has.
  await expect(dialog.getByLabel("View name")).toHaveValue(before);
  await expect(dialog.getByLabel("Priority")).toHaveValue("1");
  await expect(dialog.getByLabel("Due")).toHaveValue("today");
  await dialog.getByLabel("View name").fill("Never saved");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await edit.click();
  await expect(dialog.getByLabel("View name")).toHaveValue(before);

  const after = unique("Garden");
  await dialog.getByLabel("View name").fill(after);
  await dialog.getByLabel("Priority").selectOption("3");
  await dialog.getByLabel("Due").selectOption("any");
  await dialog.getByLabel("Label").selectOption({ label });
  await dialog.getByRole("button", { name: "Save Changes" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: after, level: 1 })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: mine })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: after })).toBeVisible();
  await expect(nav.getByRole("link", { name: before })).toHaveCount(0);

  // The same view, not a second one.
  const views = (await (await page.request.get("/api/views?kind=tasks")).json()) as { id: string; name: string; filter: Record<string, unknown> }[];
  expect(views.filter((v) => v.id === view.id)).toMatchObject([{ name: after, filter: { priority: 3 } }]);
  expect(views.some((v) => v.name === before)).toBe(false);
  await context.close();
});

test("a view of a deleted label says so, and keeps it until another is chosen", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = unique("Old label");
  const view = (await (await page.request.post("/api/views", { data: { kind: "tasks", name, filter: { labelId: "gone" } } })).json()) as { id: string };
  await page.goto(`/tasks/views/${view.id}`);
  await page.getByRole("button", { name: "Edit View…" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit View" });
  await expect(dialog.getByLabel("Label")).toHaveValue("gone");
  await expect(dialog.getByLabel("Label").locator("option:checked")).toHaveText("Deleted label");
  await context.close();
});
