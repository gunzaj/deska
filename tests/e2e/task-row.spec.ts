import { expect, test } from "@playwright/test";
import { as, showOnlyTask } from "./helpers";

test("edit a task's priority, project and first due date without opening the panel", async ({ browser }) => {
  const { context, page } = await as(browser);
  const stamp = Date.now().toString(36);
  const name = `Widgets ${stamp}`;
  const project = await (await page.request.post("/api/task-projects", { data: { name } })).json();
  const { task } = await (await page.request.post("/api/tasks", { data: { title: `Check widgets ${stamp}` } })).json();
  await showOnlyTask(page, task.id);
  await page.goto("/tasks/all");
  const row = page.locator(`[data-task-row="${task.id}"]`);
  const priority = row.getByRole("button", { name: /^Set priority:/ });
  await priority.press("Enter");
  await page.getByPlaceholder("Priority…").press("Escape");
  await expect(priority).toBeFocused();
  await priority.press("Enter");
  await page.getByPlaceholder("Priority…").press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(priority).toHaveAccessibleName("Set priority: P2 High");

  await row.hover();
  await row.getByRole("button", { name: "Move to project: Inbox" }).click();
  await page.getByPlaceholder("Move to project…").fill(name);
  await page.getByRole("option", { name, exact: true }).click();
  await expect(row).toContainText(name);
  await row.getByRole("button", { name: "Set due date" }).click();
  await page.getByRole("dialog", { name: "Set due date" }).getByRole("button", { name: /Tomorrow/ }).click();
  await expect(row.locator("[data-reschedule]")).toContainText("Tomorrow");
  await expect(page.getByRole("complementary", { name: "Task", exact: true })).toHaveCount(0);
  const height = () => row.evaluate((el) => el.getBoundingClientRect().height);
  const comfortable = await height();
  await page.getByRole("button", { name: "List appearance" }).click();
  await page.getByRole("radio", { name: "Compact" }).check();
  await expect.poll(height).toBeLessThan(comfortable);
  await expect.poll(async () => (await (await page.request.get(`/api/tasks/${task.id}`)).json()).task).toMatchObject({
    priority: 2, projectId: project.id, dueDate: expect.any(String),
  });
  await context.close();
});
