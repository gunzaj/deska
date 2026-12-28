import { expect, test, type Page } from "@playwright/test";
import { as, writesOn } from "./helpers";

// SPEC §4.9, AI4: "Ask" in the issue panel and "Ask About This List" on issue
// lists. The AI API routes are mocked in the browser (like AI1's spec), so the
// specs never touch the shared AI settings and never call a model. The server side
// (jobs, `ai_results`, references) is covered by Vitest.

const JOB_ID = "22222222-2222-4222-8222-222222222222";
const RESULT_ID = "33333333-3333-4333-8333-333333333333";
const DONE_AT = "2026-11-10T09:00:00.000Z";
const QUESTION = "Why does the app crash on start?";
const ANSWER = "The dashboard widget loads before the cache is ready, so the start screen crashes.";
const ANSWER_HTML = `<p>${ANSWER} See <a href="https://github.com/acme/widgets/issues/100">#100</a>.</p>`;
const LIST_QUESTION = "Which issues are about the dashboard?";
const LIST_ANSWER = "Two issues touch the dashboard: #101 and #102.";
const LIST_ANSWER_HTML = `<p>Two issues touch the dashboard: <a href="https://github.com/acme/widgets/issues/101">#101</a> and #102.</p>`;

const job = (state: "queued" | "running" | "done" | "error" | "cancelled") => ({
  id: JOB_ID,
  feature: "ask",
  subject: "102",
  state,
  createdAt: DONE_AT,
  finishedAt: state === "done" || state === "error" ? DONE_AT : null,
  error: null,
  resultId: state === "done" ? RESULT_ID : null,
  result: null,
  batchId: null,
  provider: "openai",
  model: "tiny-model",
});

/** The stored answer: a question, its sanitized HTML, references, model and time. */
function answerOf(question: string, answer: string, answerHtml: string, references: number[], fresh: boolean) {
  return {
    id: RESULT_ID,
    question,
    answer,
    answerHtml,
    references,
    provider: "openai",
    model: "tiny-model",
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    fresh,
  };
}

type SavedTask = { id: string; parentId: string | null; title: string; description: string; createdAt: string; links: { number: number }[] };

/** Read the in-memory task store through the real API (page.request bypasses page.route). */
async function savedTasks(page: Page): Promise<SavedTask[]> {
  return ((await (await page.request.get("/api/tasks")).json()) as { tasks: SavedTask[] }).tasks;
}

async function savedTask(page: Page, title: string): Promise<SavedTask | undefined> {
  return (await savedTasks(page)).find((t) => t.title === title);
}

