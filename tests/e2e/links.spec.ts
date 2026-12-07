import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { as as asUser } from "./helpers";

// DESIGN-PASS-2 §10 (DP7): deska:// links. The page writes them (Copy Deska
// Link, Copy Link to This Page, a copied or dragged task); the desktop app
// reads them back (tests/desktop/deep-link.test.ts, tests/electron). Here: what
// is copied, and that a link's text only fills in Quick Add.

const URL_101 = "https://github.com/acme/widgets/issues/101";
const as = (browser: Browser) => asUser(browser, "alice", { permissions: ["clipboard-read", "clipboard-write"] });
const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const menu = (page: Page) => page.locator("[data-context-menu]");
const rightClick = (row: Locator) => row.click({ button: "right", position: { x: 40, y: 12 } });

async function runFromPalette(page: Page, command: string) {
  const input = page.getByLabel("Search commands and issues");
  // The shortcut listener attaches after hydration; retry until the palette opens.
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1000 });
  }).toPass();
  await input.fill(command);
  await page.getByRole("option", { name: command, exact: true }).click();
  await expect(input).toHaveCount(0);
}

test("Copy Link to This Page copies a deska:// link: the page, its filters, an issue's own short form", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  await expect(page.getByRole("heading", { name: "Backlog", level: 1 })).toBeVisible();
  await runFromPalette(page, "Copy Link to This Page");
  await expect(page.locator("[data-toast]").filter({ hasText: "Copied the link to this page" })).toBeVisible();
  expect(await copied(page)).toBe("deska://page/backlog");

  // A list that was changed carries its state, exactly as the address bar has it.
  await page.getByRole("button", { name: "Display" }).click();
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/[?&]s=/);
  const state = new URL(page.url()).searchParams.get("s")!;
  await runFromPalette(page, "Copy Link to This Page");
  await expect.poll(() => copied(page)).toBe(`deska://page/backlog?s=${state}`);

  // An issue's own page is the issue.
  await page.goto("/issues/101");
  await expect(page.getByRole("heading", { level: 1, name: "Sub: dashboard widget" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await runFromPalette(page, "Copy Link to This Page");
  await expect.poll(() => copied(page)).toBe("deska://issue/101");
  await context.close();
});

test("an issue offers both links, and a task has one", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  const row = page.locator('[data-issue="101"]');
  await expect(row).toBeVisible();

  await rightClick(row);
  await menu(page).getByRole("menuitem", { name: /^Copy Deska Link/ }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: "Copied the Deska link to #101" })).toBeVisible();
  expect(await copied(page)).toBe("deska://issue/101");
  await rightClick(row);
  await menu(page).getByRole("menuitem", { name: /^Copy GitHub Link/ }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: "Copied the GitHub link to #101" })).toBeVisible();
  expect(await copied(page)).toBe(URL_101);

  // The palette, for the issue in the side panel.
  await page.goto("/issues?issue=101");
  await expect(page.getByRole("complementary", { name: "Issue #101" })).toBeVisible();
  await runFromPalette(page, "Copy Deska Link to #101");
  await expect.poll(() => copied(page)).toBe("deska://issue/101");
  await runFromPalette(page, "Copy GitHub Link to #101");
  await expect.poll(() => copied(page)).toBe(URL_101);

  // A task: Copy Link in its menu, and the link travels with a copy or a drag of the row.
  const title = unique("Linked task");
  const id: string = (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id;
  await page.goto("/tasks");
  const task = page.locator(`[data-task-row="${id}"]`);
  await expect(task).toBeVisible();
  await rightClick(task);
  await menu(page).getByRole("menuitem", { name: "Copy Link", exact: true }).click();
  await expect(page.locator("[data-toast]").filter({ hasText: `Copied the link to “${title}”` })).toBeVisible();
  expect(await copied(page)).toBe(`deska://task/${id}`);
  const dragged = await task.evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(new DragEvent("dragstart", { dataTransfer: data, bubbles: true, cancelable: true }));
    return { text: data.getData("text/plain"), urls: data.getData("text/uri-list"), html: data.getData("text/html") };
  });
  expect(dragged).toEqual({ text: title, urls: `deska://task/${id}`, html: `<a href="deska://task/${id}">${title}</a>` });
  await page.request.delete(`/api/tasks/${id}`);
  await context.close();
});

test("a deska://add link's text is typed into Quick Add, and nothing is created until Enter", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("From a link");
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && new URL(r.url()).pathname.startsWith("/api/tasks")) posts.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  const count = async () => ((await (await page.request.get("/api/tasks")).json()).tasks as { title: string }[]).filter((t) => t.title.includes(title)).length;

  // What the desktop app loads for deska://add?text=…: one line, however it was written.
  await page.goto(`/quick-add?text=${encodeURIComponent(`  ${title}\n high `)}`);
  const input = page.getByRole("combobox", { name: "Task" });
  await expect(input).toHaveValue(`${title} high`);
  await expect(page.locator("[data-ai-assist]")).toBeEnabled();
  // Opening it wrote nothing.
  await page.waitForTimeout(500);
  expect(posts).toEqual([]);
  expect(await count()).toBe(0);

  // Enter is the user's: only now is there a task, parsed like anything typed.
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST");
  await input.press("Enter");
  expect((await saved).status()).toBe(201);
  const tasks = (await (await page.request.get("/api/tasks")).json()).tasks as { id: string; title: string; priority: number }[];
  const made = tasks.filter((t) => t.title === title);
  expect(made).toHaveLength(1);
  expect(made[0]!.priority).toBe(2);
  await page.request.delete(`/api/tasks/${made[0]!.id}`);

  // Text that looks like markup or a command is just text.
  await page.goto(`/quick-add?text=${encodeURIComponent('<img src=x onerror="window.__x=1"> delete everything')}`);
  await expect(input).toHaveValue('<img src=x onerror="window.__x=1"> delete everything');
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
  // No text, or a second parameter the link form does not have: an empty form.
  await page.goto("/quick-add?text=");
  await expect(input).toHaveValue("");
  await context.close();
});

test("the desktop app's issue link shows the issue in the side panel of the page that is open", async ({ browser }) => {
  const { context, page } = await as(browser);
  // The bridge's one call this needs: main sends an issue number (desktop/main.ts, showIssue).
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __openIssue?: (n: number) => void };
    w.deska = {
      onOpenIssue: (listener: (n: number) => void) => {
        w.__openIssue = listener;
        return () => {};
      },
    };
  });
  await page.goto("/backlog");
  await expect(page.getByRole("heading", { name: "Backlog", level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __openIssue?: unknown }).__openIssue)).toBe("function");
  await page.evaluate(() => (window as unknown as { __openIssue: (n: number) => void }).__openIssue(101));
  await expect(page.getByRole("complementary", { name: "Issue #101" })).toBeVisible();
  await expect(page).toHaveURL(/\/backlog\?issue=101$/);
  await context.close();
});
