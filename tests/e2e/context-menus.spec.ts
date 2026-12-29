import { expect, test, type Locator, type Page } from "@playwright/test";
import { as, done, editRoute, writesOn } from "./helpers";

// DESIGN-PASS-2 §6 (DP3): right-click an issue, a task or a sidebar item for
// its menu; a row copies and drags as text, address and link; text dropped on
// Inbox opens Quick Add. In a browser the menu is shown in the page, with the
// items the desktop app puts in its native menu.

const LOW = "b0000001";
const URL_101 = "https://github.com/acme/widgets/issues/101";
const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const tabs = (page: Page) => page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
const menu = (page: Page) => page.locator("[data-context-menu]");
/** The menu's own items as they read, without the shortcut beside them. */
const items = (page: Page) => menu(page).locator(':scope > [role="menuitem"] > span:first-child, :scope > div > [role="menuitem"] > span:first-child');
const item = (page: Page, name: string | RegExp) => menu(page).getByRole("menuitem", { name });
/** Right-click near the row's left edge: its right half can be under the side panel. */
const rightClick = (row: Locator) => row.click({ button: "right", position: { x: 40, y: 12 } });

/** What a copy or a drag from `target` puts on the pasteboard, by format. */
async function carried(target: Locator, type: "copy" | "dragstart") {
  return target.evaluate((el, type) => {
    const data = new DataTransfer();
    const e = type === "copy" ? new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("dragstart", { dataTransfer: data, bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return { handled: e.defaultPrevented, formats: Object.fromEntries([...data.types].sort().map((t) => [t, data.getData(t)])) };
  }, type);
}

test("right-click an issue row: the row becomes the focused one and its menu runs the same commands as the menu bar", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  const row = page.locator('[data-issue="101"]');
  await expect(row).toBeVisible();
  await page.locator('[data-issue="100"]').hover({ position: { x: 40, y: 12 } });

  await rightClick(row);
  await expect(menu(page)).toBeVisible();
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(items(page)).toHaveText(["Open in New Tab", "Open on GitHub", "Add to Tasks", "Assign…", "Priority", "Move to Sprint…", "Copy Deska Link", "Copy GitHub Link", "Watch"]);
  // The shortcut is beside the item, as in the menu bar.
  await expect(item(page, /^Open on GitHub/)).toContainText(/⇧⌘O|Ctrl\+Shift\+O/);
  // Writes are off on this server: what writes to GitHub is greyed, not hidden.
  for (const name of [/^Assign…/, "Priority", /^Move to Sprint…/]) await expect(item(page, name)).toHaveAttribute("aria-disabled", "true");
  await expect(item(page, /^Add to Tasks/)).not.toHaveAttribute("aria-disabled", "true");

  // A greyed item does nothing and the menu stays.
  await item(page, /^Assign…/).click({ force: true });
  await expect(menu(page)).toBeVisible();

  await item(page, /^Add to Tasks/).click();
  await expect(menu(page)).toHaveCount(0);
  const compose = page.getByRole("dialog", { name: "New Task" });
  await expect(compose).toContainText("#101");
  await page.keyboard.press("Escape");
  await expect(compose).toHaveCount(0);

  // Esc closes the menu and the keyboard is back on the list.
  await rightClick(row);
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  // Watch from the menu: the item then offers to stop.
  await rightClick(row);
  await item(page, /^Watch/).click();
  await rightClick(row);
  await expect(item(page, /^Stop Watching/)).toBeVisible();
  await item(page, /^Stop Watching/).click();
  await context.close();
});

test("with three rows ticked the menu is for all three; a right-click on another row makes that row the selection", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page, { extraIssues: 1 });
  await page.goto("/issues");
  for (const n of [100, 101, 102]) await page.getByRole("checkbox", { name: `Select #${n}`, exact: true }).check();
  const bar = page.getByRole("toolbar", { name: "Bulk Edit" });
  await expect(bar).toContainText("3 selected");

  await rightClick(page.locator('[data-issue="101"]'));
  await expect(menu(page)).toHaveAccessibleName("3 issues");
  await expect(item(page, /^Open in New Tabs/)).toBeVisible();
  await expect(item(page, /^Copy Deska Links/)).toBeVisible();
  await expect(item(page, /^Copy GitHub Links/)).toBeVisible();
  await item(page, /^Open in New Tabs/).click();
  // The page being read, and one background tab for each ticked issue.
  await expect(tabs(page)).toHaveCount(4);
  await expect(tabs(page).nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(bar).toContainText("3 selected");

  // A row that is not ticked: the ticks go, as in Finder.
  await rightClick(page.locator('[data-issue="1001"]'));
  await expect(menu(page)).toHaveAccessibleName("Issue #1001");
  await expect(bar).toHaveCount(0);
  await page.keyboard.press("Escape");
  await context.close();
});