/** A task's sub-tasks in the order the task panel lists them. */
async function subTasksOf(page: Page, parentId: string): Promise<SavedTask[]> {
  return (await savedTasks(page)).filter((t) => t.parentId === parentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The numbers the list GET asked for. */
type ListGet = { numbers: number[]; total: number };
/** The body the list POST sent. */
type ListPost = { question: string; numbers: number[]; total: number };

test("the issue panel answers a question and its references open inside Deska", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    let runs = 0;
    let dismissed = false;
    const posted: unknown[] = [];
    const outcomes: string[] = [];
    await page.route("**/api/issues/*/ask", async (route) => {
      const number = Number(new URL(route.request().url()).pathname.split("/")[3]);
      if (number !== 102) {
        // The other issues' panels stay clean after a reference is opened.
        await route.fulfill({ json: { answer: null, ai: { ready: false, reason: null } } });
        return;
      }
      if (route.request().method() === "POST") {
        runs++;
        posted.push(route.request().postDataJSON());
        await route.fulfill({ json: { job: job("running") } });
        return;
      }
      const stored = runs > 0 && !(runs === 1 && dismissed);
      await route.fulfill({ json: { answer: stored ? answerOf(QUESTION, ANSWER, ANSWER_HTML, [100], runs > 1) : null, ai: { ready: true, reason: null } } });
    });
    await page.route("**/api/ai/jobs/*", (route) => route.fulfill({ json: { job: job("done") } }));
    await page.route("**/api/ai/results/*/outcome", async (route) => {
      const body = route.request().postDataJSON() as { outcome: string };
      dismissed = body.outcome === "dismissed";
      outcomes.push(body.outcome);
      await route.fulfill({ json: { outcome: body.outcome } });
    });

    await page.goto("/issues/102");
    const section = page.getByRole("region", { name: "Ask about this issue" });
    await expect(section).toBeVisible();
    const input = section.getByLabel("Your question");
    await input.fill(QUESTION);
    await section.locator("[data-ask-run]").click();

    // The answer carries the question, the answer text, the references and the model.
    await expect(section.locator("[data-ask-answer]")).toContainText(ANSWER);
    await expect(section.locator("[data-ask-question]")).toHaveText(QUESTION);
    const meta = section.locator("[data-ask-meta]");
    await expect(meta).toContainText("openai · tiny-model");
    await expect(meta).toContainText(/min ago/);
    await expect(section.locator("[data-ask-references]")).toContainText("#100 Epic: dashboard overhaul");
    // The issue changed since the answer was stored: it is outdated and can be run again.
    expect(posted).toEqual([{ question: QUESTION }]);
    await expect(section.locator("[data-ask-outdated]")).toBeVisible();
    await expect(section.locator("[data-ask-run-again]")).toBeVisible();

    // Dismiss records the outcome and drops the answer; the form keeps the question.
    await section.locator("[data-ask-dismiss]").click();
    await expect(section.locator("[data-ask-answer]")).toHaveCount(0);
    await expect(input).toHaveValue(QUESTION);
    await expect.poll(() => outcomes.length).toBe(1);
    expect(outcomes).toEqual(["dismissed"]);

    // Asking again shows the stored answer, now for the current issue.
    await section.locator("[data-ask-run]").click();
    await expect(section.locator("[data-ask-answer]")).toContainText(ANSWER);
    await expect(section.locator("[data-ask-outdated]")).toHaveCount(0);
    expect(posted).toHaveLength(2);

    // A reference chip opens the issue inside Deska (the side panel over this page), not on GitHub.
    await section.locator("[data-ask-references] button").click();
    await expect(page).toHaveURL(/\/issues\/102\?issue=100$/);
    await expect(page.getByRole("complementary", { name: "Issue #100" })).toBeVisible();
    expect(page.url()).not.toContain("github.com");
  } finally {
    await context.close();
  }
});

