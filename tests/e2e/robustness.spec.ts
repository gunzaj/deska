import { expect, test } from "@playwright/test";
import { as } from "./helpers";

// A render error stays where it happened: a broken side panel shows a message
// inside its frame, a broken page shows one inside the shell, and an AI job the
// server no longer holds ends as failed instead of being polled forever. The
// broken answers are mocked in the browser; nothing on the server changes.

const TASK_ID = "44444444-4444-4444-8444-444444444444";
const JOB_ID = "55555555-5555-4555-8555-555555555555";

test("a task panel that fails to render shows a message with a retry, and the page behind it keeps working", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    // A task the store does not hold is read from the server. The first answer
    // has a shape the panel cannot render (no labels list); the next says the task is gone.
    let broken = true;
    await page.route(`**/api/tasks/${TASK_ID}`, (route) =>
      broken
        ? route.fulfill({ json: { task: { id: TASK_ID, title: "Broken task", description: "", labels: null }, descriptionHtml: "" } })
        : route.fulfill({ status: 404, json: { error: "No such task." } }),
    );
    await page.goto(`/tasks?task=${TASK_ID}`);
    const panel = page.getByRole("complementary", { name: "Task" });
    const failure = panel.locator("[data-panel-error]");
    await expect(failure).toContainText("This panel could not be shown");

    // The shell and the page behind the panel are still there and still answer.
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await expect(page.locator("[data-page-error]")).toHaveCount(0);
    await page.getByRole("button", { name: "New task" }).first().click();
    await expect(page.getByRole("dialog", { name: "New task" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "New task" })).toHaveCount(0);

    // Try again mounts the panel's content again, which asks the server again.
    broken = false;
    await failure.getByRole("button", { name: "Try again" }).click();
    await expect(panel).toContainText("Task not found");
    await expect(failure).toHaveCount(0);

    // The failed panel has its own close button.
    broken = true;
    await page.goto(`/tasks?task=${TASK_ID}`);
    await expect(failure).toBeVisible();
    await failure.getByRole("button", { name: "Close panel" }).click();
    await expect(panel).toHaveCount(0);
    await expect(page).not.toHaveURL(/task=/);
  } finally {
    await context.close();
  }
});

test("a page that fails to render keeps the shell: the sidebar still navigates and Try again shows the page", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    // An item without a task: the Completed page cannot render it.
    let broken = true;
    await page.route("**/api/tasks/completed", (route) => route.fulfill({ json: { items: broken ? [null] : [] } }));
    await page.goto("/tasks/completed");
    const failure = page.locator("[data-page-error]");
    await expect(failure).toContainText("This page could not be shown");
    // The shell is the one that was mounted: sidebar and main frame are still there.
    const sidebar = page.locator("aside").first();
    await expect(sidebar.getByRole("link", { name: /^Inbox/ })).toBeVisible();

    broken = false;
    await failure.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Nothing completed yet")).toBeVisible();
    await expect(failure).toHaveCount(0);

    // Leaving a failed page through the sidebar works too.
    broken = true;
    await page.goto("/tasks/completed");
    await expect(failure).toBeVisible();
    await sidebar.getByRole("link", { name: /^Inbox/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await expect(failure).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("a failed page clears when only its query changes, as it does when the path changes", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    let broken = true;
    await page.route("**/api/tasks/completed", (route) => route.fulfill({ json: { items: broken ? [null] : [] } }));
    await page.goto("/tasks/completed?from=a");
    const failure = page.locator("[data-page-error]");
    await expect(failure).toContainText("This page could not be shown");

    // Another tab on the same page, or a filter in the URL: same path, new query.
    broken = false;
    await page.evaluate(() => window.history.pushState(null, "", "/tasks/completed?from=b"));
    await expect(page.getByText("Nothing completed yet")).toBeVisible();
    await expect(failure).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("an AI job the server no longer has ends as failed instead of being polled forever", async ({ browser }) => {
  const { context, page } = await as(browser);
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  try {
    await page.route("**/api/issues/*/ask", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            json: {
              job: { id: JOB_ID, feature: "ask", subject: "102", state: "running", createdAt: "2026-11-10T09:00:00.000Z", finishedAt: null, error: null, resultId: null, result: null, batchId: null, provider: "openai", model: "tiny-model" },
            },
          })
        : route.fulfill({ json: { answer: null, ai: { ready: true, reason: null } } }),
    );
    // The job was pruned (or the server restarted): the poll gets the route's 404.
    let polls = 0;
    await page.route("**/api/ai/jobs/*", (route) => {
      polls++;
      return route.fulfill({ status: 404, json: { error: "No such AI job." } });
    });

    await page.goto("/issues/102");
    const section = page.getByRole("region", { name: "Ask about this issue" });
    await section.getByLabel("Your question").fill("Why does the app crash on start?");
    await section.locator("[data-ask-run]").click();

    await expect(section).toContainText("This request is no longer running. Try again.");
    // The poll stopped with the job, and nothing was thrown on the way.
    const after = polls;
    await page.waitForTimeout(2_500);
    expect(polls).toBe(after);
    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
  }
});