test("Priority is a submenu: choosing a value writes it for the row that was right-clicked", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  const sent = await editRoute(page, done);
  await page.goto("/issues");
  // The pointer rests on another row: the menu still acts on the one it was opened for.
  await rightClick(page.locator('[data-issue="102"]'));
  await item(page, "Priority").click();
  await menu(page).getByRole("menuitem", { name: "Low" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ field: "priority", next: LOW });
  await context.close();
});

test("a task row's menu: Schedule, Move to Project, Complete and Delete", async ({ browser }) => {
  const { context, page } = await as(browser);
  const title = unique("Menu task");
  const project = await (await page.request.post("/api/task-projects", { data: { name: unique("Menus"), color: "green" } })).json();
  const id: string = (await (await page.request.post("/api/tasks", { data: { title } })).json()).task.id;
  const task = async () => (await (await page.request.get(`/api/tasks/${id}`)).json()).task as { projectId: string | null; dueDate: string | null; completedAt: string | null } | undefined;

  await page.goto("/tasks");
  const row = page.locator(`[data-task-row="${id}"]`);
  await expect(row).toBeVisible();
  await rightClick(row);
  await expect(items(page)).toHaveText(["Complete", "Edit", "Schedule", "Move to Project", "Copy", "Copy Link", "Delete"]);

  await item(page, "Schedule").click();
  await menu(page).getByRole("menuitem", { name: "Tomorrow" }).click();
  await expect.poll(async () => (await task())?.dueDate).not.toBeNull();

  // The project the task is in is ticked; choosing another moves it.
  await rightClick(row);
  await item(page, "Move to Project").click();
  await expect(menu(page).getByRole("menuitemradio", { name: "Inbox" })).toHaveAttribute("aria-checked", "true");
  await menu(page).getByRole("menuitemradio", { name: project.name }).click();
  await expect.poll(async () => (await task())?.projectId).toBe(project.id);

  await page.goto(`/tasks/p/${project.id}`);
  await expect(row).toBeVisible();
  await rightClick(row);
  await item(page, /^Delete/).click();
  // No question first: the toast offers Undo.
  const toast = page.locator("[data-toast]").filter({ hasText: title });
  await expect(toast).toBeVisible();
  await expect(row).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();

  await rightClick(row);
  await item(page, /^Complete/).click();
  await expect.poll(async () => (await task())?.completedAt).not.toBeNull();
  await page.request.delete(`/api/tasks/${id}`);
  await context.close();
});

test("a sidebar page's menu: Open in New Tab, Favorites, and Hide from Sidebar with the way back in Customize Sidebar", async ({ browser }) => {
  const { context, page } = await as(browser);
  // The layout is cached in the browser and saved to prefs: answer the save here so the shared prefs stay as they are.
  await page.route("**/api/me/prefs", (route) => (route.request().method() === "PATCH" ? route.fulfill({ json: {} }) : route.fallback()));
  await page.goto("/my");
  const nav = page.getByRole("navigation", { name: "Main" });
  const epics = nav.locator('[data-nav-item="/epics"]');
  const favorites = nav.locator('[data-sidebar-section="Favorites"]');
  await expect(epics).toBeVisible();

  await epics.click({ button: "right" });
  await expect(items(page)).toHaveText(["Open in New Tab", "Add to Favorites", "Hide from Sidebar", "Customize Sidebar…"]);
  await item(page, "Add to Favorites").click();
  await expect(favorites.locator('[data-nav-item="/epics"]')).toBeVisible();
  await epics.click({ button: "right" });
  await item(page, "Remove from Favorites").click();
  await expect(favorites.locator('[data-nav-item="/epics"]')).toHaveCount(0);

  await epics.click({ button: "right" });
  await item(page, "Open in New Tab").click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(tabs(page).nth(1)).toContainText("Epics");
  // In the background: the page being read stays.
  await expect(page).toHaveURL(/\/my$/);

  await epics.click({ button: "right" });
  await item(page, "Hide from Sidebar").click();
  await expect(epics).toHaveCount(0);
  await expect(page.locator("[data-toast]").filter({ hasText: "“Epics” is hidden from the sidebar" })).toBeVisible();

  // Customize Sidebar lists what is hidden, with the way back.
  await nav.locator('[data-nav-item="/issues"]').click({ button: "right" });
  await item(page, "Customize Sidebar…").click();
  const dialog = page.getByRole("dialog", { name: "Customize Sidebar" });
  await expect(dialog.getByRole("list", { name: "Hidden pages" }).getByRole("listitem")).toHaveText([/Epics/]);
  await dialog.getByRole("button", { name: "Show Epics" }).click();
  await expect(epics).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Hidden pages" })).toHaveCount(0);
  await context.close();
});

