import { expect, test, type Page } from "@playwright/test";
import { as } from "./helpers";

// The task panel saves the title and description by itself and keeps what was
// typed but not sent (a comment, a comment edit, a sub-task line).

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function newTask(page: Page, title: string, extra: Record<string, unknown> = {}) {
  const res = await page.request.post("/api/tasks", { data: { title, ...extra } });
  expect(res.status()).toBe(201);
  return (await res.json()).task.id as string;
}

const stored = async (page: Page, id: string) => (await (await page.request.get(`/api/tasks/${id}`)).json()).task as { title: string; description: string };

test("closing the panel right after typing keeps the title and the description", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Autosave on close");
  const id = await newTask(page, title);
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });

  // Description: type and close at once, without Save.
  await panel.getByRole("button", { name: "Add Description…" }).click();
  await panel.getByLabel("Description").fill("Half-written **notes**");
  await panel.getByRole("button", { name: "Close task" }).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(async () => (await stored(page, id)).description, { timeout: 20_000 }).toBe("Half-written **notes**");

  // Title: type and leave with the keyboard's Back, which never blurs the field.
  const row = page.getByRole("listitem").filter({ hasText: title });
  await row.getByRole("button", { name: title, exact: true }).click();
  await expect(panel.locator(".gh-markdown strong")).toHaveText("notes");
  const renamed = `${title} renamed`;
  await panel.getByLabel("Title").fill(renamed);
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect.poll(async () => (await stored(page, id)).title).toBe(renamed);
  await expect(page.getByRole("listitem").filter({ hasText: renamed })).toBeVisible();
  await context.close();
});

test("the description saves while typing, and Esc keeps the text", async ({ browser }) => {
  const { context, page } = await as(browser);
  const id = await newTask(page, unique("Autosave while typing"), { description: "First draft" });
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });
  await panel.getByRole("button", { name: "Edit Description" }).click();
  // Exact: the rendered text is a button labelled "Edit Description".
  const editor = panel.getByLabel("Description", { exact: true });
  await expect(panel.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  // The editor opens with the caret at the end.
  await editor.pressSequentially(" and more");
  // Still in the editor: the pause saved it.
  await expect(panel.getByRole("status").filter({ hasText: "Saved" })).toBeVisible({ timeout: 20_000 });
  expect((await stored(page, id)).description).toBe("First draft and more");
  await expect(editor).toBeFocused();

  // Esc closes the editor, not the panel, and does not revert.
  await editor.pressSequentially("!");
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Edit Description" })).toHaveText("First draft and more!");
  await expect.poll(async () => (await stored(page, id)).description).toBe("First draft and more!");

  // Esc in the title keeps the typed title too; an empty title is not saved.
  const title = panel.getByLabel("Title");
  await title.fill("Kept after Esc");
  await title.press("Escape");
  await expect(title).toHaveValue("Kept after Esc");
  await expect.poll(async () => (await stored(page, id)).title).toBe("Kept after Esc");
  await title.fill("   ");
  await title.press("Enter");
  await expect(title).toHaveValue("Kept after Esc");
  expect((await stored(page, id)).title).toBe("Kept after Esc");
  await context.close();
});

test("a title emptied while it is being saved comes back when the field is left", async ({ browser }) => {
  const { context, page } = await as(browser);
  const id = await newTask(page, unique("Emptied mid-save"));
  await page.goto(`/tasks?task=${id}`);
  const title = page.getByRole("complementary", { name: "Task" }).getByRole("textbox", { name: "Title" });
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(`**/api/tasks/${id}`, async (route) => {
    if (route.request().method() === "PATCH") await held;
    return route.fallback();
  });
  const sending = page.waitForRequest((r) => r.method() === "PATCH");
  await title.fill("The last title");
  await sending;
  await title.fill("");
  await title.press("Enter");
  await expect(title).toHaveValue("The last title");
  release();
  await expect.poll(async () => (await stored(page, id)).title).toBe("The last title");
  await context.close();
});

