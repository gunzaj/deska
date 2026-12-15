import { expect, test } from "@playwright/test";
import type { Task } from "../../lib/tasks/model";
import { as } from "./helpers";

test("sidebar keeps project colors, keyboard actions and named rail counts", async ({ browser }) => {
  const { context, page } = await as(browser);
  const name = "👩🏽‍💻 Widgets";
  const longName = "Urgent today across all widget projects and milestones";
  await page.route("**/api/views?kind=tasks", (route) => route.fulfill({ json: [{ id: "urgent", name: longName, filters: {} }] }));
  await page.route("**/api/tasks", async (route) => {
    const projects = [name, "Widgets"].map((name, position) => ({
      id: `widgets-${position}`, name, color: "blue", position, archived: false, source: null,
    }));
    const now = new Date().toISOString();
    const tasks = [{
      id: "widget", title: "Review widgets", projectId: "widgets-0", labels: [], links: [], reminders: [], meetings: [],
      creator: "local", parentId: null, sectionId: null, description: "", priority: 4, position: 0,
      dueDate: "2020-01-01", dueTime: null, dueTz: null, durationMin: null, recurrence: null,
      createdAt: now, updatedAt: now, completedAt: null, completedBy: null,
    } satisfies Task];
    await route.fulfill({ json: { tasks, projects, labels: [], sections: [] } });
  });
  await page.goto("/tasks");
  const nav = page.getByRole("navigation", { name: "Main" });
  const project = nav.locator('[href="/tasks/p/widgets-0"]');
  await expect(project).toHaveAccessibleName(`${name} 1`);
  await expect(project.locator("> [aria-hidden]")).toHaveText("👩🏽‍💻");
  for (const link of [project, nav.locator('[href="/tasks/p/widgets-1"]')]) {
    await expect(link.locator("> [aria-hidden]")).toHaveAttribute("title", /emoji/);
    await expect(link.locator("[style*='background']")).toHaveCSS("background-color", "rgb(0, 144, 255)");
  }
  const inbox = nav.getByRole("link", { name: "Inbox" });
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect(inbox).toHaveCSS("font-size", "13px");
  const row = nav.locator('[data-nav-item="/tasks"] + [data-nav-item="/tasks/all"]');
  const view = nav.getByText(longName);
  const edge = page.getByRole("separator", { name: "Resize sidebar" });
  for (const width of [232, 184]) {
    if (width === 184) await edge.press("Home");
    await expect(edge).toHaveAttribute("aria-valuenow", String(width));
    await expect(view).toHaveCSS("text-overflow", "ellipsis");
    expect(await view.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    for (const item of [row, nav.locator('[data-nav-item="/tasks/today"]')]) {
      await expect(item.getByText("1")).toBeInViewport({ ratio: 1 });
    }
    expect(await nav.evaluate((el) => el.scrollWidth)).toBe(await nav.evaluate((el) => el.clientWidth));
  }
  const star = row.getByRole("button", { name: "Favorite" });
  await expect(star).toHaveCSS("opacity", "0");
  await row.hover();
  await expect(star).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  await row.getByRole("link").focus();
  await page.keyboard.press("Tab");
  await expect(star).toBeFocused();
  await expect(star).toHaveCSS("opacity", "1");
  await expect(row.getByText("1")).toHaveCSS("opacity", "0");
  await page.getByRole("button", { name: "Collapse Sidebar to Icons" }).click();
  await expect(row.getByRole("link")).toHaveAttribute("title", "All Tasks (1)");
  await expect(row.getByRole("link")).toHaveAccessibleName("All Tasks 1");
  await expect(star).toHaveCount(0);
  await expect(project).toHaveCount(0);
  await context.close();
});
