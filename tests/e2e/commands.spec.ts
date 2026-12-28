import { expect, test, type Page } from "@playwright/test";
import { as } from "./helpers";

// DESIGN-PASS-2 §5 (DP2): the menu bar's commands run in the page, the page
// tells the menu bar what applies, Undo is named and outlives its toast, and
// the window says when it is not the key window.

const unique = (s: string) => `${s} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type MenuState = { issue: { count: number } | null; task: { done: boolean } | null; undo: string | null; redo: string | null; sidebarShown: boolean; sidebarCollapsed: boolean; editing: boolean };

/**
 * The menu half of the desktop bridge, as the preload script exposes it: the
 * state the page pushes is recorded, and `command` is a menu item being chosen.
 */
async function fakeMenu(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __menuStates: unknown[]; __menuCommand?: (command: string, arg?: string) => void };
    w.__menuStates = [];
    w.deska = {
      menu: {
        setState: async (s: unknown) => void w.__menuStates.push(s),
        onCommand: (listener: (command: string, arg?: string) => void) => {
          w.__menuCommand = listener;
          return () => {};
        },
      },
    };
  });
  return {
    state: () => page.evaluate(() => (window as unknown as { __menuStates: MenuState[] }).__menuStates.at(-1) ?? null),
    command: (command: string, arg?: string) =>
      page.evaluate(([c, a]) => (window as unknown as { __menuCommand(command: string, arg?: string): void }).__menuCommand(c!, a), [command, arg] as const),
  };
}

test("the Issue menu is greyed with no issue focused and enabled with one; its items run in the page", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  await page.goto("/issues");
  const row = page.locator('[data-issue="101"]');
  await expect(row).toBeVisible();
  await expect.poll(async () => (await menu.state())?.issue ?? null).toBeNull();

  // The list's focus follows the pointer and j/k: the menu follows the list.
  await row.hover();
  await expect.poll(async () => (await menu.state())?.issue?.count).toBe(1);

  await menu.command("issue.addTask");
  const compose = page.getByRole("dialog", { name: "New Task" });
  await expect(compose).toBeVisible();
  await expect(compose).toContainText("#101");
  await page.keyboard.press("Escape");
  await expect(compose).toHaveCount(0);

  await row.hover();
  await menu.command("issue.open");
  await expect(page).toHaveURL(/[?&]issue=101\b/);
  // The open issue is what the menu acts on now, wherever the pointer went.
  await page.locator('[data-issue="100"]').hover({ position: { x: 24, y: 12 } });
  await expect(page.locator('[data-issue="100"]')).toHaveAttribute("aria-current", "true");
  await menu.command("issue.openTab");
  await expect(page.getByRole("tab", { name: /#101/ })).toBeVisible();
  await context.close();
});

test("Go, Hide Sidebar and Keyboard Shortcuts are commands: from the menu bar, or as a window event", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await expect.poll(async () => (await menu.state())?.sidebarShown).toBe(true);

  const sidebar = page.locator("[data-app-sidebar]");
  await expect(sidebar).toBeVisible();
  await menu.command("sidebar.toggle");
  await expect(sidebar).toBeHidden();
  await expect.poll(async () => (await menu.state())?.sidebarShown).toBe(false);
  // The same command from the page itself (what a context menu sends).
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "sidebar.toggle" } })));
  await expect(sidebar).toBeVisible();
  // View › Collapse Sidebar to Icons: the menu hears which of the two it is, for its label.
  await expect.poll(async () => (await menu.state())?.sidebarCollapsed).toBe(false);
  await menu.command("sidebar.collapse");
  await expect(sidebar).toHaveAttribute("data-sidebar-size", "rail");
  await expect.poll(async () => (await menu.state())?.sidebarCollapsed).toBe(true);
  await menu.command("sidebar.collapse");
  await expect(sidebar).toHaveAttribute("data-sidebar-size", "full");

  await menu.command("go", "today");
  await expect(page).toHaveURL(/\/tasks\/today$/);
  await menu.command("go", "nowhere");
  await expect(page).toHaveURL(/\/tasks\/today$/);

  await menu.command("help.shortcuts");
  await expect(page.getByRole("dialog", { name: "Keyboard Shortcuts" })).toBeVisible();
  await context.close();
});

test("Undo is named after the last action, and works after its toast is gone", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  const title = unique("Named undo");
  await page.request.post("/api/tasks", { data: { title } });
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect.poll(async () => (await menu.state())?.undo ?? null).toBeNull();

  await page.clock.install();
  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  await expect(row).toHaveCount(0);
  const toast = page.locator("[data-toast]").filter({ hasText: `Completed “${title}”` });
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await menu.state())?.undo).toBe("Complete Task");

  // The toast is long gone: 6 s of its own, then 10 more.
  await page.clock.fastForward(17_000);
  await expect(toast).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row.getByRole("checkbox", { name: `Complete "${title}"` })).toBeVisible();
  await expect.poll(async () => (await menu.state())?.undo ?? null).toBeNull();
  await expect.poll(async () => (await menu.state())?.redo).toBe("Complete Task");

  // Redo does it again; nothing is undone twice.
  await menu.command("redo");
  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await menu.state())?.undo).toBe("Complete Task");
  await context.close();
});

test("a save that fails after its toast was dismissed takes Edit › Undo back too", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  const title = unique("Late failure");
  await page.request.post("/api/tasks", { data: { title } });
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect.poll(async () => (await menu.state())?.undo ?? null).toBeNull();

  let fail = () => {};
  const held = new Promise<void>((done) => (fail = done));
  await page.route("**/api/tasks/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await held;
    return route.fulfill({ status: 500, json: { error: "boom" } });
  });
  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  const toast = page.locator("[data-toast]").filter({ hasText: `Completed “${title}”` });
  await expect.poll(async () => (await menu.state())?.undo).toBe("Complete Task");
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);

  fail();
  await expect(row.getByRole("checkbox", { name: `Complete "${title}"` })).toBeVisible();
  await expect.poll(async () => (await menu.state())?.undo ?? null).toBeNull();
  await context.close();
});

test("undoing Move to Project puts the task back where it was in its list", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  const project = await (await page.request.post("/api/task-projects", { data: { name: unique("Move back"), color: "teal" } })).json();
  const ids: string[] = [];
  for (const title of ["First", "Second", "Third"]) {
    ids.push((await (await page.request.post("/api/tasks", { data: { title: unique(title), projectId: project.id } })).json()).task.id);
  }
  await page.goto(`/tasks/p/${project.id}`);
  const order = async () => page.locator("[data-task-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-task-row")));
  await expect.poll(order).toEqual(ids);
  await page.locator(`[data-task-row="${ids[0]}"]`).focus();
  await expect.poll(async () => (await menu.state())?.task).toEqual({ done: false });

  await menu.command("task.project", "inbox");
  await expect.poll(order).toEqual([ids[1], ids[2]]);
  await expect.poll(async () => (await menu.state())?.undo).toBe("Move Task");
  await menu.command("undo");
  await expect.poll(order).toEqual(ids);
  await context.close();
});

test("a toast's Undo and Edit › Undo are one action: used once, it is gone from both", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  const title = unique("Undo once");
  const created = await page.request.post("/api/tasks", { data: { title } });
  const id = (await created.json()).task.id as string;
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ hasText: title });
  await row.focus();
  await expect.poll(async () => (await menu.state())?.task).toEqual({ done: false });

  // Task › Delete: no question first, the toast and the Edit menu offer Undo.
  await menu.command("task.delete");
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const toast = page.locator("[data-toast]").filter({ hasText: `Deleted “${title}”` });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await menu.state())?.undo).toBe("Delete Task");

  await menu.command("undo");
  await expect(row).toBeVisible({ timeout: 15_000 });
  // Undone from the menu: the toast has nothing left to offer.
  await expect(toast).toHaveCount(0);
  await expect.poll(async () => (await menu.state())?.undo ?? null).toBeNull();
  expect((await page.request.get(`/api/tasks/${id}`)).status()).toBe(200);
  await context.close();
});

test("⌘Z in a text field is the field's own undo; the menu is told a field has the keyboard", async ({ browser }) => {
  const { context, page } = await as(browser);
  const menu = await fakeMenu(page);
  const title = unique("Typing undo");
  await page.request.post("/api/tasks", { data: { title } });
  await page.goto("/tasks");
  const row = page.getByRole("listitem").filter({ hasText: title });
  await row.getByRole("checkbox", { name: `Complete "${title}"` }).click();
  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await menu.state())?.undo).toBe("Complete Task");

  await page.keyboard.press("q");
  const field = page.getByRole("dialog", { name: "New Task" }).getByRole("combobox", { name: "Task" });
  await field.fill("typed");
  await expect.poll(async () => (await menu.state())?.editing).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  // The task stays completed: the key was the field's.
  await expect.poll(async () => (await menu.state())?.undo).toBe("Complete Task");
  await expect(row).toHaveCount(0);
  await context.close();
});

test("the window says when it is not the key window, and selections go grey", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues?issue=101");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-window-active", "true");
  const peeked = page.locator("[data-peeked]").first();
  await expect(peeked).toBeVisible();
  const fill = () => peeked.evaluate((el) => getComputedStyle(el).backgroundColor);
  const active = await fill();

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(html).toHaveAttribute("data-window-active", "false");
  const grey = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.background = "var(--selection-inactive)";
    document.body.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  expect(grey).not.toBe(active);
  // The row's colours ease, so the fill arrives a moment after the attribute.
  await expect.poll(fill).toBe(grey);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(html).toHaveAttribute("data-window-active", "true");
  await expect.poll(fill).toBe(active);
  await context.close();
});

test("the Mac window: the sidebar runs to the top with room for the traffic lights, and the content has no card", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1200, height: 800 } });
  await page.goto("/tasks");
  const main = page.locator("main");
  await expect(main).toBeVisible();
  // In a browser the content is a raised card beside the sidebar.
  expect(await main.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).not.toBe("0px");
  await expect(page.locator("[data-titlebar-space]")).toBeHidden();

  // The desktop app's server puts this on <html> itself.
  await page.evaluate(() => document.documentElement.setAttribute("data-desktop", "mac"));
  const box = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().toJSON() as { top: number; left: number; height: number });
  expect((await box("[data-titlebar-space]")).height).toBe(52);
  const strip = await box("[data-tab-strip]");
  expect(strip.top).toBe(0);
  expect(strip.height).toBe(52);
  expect(await main.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("0px");
  expect((await box("main")).top).toBe(52);
  const region = (selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).getPropertyValue("-webkit-app-region"));
  expect(await region("[data-tab-strip]")).toBe("drag");
  expect(await region("[data-tab-strip] button")).toBe("no-drag");
  // See-through over the window's material, solid under Reduce Transparency.
  const body = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await body()).toBe("rgba(0, 0, 0, 0)");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
  expect(await body()).not.toBe("rgba(0, 0, 0, 0)");

  // The bell, Back and Forward follow the traffic lights: over the full sidebar's top row…
  const cluster = () => box("[data-titlebar-cluster]");
  expect(await cluster()).toMatchObject({ left: 84, top: 11.5 });
  // …and with the rail, in one title bar across the window, the content's edge below it.
  const rail = page.locator("[data-sidebar-rail-button]");
  await rail.click();
  await expect(page.locator("[data-app-sidebar]")).toHaveAttribute("data-sidebar-size", "rail");
  expect(await cluster()).toMatchObject({ left: 84, top: 11.5 });
  const edge = (selector: string) => page.locator(selector).evaluate((el) => getComputedStyle(el).borderLeftWidth);
  expect(await edge("[data-app-content]")).toBe("0px");
  expect(await edge("main")).toBe("1px");
  await rail.click();
  await expect(page.locator("[data-app-sidebar]")).toHaveAttribute("data-sidebar-size", "full");

  // Without the sidebar the top row starts after the traffic lights.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "sidebar.toggle" } })));
  await expect(page.locator("[data-app-sidebar]")).toBeHidden();
  expect(await page.locator("[data-tab-strip]").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("84px");
  expect(await cluster()).toMatchObject({ left: 84, top: 11.5 });
  await context.close();
});