test("Ask about this list sends only the first 200 of 213 issues and keeps the answer", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    // The list has 213 rows: the 3 fixture issues plus 210 synthetic ones.
    await writesOn(page, { extraIssues: 210 });
    let runs = 0;
    const gets: ListGet[] = [];
    const posts: ListPost[] = [];
    await page.route("**/api/ai/ask*", async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        runs++;
        posts.push(request.postDataJSON() as ListPost);
        await route.fulfill({ json: { job: job("running") } });
        return;
      }
      const url = new URL(request.url());
      gets.push({
        numbers: (url.searchParams.get("numbers") ?? "").split(",").filter(Boolean).map(Number),
        total: Number(url.searchParams.get("total")),
      });
      await route.fulfill({ json: { answer: runs > 0 ? answerOf(LIST_QUESTION, LIST_ANSWER, LIST_ANSWER_HTML, [100, 101], true) : null, ai: { ready: true, reason: null } } });
    });
    await page.route("**/api/ai/jobs/*", (route) => route.fulfill({ json: { job: job("done") } }));

    await page.goto("/issues");
    const button = page.locator("[data-ask-list]");
    await expect(button).toBeEnabled();
    await expect(button).toContainText("Ask About This List");
    await button.click();
    const dialog = page.getByRole("complementary", { name: "Ask About This List" });
    await expect(dialog).toContainText("213 issues");
    // A list over 200 rows says only the first 200 were sent (SPEC §4.9, AI4).
    await expect(dialog.locator("[data-ask-limit]")).toHaveText("Only the first 200 of 213 issues are sent.");

    await dialog.getByLabel("Your question").fill(LIST_QUESTION);
    await dialog.locator("[data-ask-run]").click();
    await expect(dialog.locator("[data-ask-answer]")).toContainText(LIST_ANSWER);
    await expect(dialog.locator("[data-ask-limit]")).toBeVisible();
    expect(posts).toHaveLength(1);
    const post = posts[0]!;
    const get = gets[0]!;
    expect(post).toMatchObject({ question: LIST_QUESTION, total: 213 });
    expect(post.numbers).toHaveLength(200);
    expect(get).toMatchObject({ total: 213 });
    expect(get.numbers).toHaveLength(200);
    expect(post.numbers).toEqual(get.numbers);

    // The answer is kept for the list: closing and reopening reads it again.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await button.click();
    const reopened = page.getByRole("complementary", { name: "Ask About This List" });
    await expect(reopened.locator("[data-ask-answer]")).toContainText(LIST_ANSWER);
    await expect(reopened.locator("[data-ask-limit]")).toBeVisible();

    // A link inside the answer opens the issue inside Deska, not on GitHub: the
    // dialog steps out of the way and the side panel shows the issue.
    await reopened.locator("[data-ask-answer] a").click();
    await expect(reopened).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.get("issue")).toBe("101");
    expect(page.url()).not.toContain("github.com");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-side-panel]")).toHaveCount(0);

    // A reference chip does the same.
    await button.click();
    const third = page.getByRole("complementary", { name: "Ask About This List" });
    await expect(third.locator("[data-ask-answer]")).toContainText(LIST_ANSWER);
    await third.locator("[data-ask-references] button").filter({ hasText: "#100" }).click();
    await expect(third).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.get("issue")).toBe("100");
    expect(page.url()).not.toContain("github.com");
  } finally {
    await context.close();
  }
});

test("with AI off the list dialog says why and sends no question", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    const reason = "AI assist is off. Choose a provider in Settings → AI.";
    const posts: string[] = [];
    await page.route("**/api/ai/ask*", async (route) => {
      if (route.request().method() === "POST") {
        posts.push("POST");
        await route.fulfill({ json: { job: job("error") } });
        return;
      }
      await route.fulfill({ json: { answer: null, ai: { ready: false, reason } } });
    });
    // With AI off and nothing stored, the issue panel stays clean.
    await page.route("**/api/issues/*/ask", (route) => route.fulfill({ json: { answer: null, ai: { ready: false, reason } } }));
    await page.goto("/issues/102");
    await expect(page.locator("[data-ask-issue]")).toHaveCount(0);

    await page.goto("/issues");
    await page.locator("[data-ask-list]").click();
    const dialog = page.getByRole("complementary", { name: "Ask About This List" });
    await expect(dialog.getByRole("alert")).toContainText(reason);
    await expect(dialog.getByRole("button", { name: "Settings → AI" })).toBeVisible();
    await expect(dialog.locator("[data-ask-run]")).toHaveCount(0);
    expect(posts).toEqual([]);
    // The way there opens Settings on its AI page, over the list.
    await dialog.getByRole("button", { name: "Settings → AI" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" }).getByRole("heading", { name: "AI Assist" })).toBeVisible();
    await expect(page).toHaveURL(/\/issues$/);
  } finally {
    await context.close();
  }
});

