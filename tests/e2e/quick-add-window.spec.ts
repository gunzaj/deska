import { expect, test } from "@playwright/test";
import { as, fillQuickAdd } from "./helpers";

// D12: the floating quick-add page (/quick-add) in a plain browser: the same
// parser as in-app quick add, no app shell, Enter saves. (Inside the desktop
// app the same page runs in the global-shortcut window; tests/electron.)

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test("Enter saves the parsed task; the page has no app shell", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Call the dentist");
  await page.goto("/quick-add");
  await expect(page.getByRole("navigation")).toHaveCount(0);
  const input = await fillQuickAdd(page, `${title} tomorrow 3pm high`);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST");
  await input.press("Enter");
  expect((await saved).status()).toBe(201);
  const tasks = (await (await page.request.get("/api/tasks")).json()).tasks as { title: string; dueDate: string | null; dueTime: string | null; priority: number }[];
  const t = tasks.find((x) => x.title === title);
  expect(t, "saved with its parsed title").toBeTruthy();
  expect(t).toMatchObject({ dueTime: "15:00", priority: 2 });
  expect(t!.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await context.close();
});

test("an empty title is not saved; Esc outside the desktop app does nothing", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/quick-add");
  let posted = false;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/tasks") && r.method() === "POST") posted = true;
  });
  const input = await fillQuickAdd(page, "tomorrow");
  await input.press("Enter");
  await input.press("Escape");
  // The form refused the empty title: Add task stays disabled and nothing was
  // sent, so there is nothing more to wait for.
  await expect(page.getByRole("button", { name: "Add task" })).toBeDisabled();
  expect(posted).toBe(false);
  await expect(input).toBeVisible();
  await context.close();
});

test("every property can be set with the mouse; a pick wins over the typed word", async ({ browser }) => {
  const { context, page } = await as(browser);
  const projectName = unique("Mouse project");
  const labelName = unique("mouse-label").replace(/\s+/g, "-");
  const project = (await (await page.request.post("/api/task-projects", { data: { name: projectName } })).json()) as { id: string };
  const label = (await (await page.request.post("/api/task-labels", { data: { name: labelName } })).json()) as { id: string };
  const title = unique("Water the plants");
  await page.goto("/quick-add");
  // "low" is parsed; the priority picker below overrides it.
  await fillQuickAdd(page, `${title} low`);
  await expect(page.getByLabel("Recognised properties")).toContainText("P4 Low");
  await expect(page.getByRole("button", { name: "Priority: P4 Low" })).toBeVisible();

  // A day of the month grid, then the time and the repeat under it.
  const schedule = page.getByRole("dialog", { name: "Schedule" });
  await page.getByRole("button", { name: "Set due date" }).click();
  await schedule.getByLabel("Type a date").fill("2030-03-04");
  await schedule.locator('[data-date="2030-03-04"]').click();
  await expect(schedule).toHaveCount(0);
  await page.getByRole("button", { name: /^Due date:/ }).click();
  await schedule.getByLabel("Due time").fill("09:30");
  await schedule.getByRole("button", { name: "Set repeat" }).click();
  await page.getByRole("group", { name: "Repeat options" }).getByRole("button", { name: /^Every week on/ }).click();
  await page.keyboard.press("Escape");
  await expect(schedule).toHaveCount(0);
  await page.getByRole("button", { name: "Priority: P4 Low" }).click();
  await page.getByRole("option", { name: "P1 · Urgent" }).click();
  await page.getByRole("button", { name: "Project: Inbox" }).click();
  await page.getByRole("option", { name: projectName }).click();
  await page.getByRole("button", { name: "Labels" }).click();
  await page.getByRole("option", { name: labelName }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: `Project: ${projectName}` })).toBeVisible();

  const saved = page.waitForResponse((r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Add task" }).click();
  expect((await saved).status()).toBe(201);
  const tasks = (await (await page.request.get("/api/tasks")).json()).tasks as Record<string, unknown>[];
  const t = tasks.find((x) => x.title === title);
  expect(t, "saved with the typed title").toBeTruthy();
  expect(t).toMatchObject({ dueTime: "09:30", priority: 1, projectId: project.id, labels: [label.id] });
  expect(t!.recurrence).toMatchObject({ rule: "FREQ=WEEKLY;BYDAY=MO" });
  expect(t!.dueDate).toMatch(/^2030-03-/);
  await context.close();
});

test("the window shows the same form as the in-app quick add", async ({ browser }) => {
  const { context, page } = await as(browser);
  const controls = async (root: ReturnType<typeof page.locator>) => ({
    task: await root.getByRole("combobox", { name: "Task" }).count(),
    due: await root.getByRole("button", { name: "Set due date" }).count(),
    priority: await root.getByRole("button", { name: /^Priority:/ }).count(),
    project: await root.getByRole("button", { name: /^Project:/ }).count(),
    labels: await root.getByRole("button", { name: "Labels" }).count(),
    description: await root.getByRole("button", { name: "+ Description" }).count(),
    ai: await root.locator("[data-ai-assist]").count(),
    another: await root.getByRole("button", { name: "Add another" }).count(),
    add: await root.getByRole("button", { name: "Add task" }).count(),
  });
  await page.goto("/quick-add");
  await expect(page.getByRole("combobox", { name: "Task" })).toBeVisible();
  const floating = await controls(page.locator("[data-quick-add]"));
  await page.goto("/tasks");
  // The sidebar's +.
  await page.getByRole("navigation").getByRole("button", { name: "New task" }).click();
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog.getByRole("combobox", { name: "Task" })).toBeVisible();
  expect(floating).toEqual(await controls(dialog));
  expect(Object.values(floating).every((n) => n === 1)).toBe(true);
  await context.close();
});

test("Settings' Desktop page explains itself in a browser", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/settings/desktop");
  await expect(page.getByRole("heading", { name: "Desktop" })).toBeVisible();
  await expect(page.getByText("set in the Deska desktop app")).toBeVisible();
  // None of the desktop controls exist outside the app.
  await expect(page.locator("[data-testid=shortcut-capture]")).toHaveCount(0);
  await context.close();
});