test("a save that fails keeps the text, also after closing the panel", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Autosave refused");
  const id = await newTask(page, title);
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });
  await expect(panel.getByLabel("Title")).toHaveValue(title);
  await page.route("**/api/tasks/*", (route) =>
    route.request().method() === "PATCH" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) }) : route.fallback(),
  );
  await panel.getByRole("button", { name: "Add Description…" }).click();
  const editor = panel.getByLabel("Description");
  await editor.fill("Must not be lost");
  await expect(panel.getByRole("status").filter({ hasText: "Not saved" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: /Could not save task: boom/ }).first()).toBeVisible();
  // Esc tries again; the editor stays open with the text.
  await editor.press("Escape");
  await expect(editor).toHaveText("Must not be lost");

  // Closed and opened again: the text is back in the editor, and saves once the server answers.
  await panel.getByRole("button", { name: "Close task" }).click();
  await expect(panel).toHaveCount(0);
  await page.unroute("**/api/tasks/*");
  await page.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: title, exact: true }).click();
  await expect(panel.getByLabel("Description")).toHaveText("Must not be lost");
  await expect.poll(async () => (await stored(page, id)).description, { timeout: 20_000 }).toBe("Must not be lost");
  await context.close();
});

test("an unsent comment, a comment edit and a sub-task line come back when the task is opened again", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Drafts kept");
  const other = unique("Drafts other");
  const id = await newTask(page, title);
  await newTask(page, other);
  expect((await page.request.post(`/api/tasks/${id}/comments`, { data: { body: "Posted note" } })).ok()).toBe(true);
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });
  const thread = panel.getByRole("region", { name: "Comments" });

  await panel.getByLabel("Add sub-task").fill("Half a sub-task");
  await thread.getByLabel("Write a comment").fill("Not sent yet");
  await thread.getByRole("button", { name: "Edit Comment" }).click();
  await thread.getByLabel("Edit Comment").fill("Posted note, reworded");
  await panel.getByRole("button", { name: "Close task" }).click();
  await expect(panel).toHaveCount(0);

  // Another task has none of it.
  await page.getByRole("listitem").filter({ hasText: other }).getByRole("button", { name: other, exact: true }).click();
  await expect(panel.getByLabel("Title")).toHaveValue(other);
  await expect(panel.getByLabel("Add sub-task")).toHaveValue("");
  await expect(panel.getByLabel("Write a comment")).toHaveValue("");

  await page.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: title, exact: true }).click();
  await expect(panel.getByLabel("Title")).toHaveValue(title);
  await expect(panel.getByLabel("Add sub-task")).toHaveValue("Half a sub-task");
  await expect(thread.getByLabel("Write a comment")).toHaveValue("Not sent yet");
  await expect(thread.getByLabel("Edit Comment")).toHaveValue("Posted note, reworded");

  // Nothing was sent: the comment is unchanged, and sending clears the drafts.
  await thread.getByRole("button", { name: "Cancel" }).click();
  await expect(thread.getByText("Posted note", { exact: true })).toBeVisible();
  await thread.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(thread.getByText("Not sent yet")).toBeVisible();
  await expect(thread.getByLabel("Write a comment")).toHaveValue("");
  await panel.getByLabel("Add sub-task").press("Enter");
  await expect(panel.getByRole("region", { name: "Sub-tasks" }).getByRole("button", { name: "Half a sub-task" })).toBeVisible();
  await panel.getByRole("button", { name: "Close task" }).click();
  await page.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: title, exact: true }).first().click();
  await expect(panel.getByLabel("Add sub-task")).toHaveValue("");
  await expect(thread.getByLabel("Write a comment")).toHaveValue("");
  await expect(thread.getByLabel("Edit Comment")).toHaveCount(0);
  await context.close();
});

test("text typed into a comment edit while it is being saved is kept", async ({ browser }) => {
  const { context, page } = await as(browser);
  const id = await newTask(page, unique("Comment edit"));
  await page.request.post(`/api/tasks/${id}/comments`, { data: { body: "First" } });
  await page.goto(`/tasks?task=${id}`);
  const thread = page.getByRole("complementary", { name: "Task" }).getByRole("region", { name: "Comments" });
  await thread.getByRole("button", { name: "Edit Comment" }).click();
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(`**/api/tasks/${id}/comments/*`, async (route) => {
    await held;
    return route.fallback();
  });
  const box = thread.getByRole("textbox", { name: "Edit Comment" });
  await box.fill("Second");
  const answered = page.waitForResponse((r) => r.request().method() === "PATCH");
  await box.press("ControlOrMeta+Enter");
  await box.fill("Second and more");
  release();
  await answered;
  await expect(thread.locator(".gh-markdown")).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(box).toHaveValue("Second and more");
  await context.close();
});