test("a star set while the tasks could not be read keeps the starred projects", async ({ browser }) => {
  const { context, page } = await as(browser);
  const saved: { sidebar?: { favorites?: string[] } }[] = [];
  await page.route("**/api/me/prefs", async (route) => {
    if (route.request().method() === "PATCH") {
      saved.push(route.request().postDataJSON());
      return route.fulfill({ json: {} });
    }
    const prefs = await (await route.fetch()).json();
    return route.fulfill({ json: { ...prefs, sidebar: { order: [], hidden: [], favorites: ["/home", "/tasks/p/p1"] } } });
  });
  await page.route("**/api/tasks", (route) => route.fulfill({ status: 500, json: { error: "database unavailable" } }));
  await page.goto("/my");
  const nav = page.getByRole("navigation", { name: "Main" });
  // The saved favorites are in: Triage is back in its own section.
  await expect(nav.locator('[data-sidebar-section="Favorites"] [data-nav-item="/triage"]')).toHaveCount(0);
  await nav.locator('[data-nav-item="/epics"]').click({ button: "right" });
  await item(page, "Add to Favorites").click();
  await expect.poll(() => saved.find((s) => s.sidebar)?.sidebar?.favorites).toEqual(["/home", "/tasks/p/p1", "/epics"]);
  await context.close();
});

test("a project in the sidebar: Rename…, Add Section and Hide from Sidebar", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route("**/api/me/prefs", (route) => (route.request().method() === "PATCH" ? route.fulfill({ json: {} }) : route.fallback()));
  const name = unique("Sidebar project");
  const project = await (await page.request.post("/api/task-projects", { data: { name, color: "teal" } })).json();
  await page.goto("/tasks");
  const row = page.getByRole("navigation", { name: "Main" }).locator(`[data-nav-item="/tasks/p/${project.id}"]`);
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  await expect(items(page)).toHaveText(["Rename…", "Add Section", "Hide from Sidebar"]);
  await item(page, "Rename…").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox").first()).toHaveValue(name);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await row.click({ button: "right" });
  await item(page, "Hide from Sidebar").click();
  await expect(row).toHaveCount(0);
  // Undo from the toast shows it again.
  await page.locator("[data-toast]").filter({ hasText: "is hidden from the sidebar" }).getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
  await context.close();
});

test("⌘C on a row and dragging it out carry the same three formats: text, the GitHub address, a link", async ({ browser }) => {
  const { context, page } = await as(browser);
  await writesOn(page);
  await page.goto("/issues");
  const row = page.locator('[data-issue="101"]');
  await expect(row).toBeVisible();
  await row.hover({ position: { x: 40, y: 12 } });
  await expect(row).toHaveAttribute("aria-current", "true");
  const title = (await page.request.get("/api/data").then((r) => r.json())).issues.find((i: { n: number }) => i.n === 101).t as string;
  const want = { "text/html": `<a href="${URL_101}">#101 ${title}</a>`, "text/plain": `#101 ${title}`, "text/uri-list": URL_101 };

  const copied = await carried(page.locator("body"), "copy");
  expect(copied).toEqual({ handled: true, formats: want });
  await expect(page.locator("[data-toast]").filter({ hasText: "Copied #101" })).toBeVisible();

  // Dragged out, the row is the same three: never this window's own address.
  expect((await carried(row, "dragstart")).formats).toEqual(want);
  await expect(row).toHaveAttribute("draggable", "true");

  // Two ticked rows copy as two lines and two addresses.
  for (const n of [100, 101]) await page.getByRole("checkbox", { name: `Select #${n}`, exact: true }).check();
  const two = await carried(page.locator("body"), "copy");
  expect(two.formats["text/plain"]!.split("\n")).toHaveLength(2);
  expect(two.formats["text/uri-list"]!.split("\r\n")).toHaveLength(2);

  // Text selected in the page is what ⌘C copies: the row keeps out of it.
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('[data-issue="102"]')!);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  });
  expect((await carried(page.locator("body"), "copy")).handled).toBe(false);
  await context.close();
});

test("text dropped on Inbox opens Quick Add with it; nothing is created until it is confirmed", async ({ browser }) => {
  const { context, page } = await as(browser);
  const text = unique("Dropped from Notes");
  await page.goto("/tasks");
  const zone = page.locator("[data-text-drop]");
  await expect(zone).toBeVisible();
  const count = async () => ((await (await page.request.get("/api/tasks")).json()).tasks as { title: string }[]).filter((t) => t.title.includes(text)).length;

  await zone.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", `  ${text}\nsecond line `);
    for (const type of ["dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, text);
  const compose = page.getByRole("dialog", { name: "New Task" });
  await expect(compose.getByRole("combobox", { name: "Task" })).toHaveValue(`${text} second line`);
  expect(await count()).toBe(0);
  await page.keyboard.press("Escape");

  // An address alone (a link dragged from a browser) is the task's text.
  await zone.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text/uri-list", "https://example.com/spec");
    for (const type of ["dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(compose.getByRole("combobox", { name: "Task" })).toHaveValue("https://example.com/spec");
  await page.keyboard.press("Escape");
  await expect(compose).toHaveCount(0);

  // Inbox in the sidebar takes it too, from any page.
  await page.locator('[data-drop-target="inbox"]').evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    for (const type of ["dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, text);
  await expect(compose.getByRole("combobox", { name: "Task" })).toHaveValue(text);
  expect(await count()).toBe(0);
  await context.close();
});
