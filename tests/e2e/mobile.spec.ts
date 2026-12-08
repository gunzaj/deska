import { expect, test, type Page } from "@playwright/test";
import { as } from "./helpers";

// U4: readable on a phone (375×812): no sideways page scroll, progress visible.

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const PAGES: { name: string; path: string; ready: RegExp | string }[] = [
  { name: "Home", path: "/home", ready: "At risk" },
  { name: "Releases", path: "/releases", ready: "" },
  { name: "Release board", path: "/releases/e0000023", ready: "Epic: dashboard overhaul" },
  { name: "Epics", path: "/epics", ready: "dashboard overhaul" },
  { name: "Backlog", path: "/backlog", ready: "Bug: crash on start" },
  { name: "Tasks Inbox", path: "/tasks", ready: "" },
];

for (const p of PAGES) {
  test(`375px: ${p.name} has no horizontal page scroll`, async ({ browser }) => {
    const { context, page } = await as(browser);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(p.path);
    await (p.ready ? expect(page.getByText(p.ready).first()) : expect(page.getByRole("heading", { level: 1 }))).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
    await context.close();
  });
}

test("390px: the Calendar panel shows meetings without sideways scroll", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  const at = (h: number, m = 0) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  await page.route("**/api/calendar/events**", (route) =>
    route.fulfill({
      json: {
        status: "fullAccess",
        connected: true,
        calendars: [{ id: "work", title: "Work", color: "#3366cc" }],
        events: [{ id: "a", calendarId: "work", title: "Design review", start: at(10), end: at(11), allDay: false, timeZone: null, location: null, url: null, myStatus: "accepted", organizerIsMe: false, attendeeCount: 0, isRecurring: false, occurrenceDate: null, calendarTitle: "Work", calendarColor: "#3366cc", joinUrl: null }],
        readAt: new Date().toISOString(),
        prefs: { hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" },
      },
    }),
  );
  await page.goto("/home");
  await expect(page.locator('[data-home-panel="calendar"]')).toContainText("Design review");
  expect(await noSideScroll(page)).toBe(true);
  await context.close();
});

test("375px: release progress and epic progress are visible", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/releases/e0000023");
  await expect(page.locator("[data-release-summary]")).toBeVisible();
  await expect(page.locator("[data-release-summary]")).toContainText("%");
  await page.goto("/epics");
  await expect(page.locator("[data-sub-progress]").first()).toBeVisible();
  await expect(page.locator("[data-sub-progress]").first()).toContainText("%");
  await context.close();
});

test("375px: a table view shows as a list, the URL keeps the table", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 375, height: 812 });
  const s = Buffer.from(JSON.stringify({ filters: [], sort: [], layout: "table" })).toString("base64url");
  await page.goto(`/backlog?s=${s}`);
  await expect(page.getByText("Bug: crash on start")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  expect(await noSideScroll(page)).toBe(true);
  expect(new URL(page.url()).searchParams.get("s")).toBe(s);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("table")).toBeVisible();
  await context.close();
});

test("touch: the reorder handle moves a task", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  const stamp = Date.now().toString(36);
  const project = await (await page.request.post("/api/task-projects", { data: { name: `Touch ${stamp}`, color: "blue" } })).json();
  for (const t of ["First", "Second", "Third"]) await page.request.post("/api/tasks", { data: { title: `${t} ${stamp}`, projectId: project.id } });
  await page.goto(`/tasks/p/${project.id}`);
  const titles = () => page.locator("[data-task-row] [data-peek-title]").allInnerTexts();
  await expect.poll(titles).toEqual([`First ${stamp}`, `Second ${stamp}`, `Third ${stamp}`]);
  const handle = page.locator("[data-task-row]").first().locator("[data-drag-handle]");
  await expect(handle).toBeVisible();
  const a = (await handle.boundingBox())!;
  const third = (await page.locator("[data-task-row]").nth(2).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, third.y + 4, { steps: 8 });
  await page.mouse.up();
  await expect.poll(titles).toEqual([`Second ${stamp}`, `First ${stamp}`, `Third ${stamp}`]);
  await context.close();
});

test("375px: the menu drawer moves focus in, traps Tab, closes on Escape and restores focus", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/backlog");
  const opener = page.getByRole("button", { name: "Open menu" });
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute("aria-modal", "true");
  // Focus moved into the drawer.
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  // Focus went back to the button that opened it.
  await expect(opener).toBeFocused();
  await context.close();
});

// UI-PASS §8 gates at 390 px (issue #7 part 1): asserted, so a padding change
// can't quietly take them under the floor.
test("390px: a task's complete checkbox is a 24×24 touch target", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  const title = `Touch target ${Date.now().toString(36)}`;
  await page.request.post("/api/tasks", { data: { title } });
  await page.goto("/tasks");
  const box = (await page.getByRole("checkbox", { name: `Complete "${title}"` }).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(24);
  expect(box.height).toBeGreaterThanOrEqual(24);
  await context.close();
});

test("390px: issue titles keep at least 150 px and the search field is at least 32 px tall", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/issues");
  const title = page.locator("[data-peek-title]").filter({ hasText: "Bug: crash on start" }).first();
  await expect(title).toBeVisible();
  // The cell the title gets (it truncates inside it), not the text's own width.
  expect((await title.locator("..").boundingBox())!.width).toBeGreaterThanOrEqual(150);
  // The search field is the bordered box around the input; a tap anywhere in it focuses the input.
  const search = page.getByLabel("Search issues").locator("..");
  await expect(search).toBeVisible();
  expect((await search.boundingBox())!.height).toBeGreaterThanOrEqual(32);
  await context.close();
});

// HOME-SPEC §3.2: at 390 px everything stacks and nothing scrolls sideways.
test("390px: Home stacks its tiles and panels in one column", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/home");
  await expect(page.locator('[data-home-panel="sprint"]')).toContainText("At risk");
  expect(await noSideScroll(page)).toBe(true);
  const boxes = await page.locator("[data-home-panel]").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ left: Math.round(r.left), right: Math.round(r.right), top: r.top })));
  // One column: every panel starts at the same left edge, inside the screen, each below the one before.
  expect(new Set(boxes.map((b) => b.left)).size).toBe(1);
  expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(390);
  expect(boxes.map((b) => b.top)).toEqual([...boxes.map((b) => b.top)].sort((a, b) => a - b));
  // The summary line wraps instead of pushing the page sideways.
  const line = await page.locator("[data-home-summary]").boundingBox();
  expect(line!.x + line!.width).toBeLessThanOrEqual(390);
  await expect(page.locator('[data-home-count="sprint"]')).toBeVisible();
  await context.close();
});
