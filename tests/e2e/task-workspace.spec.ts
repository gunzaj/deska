import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { as, showOnlyTask } from "./helpers";
import { addDays } from "../../lib/tasks/dates";

test("All Tasks shows only open work, including subtasks, with no progress or completed toggle", async ({ browser }) => {
  const { page, context } = await as(browser);
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  const projectId = crypto.randomUUID();
  const archived = crypto.randomUUID();
  const template = {
    priority: 4, labels: [], links: [], meetings: [], reminders: [], description: "", projectId: null,
    dueDate: null, parentId: null, completedAt: null, createdAt: new Date().toISOString(),
  };
  const tasks = [
    { id: "a", title: "Fix widgets", dueDate: addDays(today, -1) },
    { id: "b", title: "Check widgets", dueDate: today, parentId: "a" },
    { id: "c", title: "Test widgets", dueDate: addDays(today, 40), projectId },
    { id: "d", title: "Plan widgets" },
    { id: "g", title: "Check contrast", dueDate: addDays(today, 1) },
    { id: "e", title: "Finished widgets", completedAt: new Date().toISOString(), projectId },
    { id: "f", title: "Archived widgets", projectId: archived },
  ].map((task) => ({ ...template, ...task }));
  const projects = [{ id: projectId, name: "Widgets", color: "blue", archived: false }, { id: archived, name: "Old", color: "grey", archived: true }];
  await page.route("**/api/tasks", (route) => route.fulfill({ json: { tasks, projects, sections: [], labels: [] } }));
  const queries: string[] = [];
  await page.route("**/api/tasks/progress?*", (route) => {
    queries.push(route.request().url());
    return route.fulfill({ json: { done: 2 } });
  });
  await page.goto("/tasks/all");
  await expect(page.locator("[data-open-count]")).toHaveText("5 open");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /All Tasks/ })).toContainText("5");
  await expect(page.locator("[data-task-row]")).toHaveCount(5);
  for (const name of ["Overdue", "Today", "Upcoming", "No date"]) {
    await expect(page.getByRole("region", { name, exact: true }).locator("[data-task-row]")).toHaveCount(name === "Upcoming" ? 2 : 1);
  }
  const audit = await new AxeBuilder({ page }).include("[data-task-density]").analyze();
  expect(audit.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);
  await expect(page.getByRole("button", { name: "Show Completed" })).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.getByRole("button", { name: "List appearance" }).click();
  await expect(page.getByText("Show daily progress")).toHaveCount(0);
  await page.getByLabel("Compact", { exact: true }).check();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("[data-task-density]")).toHaveAttribute("data-task-density", "compact");
  expect(queries).toEqual([]);

  await page.goto("/tasks/today");
  await expect(page.getByRole("progressbar", { name: "Daily progress" })).toHaveAttribute("aria-valuemax", "4");
  expect(queries[0]).toContain(`today=${today}`);
  await page.getByRole("button", { name: "List appearance" }).click();
  await page.getByLabel("Show daily progress").uncheck();
  await page.reload();
  await expect(page.locator("[data-task-row]")).toHaveCount(2);
  await expect(page.getByRole("progressbar")).toHaveCount(0);

  await page.goto(`/tasks/p/${projectId}`);
  await expect(page.locator("[data-task-row]")).toHaveCount(1);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.getByRole("button", { name: "List appearance" }).click();
  await page.getByLabel("Track this project").check();
  await expect(page.getByRole("progressbar", { name: "Project progress" })).toHaveAttribute("aria-valuemax", "3");
  expect(queries.at(-1)).toContain(`projectId=${projectId}`);
  await context.close();
});

test("All Tasks count follows completion and Undo without showing a completed row", async ({ browser }) => {
  const { page, context } = await as(browser);
  const title = `Review widgets ${crypto.randomUUID()}`;
  const created = await page.request.post("/api/tasks", { data: { title } });
  expect(created.status()).toBe(201);
  const { task } = await created.json();
  await showOnlyTask(page, task.id);
  await page.goto("/tasks/all");
  const count = page.locator("[data-open-count]");
  await expect(count).toHaveText("1 open");
  await page.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  await expect(count).toHaveText("0 open");
  await expect(page.locator("[data-task-row]")).toHaveCount(0);
  await page.locator("[data-toast]").getByRole("button", { name: "Undo" }).click();
  await expect(count).toHaveText("1 open");
  await context.close();
});
