import { expect, test } from "@playwright/test";
import { as, newMenu } from "./helpers";

// Task fixes (FIX-SPEC group 5) that need a browser. Unique titles: the task store lives for the whole dev server.
const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test("T-6: a task can be dragged below the last one, and the order holds after a reload", async ({ browser }) => {
  const { context, page } = await as(browser);
  const project = await (await page.request.post("/api/task-projects", { data: { name: unique("Order"), color: "teal" } })).json();
  const ids: string[] = [];
  for (const title of ["First", "Second", "Third"]) {
    ids.push((await (await page.request.post("/api/tasks", { data: { title: `${title} ${project.id.slice(0, 4)}`, projectId: project.id } })).json()).task.id);
  }
  await page.goto(`/tasks/p/${project.id}`);
  const order = async () => page.locator("[data-task-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-task-row")));
  await expect.poll(order).toEqual(ids);
  await page.locator(`[data-task-row="${ids[0]}"]`).dragTo(page.locator("[data-end-drop]").first());
  await expect.poll(order).toEqual([ids[1], ids[2], ids[0]]);
  await page.reload();
  await expect.poll(order).toEqual([ids[1], ids[2], ids[0]]);
  await context.close();
});

test("T-7: a duplicate label name shows an alert in the dialog; a double Enter makes one label", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = unique("waiting").replace(/ /g, "-");
  await page.goto("/tasks");
  const open = async () => {
    await newMenu(page, "label");
    return page.getByRole("dialog", { name: "New Label" });
  };
  let dialog = await open();
  await dialog.getByLabel("Label name").fill(name);
  await dialog.getByLabel("Label name").press("Enter");
  await dialog.getByLabel("Label name").press("Enter").catch(() => undefined);
  await expect(dialog).toHaveCount(0);
  const labels = async () => ((await (await page.request.get("/api/tasks")).json()).labels as { name: string }[]).filter((l) => l.name === name);
  expect(await labels()).toHaveLength(1);
  await expect(page.getByRole("alert").filter({ hasText: "Could not" })).toHaveCount(0);

  dialog = await open();
  await dialog.getByLabel("Label name").fill(name.toUpperCase());
  await dialog.getByLabel("Label name").press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("already exists");
  expect(await labels()).toHaveLength(1);
  await context.close();
});

test("T-5: a completed task the store doesn't hold opens from Completed", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Oldest done");
  const oldest = (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id as string;
  await page.request.patch(`/api/tasks/${oldest}`, { data: { completed: true } });
  // The store holds only the newest 200 completions; leave this one out of its
  // load, as if 200 newer ones had pushed it out. (Making 201 real tasks took
  // minutes and left them in the shared store for every later spec, issue #6.)
  await page.route("**/api/tasks", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.tasks = (json.tasks as { id: string }[]).filter((t) => t.id !== oldest);
    await route.fulfill({ response: res, json });
  });
  await page.goto("/tasks/completed");
  await page.getByRole("button", { name: title, exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Task" });
  await expect(panel.getByLabel("Title")).toHaveValue(title);
  // Reopened from its panel, it shows as open there and in the lists at once.
  await panel.getByRole("checkbox", { name: `Mark "${title}" as not done` }).click();
  await expect(panel.getByRole("checkbox", { name: `Complete "${title}"` })).toBeVisible();
  await page.request.delete(`/api/tasks/${oldest}`);
  await context.close();
});

test("T-9: undoing a recurring completion closes the sub-tasks it reopened", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Weekly review");
  const parent = (await (await page.request.post("/api/tasks", { data: { title, dueDate: "2030-01-15", recurrence: { rule: "FREQ=WEEKLY", text: "every week" } } })).json()).task.id as string;
  const child = (await (await page.request.post("/api/tasks", { data: { title: `Sub ${title}`, parentId: parent } })).json()).task.id as string;
  await page.request.patch(`/api/tasks/${child}`, { data: { completed: true } });
  const done = async () => Boolean((await (await page.request.get(`/api/tasks/${child}`)).json()).task.completedAt);
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ hasText: title }).first();
  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  const toast = page.locator("[data-toast]").filter({ hasText: `Completed “${title}”` });
  await expect(toast).toContainText("2030-01-22");
  await expect.poll(done).toBe(false); // the sub-task reopened for the next occurrence
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(done).toBe(true);
  await context.close();
});

