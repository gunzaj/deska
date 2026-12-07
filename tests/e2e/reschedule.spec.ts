import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// Rescheduling from the task row: the due date is a button with a small menu.
// Unique titles: the task store lives for the whole dev server.
const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
};

test("the due date on a row reschedules the task without opening it, with Undo", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Reschedule me");
  const id = (await (await page.request.post("/api/tasks", { data: { title, dueDate: day(-3), dueTime: "15:00", tz: "UTC" } })).json()).task.id as string;
  const saved = async () => {
    const t = ((await (await page.request.get("/api/tasks")).json()).tasks as { id: string; dueDate: string | null; dueTime: string | null }[]).find((x) => x.id === id)!;
    return [t.dueDate, t.dueTime];
  };
  await page.goto("/tasks");
  const row = page.locator(`[data-task-row="${id}"]`);
  const chip = row.getByRole("button", { name: `Reschedule “${title}”` });
  const menu = page.getByRole("dialog", { name: "Reschedule" });

  // A quick date: the time stays, and the task's panel does not open.
  await chip.click();
  await menu.getByRole("button", { name: "Tomorrow" }).click();
  await expect(menu).toHaveCount(0);
  await expect(chip).toContainText("Tomorrow");
  await expect.poll(saved).toEqual([day(1), "15:00"]);
  expect(page.url()).not.toContain(id);

  // Undo puts the old date back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(saved).toEqual([day(-3), "15:00"]);

  // A day of the month grid.
  await chip.click();
  await menu.getByRole("button", { name: "Next month" }).click();
  await menu.getByRole("button", { name: /^\w+, 15 / }).click();
  await expect.poll(async () => (await saved())[0]).toMatch(/-15$/);
  expect(page.url()).not.toContain(id);

  // A typed date: Enter takes it.
  await chip.click();
  await menu.getByLabel("Type a date").fill("in 2 days");
  await menu.getByLabel("Type a date").press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(saved).toEqual([day(2), "15:00"]);
  expect(page.url()).not.toContain(id);

  // No date: the chip goes, and so does the time.
  await chip.click();
  await menu.getByRole("button", { name: "No Date" }).click();
  await expect(chip).toHaveCount(0);
  await expect.poll(saved).toEqual([null, null]);
  await context.close();
});

test("the due date in the task panel: a quick date, a typed date and time, the time and repeat under the grid, No date", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Pick a date");
  const id = (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id as string;
  const saved = async () => {
    const t = ((await (await page.request.get("/api/tasks")).json()).tasks as { id: string; dueDate: string | null; dueTime: string | null; recurrence: { text: string } | null }[]).find((x) => x.id === id)!;
    return [t.dueDate, t.dueTime, t.recurrence?.text ?? null];
  };
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });
  const due = panel.getByRole("button", { name: /^(Set Due Date|Due date:)/ });
  const menu = page.getByRole("dialog", { name: "Schedule" });
  const box = menu.getByLabel("Type a date");

  // A quick date: one click, the scheduler closes and the button says the day.
  await due.click();
  await expect(box).toBeFocused();
  // The down arrow walks from the box into the quick dates, the up arrow back.
  await box.press("ArrowDown");
  await expect(menu.getByRole("button", { name: "Today" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(box).toBeFocused();
  await menu.getByRole("button", { name: "Tomorrow" }).click();
  await expect(menu).toHaveCount(0);
  await expect(due).toHaveAccessibleName("Due date: Tomorrow");
  await expect.poll(saved).toEqual([day(1), null, null]);

  // A typed date and time are offered first; Enter takes them.
  await due.click();
  await box.fill("in 3 days 3pm");
  await expect(menu.locator("[data-typed-date]")).toHaveAttribute("data-typed-date", day(3));
  await box.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(saved).toEqual([day(3), "15:00", null]);

  // Text that isn't a date says so and saves nothing.
  await due.click();
  await box.fill("soonish");
  await box.press("Enter");
  await expect(box).toHaveAttribute("aria-invalid", "true");
  await expect(menu).toBeVisible();

  // The time and the repeat under the grid open their own pickers and leave the scheduler open.
  await menu.getByLabel("Due time").fill("09:30");
  await menu.getByRole("button", { name: "Set Repeat" }).click();
  await page.getByRole("group", { name: "Repeat options" }).getByRole("button", { name: "Every day" }).click();
  await expect(menu.getByRole("button", { name: "Repeats every day" })).toBeVisible();
  await expect.poll(saved).toEqual([day(3), "09:30", "every day"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(due).toHaveAccessibleName(/09:30, repeats every day$/);

  // The box shows the date alone, and a date typed over it keeps the time and the repeat.
  await due.click();
  await expect(box).not.toHaveValue(/09:30/);
  await box.fill("tomorrow");
  await box.press("Enter");
  await expect.poll(saved).toEqual([day(1), "09:30", "every day"]);

  // A day of the month grid.
  await due.click();
  await menu.getByRole("button", { name: "Next month" }).click();
  await menu.getByRole("button", { name: /^\w+, 15 / }).click();
  await expect.poll(async () => (await saved())[0]).toMatch(/-15$/);

  // No date takes the time with it.
  await due.click();
  await menu.getByRole("button", { name: "No Date" }).click();
  await expect(panel.getByRole("button", { name: "Set Due Date" })).toBeVisible();
  await expect.poll(async () => (await saved()).slice(0, 2)).toEqual([null, null]);
  await context.close();
});

test("the scheduler in the new task dialog: Tab stays in it, and Enter on an empty box picks nothing", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/my");
  await page.getByRole("heading", { name: "My Issues" }).click();
  await page.keyboard.press("q");
  const dialog = page.getByRole("dialog", { name: "New Task" });
  const input = dialog.getByRole("combobox", { name: "Task" });
  await expect(input).toBeFocused();
  const menu = page.getByRole("dialog", { name: "Schedule" });
  const box = menu.getByLabel("Type a date");

  // The scheduler is a portal outside the dialog; the dialog's focus trap must
  // not pull Tab back to its first field and shut the scheduler.
  await dialog.getByRole("button", { name: "Set Due Date" }).click();
  await expect(box).toBeFocused();
  await box.press("Tab");
  await expect(menu).toBeVisible();
  await expect(input).not.toBeFocused();
  expect(await menu.evaluate((m) => m.contains(document.activeElement))).toBe(true);

  // Enter on the empty box, with no date set, is not a choice of "no date":
  // a date typed in the title afterwards still counts.
  await box.focus();
  await box.press("Enter");
  await expect(menu).toHaveCount(0);
  const name = unique("Pay rent");
  await input.pressSequentially(`${name} tomorrow`);
  await expect(dialog.getByLabel("Recognised properties").getByText("Tomorrow")).toBeVisible();
  await input.press("Enter");
  const panel = page.getByRole("complementary", { name: "Task" });
  await expect(panel.getByLabel("Title")).toHaveValue(name);
  await expect(panel.getByRole("button", { name: /^Due date: Tomorrow/ })).toBeVisible();
  await context.close();
});