test("a list answer is copied as markdown and saved to a task that opens from the toast", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { permissions: ["clipboard-read", "clipboard-write"] });
  try {
    // The task store is shared by the specs: the question, and so the task's title, is this run's own.
    const question = `Which issues should we discuss? ${Date.now()}`;
    const answer = "**Dashboard**\n\n- #101 loads slowly\n- #102 crashes on start";
    const answerHtml = "<p><strong>Dashboard</strong></p><ul><li>#101 loads slowly</li><li>#102 crashes on start</li></ul>";
    const asked: string[] = [];
    await page.route("**/api/ai/ask*", async (route) => {
      if (route.request().method() === "POST") asked.push("POST");
      await route.fulfill({ json: { answer: answerOf(question, answer, answerHtml, [101, 102], true), ai: { ready: true, reason: null } } });
    });

    await page.goto("/issues");
    await page.locator("[data-ask-list]").click();
    const dialog = page.getByRole("complementary", { name: "Ask About This List" });
    await expect(dialog.locator("[data-ask-answer]")).toContainText("loads slowly");

    // Copy puts the markdown source on the clipboard, not the rendered text.
    const copy = dialog.locator("[data-ask-copy]");
    await expect(copy).toHaveText("Copy");
    await copy.click();
    await expect(copy).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(answer);

    // Save to task: the question is the title, the answer the description; a list's task links no issue.
    await dialog.locator("[data-ask-save-task]").click();
    await expect.poll(async () => (await savedTask(page, question))?.description).toBe(answer);
    expect((await savedTask(page, question))?.links).toEqual([]);
    // One answer is saved once: the button now opens the task.
    await expect(dialog.locator("[data-ask-save-task]")).toHaveCount(0);
    await expect(dialog.locator("[data-ask-open-task]")).toBeVisible();

    // The toast opens the task: the dialog steps out of the way and the side panel shows it.
    const toast = page.locator("[data-toast]").filter({ hasText: "Saved the answer to a task" });
    await toast.locator("[data-toast-open]").click();
    await expect(dialog).toHaveCount(0);
    const saved = await savedTask(page, question);
    await expect.poll(() => new URL(page.url()).searchParams.get("task")).toBe(saved!.id);
    await expect(page.getByRole("complementary", { name: "Task" }).getByLabel("Title")).toHaveValue(question);
    // Neither action asked the model again.
    expect(asked).toEqual([]);
    await page.request.delete(`/api/tasks/${saved!.id}`);
  } finally {
    await context.close();
  }
});

test("an issue answer saved to a task links the issue, and Undo removes the task", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    const question = `What blocks this issue? ${Date.now()}`;
    await page.route("**/api/issues/*/ask", (route) => route.fulfill({ json: { answer: answerOf(question, ANSWER, ANSWER_HTML, [100], true), ai: { ready: true, reason: null } } }));

    await page.goto("/issues/102");
    const section = page.getByRole("region", { name: "Ask about this issue" });
    await expect(section.locator("[data-ask-answer]")).toContainText(ANSWER);
    await section.locator("[data-ask-save-task]").click();
    await expect.poll(async () => (await savedTask(page, question))?.links.map((l) => l.number)).toEqual([102]);
    expect((await savedTask(page, question))?.description).toBe(ANSWER);
    await expect(section.locator("[data-ask-open-task]")).toBeVisible();

    // Undo deletes the task and the answer can be saved again.
    const toast = page.locator("[data-toast]").filter({ hasText: "Saved the answer to a task" });
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => Boolean(await savedTask(page, question))).toBe(false);
    await expect(section.locator("[data-ask-save-task]")).toBeEnabled();
  } finally {
    await context.close();
  }
});

