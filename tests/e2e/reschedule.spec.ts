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

  // No date: the chip goes, and so does the time.
  await chip.click();
  await menu.getByRole("button", { name: "No date" }).click();
  await expect(chip).toHaveCount(0);
  await expect.poll(saved).toEqual([null, null]);
  await context.close();
});