test("a toast with Undo waits while the pointer is on it (WCAG 2.2.1)", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Toast hold");
  await page.request.post("/api/tasks", { data: { title, dueDate: "2030-03-01" } });
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ hasText: title }).first();
  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  const toast = page.locator("[data-toast]").filter({ hasText: `Completed “${title}”` });
  await expect(toast).toBeVisible();
  await toast.hover();
  // Past the 6 s auto-dismiss: still there, because it is hovered.
  await page.waitForTimeout(7_000);
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(toast).toHaveCount(0);
  await context.close();
});

test("a list read while an edit is on its way does not put the old value back", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Late list");
  const id = (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id as string;
  await page.goto("/tasks");
  const row = page.locator(`[data-task-row="${id}"]`);
  await expect(row).toBeVisible();
  let saveNow = () => {};
  const mayEditSave = new Promise<void>((r) => (saveNow = r));
  let answered = false;
  await page.route(`**/api/tasks/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await mayEditSave;
    const response = await route.fetch();
    await route.fulfill({ response });
    answered = true;
  });
  // The list is read before the edit is saved, and its answer arrives after it.
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await expect.poll(() => answered).toBe(true);
    await page.waitForTimeout(500);
    await route.fulfill({ response });
  });
  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  await expect(row).toHaveCount(0);
  await page.evaluate(() => new BroadcastChannel("deska:tasks-changed").postMessage("created"));
  await page.waitForTimeout(300);
  saveNow();
  await page.waitForTimeout(1_500);
  await expect(row).toHaveCount(0);
  await context.close();
});

test("New Task (⌘N) while Quick Add is open keeps what is typed in it", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await page.keyboard.press("q");
  const field = page.getByRole("dialog", { name: "New Task" }).getByRole("combobox", { name: "Task" });
  await field.fill("half a thought");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "task.new" } })));
  await page.waitForTimeout(200);
  await expect(field).toHaveValue("half a thought");
  await context.close();
});

test("a task that can't be created says so in Quick Add, on any page, and keeps the line", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route("**/api/tasks", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) }) : route.fallback(),
  );
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await page.keyboard.press("q");
  const dialog = page.getByRole("dialog", { name: "New Task" });
  const field = dialog.getByRole("combobox", { name: "Task" });
  await field.fill("refused");
  await field.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("Could not create task: boom");
  await expect(field).toHaveValue("refused");
  await context.close();
});

test("Add Another leaves the keyboard in the line for the next task", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("One of two");
  await page.goto("/tasks");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Task" });
  const field = dialog.getByRole("combobox", { name: "Task" });
  await field.fill(title);
  await dialog.getByRole("button", { name: "Add Another" }).click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await page.keyboard.type("two");
  await expect(field).toHaveValue("two");
  await context.close();
});

test("a long list stays as far open as it was scrolled when a task in it changes", async ({ browser }) => {
  const { context, page } = await as(browser);
  const project = await (await page.request.post("/api/task-projects", { data: { name: unique("Long"), color: "teal" } })).json();
  const id = (await (await page.request.post("/api/tasks", { data: { title: unique("Real row"), projectId: project.id } })).json()).task.id as string;
  // 250 copies of it, in the browser's list only.
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    const real = json.tasks.find((t: { id: string }) => t.id === id);
    const copies = Array.from({ length: 250 }, (_, i) => ({ ...real, id: crypto.randomUUID(), title: `Copy ${i}`, position: real.position + i + 1 }));
    await route.fulfill({ response, json: { ...json, tasks: [...json.tasks, ...copies] } });
  });
  await page.goto(`/tasks/p/${project.id}`);
  const rows = page.locator("[data-task-row]");
  await expect(rows).toHaveCount(200);
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(251);
  await page.locator(`[data-task-row="${id}"]`).getByRole("checkbox").click();
  await expect(rows).toHaveCount(250);
  await page.waitForTimeout(300);
  await expect(rows).toHaveCount(250);
  await context.close();
});

test("Inbox filtered by a label that was deleted shows its tasks, not Inbox zero", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Still here");
  await page.request.post("/api/tasks", { data: { title } });
  // The menu needs a label to be there at all.
  await page.request.post("/api/task-labels", { data: { name: unique("kept").replace(/ /g, "-"), color: "blue" } });
  await page.goto(`/tasks?label=${crypto.randomUUID()}`);
  await expect(page.getByRole("combobox", { name: "Filter by label" })).toHaveValue("");
  await expect(page.getByRole("listitem").filter({ hasText: title })).toBeVisible();
  await context.close();
});

test("a task opened while another is being deleted stays open", async ({ browser }) => {
  const { context, page } = await as(browser);
  const titles = [unique("Deleted"), unique("Opened next")];
  const ids: string[] = [];
  for (const title of titles) ids.push((await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id as string);
  await page.route(`**/api/tasks/${ids[0]}`, async (route) => {
    if (route.request().method() === "DELETE") await page.waitForTimeout(800);
    return route.fallback();
  });
  await page.goto(`/tasks?task=${ids[0]}`);
  const panel = page.getByRole("complementary", { name: "Task" });
  await expect(panel.getByLabel("Title")).toHaveValue(titles[0]!);
  await panel.getByRole("button", { name: "Delete Task" }).click();
  await page.locator(`[data-task-row="${ids[1]}"]`).getByRole("button", { name: titles[1], exact: true }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: `Deleted “${titles[0]}”` })).toBeVisible();
  await expect(panel.getByLabel("Title")).toHaveValue(titles[1]!);
  await context.close();
});

test("Completed follows what is done in the task's panel", async ({ browser }) => {
  const { context, page } = await as(browser);
  const ids: string[] = [];
  for (const title of [unique("Reopened in the panel"), unique("Deleted in the panel")]) {
    const id = (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id as string;
    await page.request.patch(`/api/tasks/${id}`, { data: { completed: true } });
    ids.push(id);
  }
  await page.goto("/tasks/completed");
  const row = (i: number) => page.locator(`[data-completed-row="${ids[i]}"]`);
  const panel = page.getByRole("complementary", { name: "Task" });
  await row(0).getByRole("button").last().click();
  await panel.getByRole("checkbox", { name: /as not done/ }).first().click();
  await expect(row(0)).toHaveCount(0);
  // At this window width the panel lies over the list.
  await panel.getByRole("button", { name: "Close task" }).click();
  await row(1).getByRole("button").last().click();
  await panel.getByRole("button", { name: "Delete Task" }).click();
  await expect(row(1)).toHaveCount(0);
  await context.close();
});

test("the bell says which day a missed reminder was for", async ({ browser }) => {
  const { context, page } = await as(browser);
  const note = (id: string, title: string, missedAt: string | null) => ({ id, kind: "reminder", taskId: crypto.randomUUID(), title, createdAt: new Date().toISOString(), readAt: null, missedAt });
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { list: [note("a", "Pay rent", "2026-10-14T10:00:00Z"), note("b", "On time", null)], unread: 2 } }));
  await page.goto("/tasks");
  await page.getByRole("button", { name: "Notifications, 2 unread" }).click();
  const items = page.getByRole("list", { name: "Notifications" }).getByRole("listitem");
  await expect(items.filter({ hasText: "Pay rent" })).toContainText(/Missed reminder from 14 Oct/);
  await expect(items.filter({ hasText: "On time" })).not.toContainText("Missed");
  await context.close();
});