test("Save as checklist makes one sub-task per issue in the answer, and Undo removes them all", async ({ browser }) => {
  const { context, page } = await as(browser);
  try {
    const question = `Which issues need a decision? ${Date.now()}`;
    const answer = "Decide on #102 first, then #101.";
    const answerHtml = "<p>Decide on #102 first, then #101.</p>";
    // An answer that names no issue first, then one that names two (not in number order).
    let references: number[] = [];
    await page.route("**/api/ai/ask*", (route) => route.fulfill({ json: { answer: answerOf(question, answer, answerHtml, references, true), ai: { ready: true, reason: null } } }));

    await page.goto("/issues");
    const button = page.locator("[data-ask-list]");
    await button.click();
    const dialog = page.getByRole("complementary", { name: "Ask About This List" });
    await expect(dialog.locator("[data-ask-save-task]")).toBeVisible();
    // Nothing to tick off: an answer without issue references offers no checklist.
    await expect(dialog.locator("[data-ask-save-checklist]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    references = [102, 101];
    await button.click();
    await dialog.locator("[data-ask-save-checklist]").click();
    // The parent is the question and the answer, and links no issue.
    await expect.poll(async () => (await savedTask(page, question))?.description).toBe(answer);
    const parent = (await savedTask(page, question))!;
    expect(parent.parentId).toBeNull();
    expect(parent.links).toEqual([]);
    // One sub-task per issue, in the answer's order, each linking its issue.
    const subs = await subTasksOf(page, parent.id);
    expect(subs.map((t) => t.title)).toEqual(["#102 Bug: crash on start", "#101 Sub: dashboard widget"]);
    expect(subs.map((t) => t.links.map((l) => l.number))).toEqual([[102], [101]]);
    // Saved once: the button now opens the parent, and Save to task is still there.
    await expect(dialog.locator("[data-ask-save-checklist]")).toHaveCount(0);
    await expect(dialog.locator("[data-ask-open-checklist]")).toBeVisible();
    await expect(dialog.locator("[data-ask-save-task]")).toBeVisible();

    // One Undo removes the parent and its sub-tasks.
    const toast = page.locator("[data-toast]").filter({ hasText: "Saved a checklist of 2 issues" });
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await savedTasks(page)).filter((t) => t.id === parent.id || t.parentId === parent.id).length).toBe(0);
    await expect(dialog.locator("[data-ask-save-checklist]")).toBeEnabled();

    // Saved again, the button opens the parent with its sub-tasks in the side panel.
    await dialog.locator("[data-ask-save-checklist]").click();
    await dialog.locator("[data-ask-open-checklist]").click();
    await expect(dialog).toHaveCount(0);
    const again = (await savedTask(page, question))!;
    expect(again.id).not.toBe(parent.id);
    await expect.poll(() => new URL(page.url()).searchParams.get("task")).toBe(again.id);
    const panel = page.getByRole("complementary", { name: "Task" });
    await expect(panel.getByLabel("Title")).toHaveValue(question);
    await expect(panel.getByRole("region", { name: "Sub-tasks" })).toContainText("#102 Bug: crash on start");
    await page.request.delete(`/api/tasks/${again.id}`);
  } finally {
    await context.close();
  }
});

test("an answer that is ready but could not be read says so and is read again on Try Again", async ({ browser }) => {
  const { context, page } = await as(browser);
  let asked = false;
  let broken = true;
  await page.route("**/api/issues/102/ask", async (route) => {
    if (route.request().method() === "POST") {
      asked = true;
      return route.fulfill({ json: { job: job("running") } });
    }
    if (asked && broken) return route.fulfill({ status: 500, json: { error: "The database is busy." } });
    return route.fulfill({ json: { answer: asked ? answerOf(QUESTION, ANSWER, ANSWER_HTML, [100], true) : null, ai: { ready: true, reason: null } } });
  });
  await page.route("**/api/ai/jobs/*", (route) => route.fulfill({ json: { job: job("done") } }));
  await page.goto("/issues/102");
  const section = page.getByRole("region", { name: "Ask about this issue" });
  await section.getByLabel("Your question").fill(QUESTION);
  await section.locator("[data-ask-run]").click();
  await expect(section.getByRole("alert")).toContainText("Could not read the answer: The database is busy.");
  broken = false;
  await section.locator("[data-ask-retry]").click();
  await expect(section.locator("[data-ask-answer]")).toContainText(ANSWER);
  await expect(section.getByRole("alert")).toHaveCount(0);
  await context.close();
});
