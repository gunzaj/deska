import { expect, test, type Page } from "@playwright/test";
import { as } from "./helpers";

// The task description shows its formatting while it is typed: the text stays
// markdown, styled the way the saved description renders, which follows what
// GitHub renders (lib/markdown/render.ts).

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function newTask(page: Page, title: string, description = "") {
  const res = await page.request.post("/api/tasks", { data: { title, description } });
  expect(res.status()).toBe(201);
  return (await res.json()).task.id as string;
}

const stored = async (page: Page, id: string) => (await (await page.request.get(`/api/tasks/${id}`)).json()).task as { description: string };

test("the description editor formats markdown while typing", async ({ browser }) => {
  const { context, page } = await as(browser);
  const id = await newTask(page, unique("Live formatting"));
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });
  await panel.getByRole("button", { name: "Add Description…" }).click();
  const editor = panel.getByLabel("Description", { exact: true });

  await editor.pressSequentially("# Plan");
  await editor.press("Enter");
  await editor.pressSequentially("Waiting on **design** and `api` for #12");
  await editor.press("Enter");
  await editor.pressSequentially("- [ ] first");
  // Enter continues the task list.
  await editor.press("Enter");
  await editor.pressSequentially("second");

  // Styled while the editor is still open.
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-md-h1")).toHaveText("Plan");
  await expect(editor.locator(".cm-md-strong")).toHaveText("design");
  await expect(editor.locator(".cm-md-code")).toHaveText("api");
  await expect(editor.locator(".cm-md-link")).toHaveText("#12");
  // The caret's line shows its markers; the other task line shows a checkbox.
  await expect(editor.getByRole("checkbox")).toHaveCount(1);
  await expect.poll(async () => (await stored(page, id)).description, { timeout: 20_000 }).toBe("# Plan\nWaiting on **design** and `api` for #12\n- [ ] first\n- [ ] second");

  // ⌘B / Ctrl+B wraps the selection in **.
  for (let i = 0; i < "second".length; i++) await editor.press("Shift+ArrowLeft");
  await editor.press("ControlOrMeta+b");
  await expect.poll(async () => (await stored(page, id)).description, { timeout: 20_000 }).toBe("# Plan\nWaiting on **design** and `api` for #12\n- [ ] first\n- [ ] **second**");
  await editor.press("ControlOrMeta+z");

  // Ticking a checkbox edits the text and keeps the editor open.
  await editor.getByRole("checkbox").first().click();
  await expect(editor).toBeFocused();
  await expect.poll(async () => (await stored(page, id)).description, { timeout: 20_000 }).toBe("# Plan\nWaiting on **design** and `api` for #12\n- [x] first\n- [ ] second");

  // Esc closes it; the saved description renders the same formatting.
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(panel.locator(".gh-markdown strong")).toHaveText("design", { timeout: 20_000 });
  await expect(panel.locator(".gh-markdown input[type=checkbox]:checked")).toHaveCount(1);
  await context.close();
});

test("everything GitHub renders is styled while typing and after saving", async ({ browser }) => {
  const { context, page } = await as(browser);
  const description = [
    "*soft* ~~gone~~ <ins>under</ins> <kbd>K</kbd> :tada: @alice",
    "",
    "> [!WARNING]",
    "> Mind the gap",
    "",
    "| a | b |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "last",
  ].join("\n");
  const id = await newTask(page, unique("GitHub markdown"), description);
  await page.goto(`/tasks?task=${id}`);
  const panel = page.getByRole("complementary", { name: "Task" });

  // Saved: GitHub's rendering.
  const rendered = panel.locator(".gh-markdown");
  await expect(rendered.locator("em")).toHaveText("soft", { timeout: 20_000 });
  await expect(rendered.locator("del")).toHaveText("gone");
  await expect(rendered.locator("ins")).toHaveText("under");
  await expect(rendered.locator("kbd")).toHaveText("K");
  await expect(rendered).toContainText("🎉");
  await expect(rendered.locator("a.user-mention")).toHaveText("@alice");
  await expect(rendered.locator(".markdown-alert-warning .markdown-alert-title")).toHaveText("Warning");
  await expect(rendered.locator("table td").first()).toHaveText("1");

  // Editing: the same styles, with the caret on the last line.
  await panel.getByRole("button", { name: "Edit Description" }).click();
  const editor = panel.getByLabel("Description", { exact: true });
  await expect(editor.locator(".cm-md-em")).toHaveText("soft");
  await expect(editor.locator(".cm-md-strike")).toHaveText("gone");
  await expect(editor.locator(".cm-md-tag-ins")).toHaveText("under");
  await expect(editor.locator(".cm-md-tag-kbd")).toHaveText("K");
  await expect(editor).toContainText("🎉");
  await expect(editor.locator(".cm-md-link").filter({ hasText: "@alice" })).toHaveCount(1);
  await expect(editor.locator(".cm-md-alert-warning")).toHaveCount(2);
  await expect(editor.locator(".cm-md-thead")).toHaveCount(1);

  // GitHub's shortcuts: ⌘I italic, ⌘U underline, ⇧⌘X strikethrough, ⇧⌘8 list.
  for (let i = 0; i < "last".length; i++) await editor.press("Shift+ArrowLeft");
  await editor.press("ControlOrMeta+i");
  await editor.press("ControlOrMeta+u");
  await editor.press("ControlOrMeta+Shift+x");
  await editor.press("ControlOrMeta+Shift+8");
  await expect.poll(async () => (await stored(page, id)).description.split("\n").at(-1), { timeout: 20_000 }).toBe("- _<ins>~~last~~</ins>_");
  await editor.press("Escape");
  await expect(rendered.locator("li em ins del")).toHaveText("last", { timeout: 20_000 });
  await context.close();
});
