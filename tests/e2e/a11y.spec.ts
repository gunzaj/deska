import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { as, writesOn } from "./helpers";

// U2: no serious or critical axe violations on the main screens.

async function audit(page: Page, within?: string) {
  // Reduced motion still fades (DESIGN-PASS-2 §8.4), so let every fade that
  // ends come to its end first: axe would measure contrast at partial opacity.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))));
  const axe = new AxeBuilder({ page });
  const r = await (within ? axe.include(within) : axe).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.impact} ${v.id}: ${v.help} — ${v.nodes.length} node(s): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

const SCREENS: { name: string; go: (page: Page) => Promise<void> }[] = [
  { name: "Home", go: async (page) => { await page.goto("/home"); await expect(page.locator('[data-home-panel="sprint"]')).toContainText("At risk"); } },
  { name: "Board", go: async (page) => { await page.goto("/releases/e0000023"); await expect(page.getByText("Epic: dashboard overhaul")).toBeVisible(); } },
  { name: "Backlog", go: async (page) => { await page.goto("/backlog"); await expect(page.getByText("Bug: crash on start")).toBeVisible(); } },
  { name: "Tasks Inbox", go: async (page) => { await page.goto("/tasks"); await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible(); } },
  { name: "Onboarding", go: async (page) => { await page.goto("/onboarding"); await expect(page.getByRole("heading", { name: "How to create it" })).toBeVisible(); } },
  { name: "Settings", go: async (page) => { await page.goto("/settings/github"); await expect(page.getByRole("dialog", { name: "Settings" }).getByRole("heading", { name: "GitHub", exact: true })).toBeVisible(); } },
  {
    name: "Issue panel",
    go: async (page) => {
      await page.goto("/backlog?issue=102");
      await expect(page.getByRole("complementary", { name: "Issue #102" })).toBeVisible();
    },
  },
  {
    name: "Task panel",
    go: async (page) => {
      const r = await page.request.post("/api/tasks", { data: { title: `a11y task ${Date.now()}` } });
      const id = (await r.json()).task.id;
      await page.goto(`/tasks?task=${id}`);
      await expect(page.getByRole("complementary", { name: "Task" })).toBeVisible();
    },
  },
];

for (const s of SCREENS) {
  test(`axe: ${s.name} has no serious or critical violations`, async ({ browser }) => {
    const { context, page } = await as(browser);
    // The shortest fades, and `audit` waits for them to end.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await s.go(page);
    expect(await audit(page)).toEqual([]);
    await context.close();
  });
}

// The Break Down dialog with a suggestion and a question in it, in both themes (SPEC §4.8).
for (const colorScheme of ["light", "dark"] as const) {
  test(`axe: Break Down has no serious or critical violations (${colorScheme})`, async ({ browser }) => {
    const { context, page } = await as(browser);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
    await writesOn(page);
    await page.route("**/api/ai/status", (route) => route.fulfill({ json: { ready: true, reason: null } }));
    await page.route("**/api/issues/100/breakdown", (route) =>
      route.fulfill({ json: { job: { id: "j", state: "done", createdAt: "2026-11-11T10:00:00.000Z", error: null, provider: "claude-code", model: "sonnet", result: { tickets: [{ title: "Store it", description: "So it lasts." }], questions: ["What about old data?"] } } } }),
    );
    await page.goto("/backlog?issue=100");
    await page.getByRole("button", { name: "Break Down…" }).click();
    const dialog = page.getByRole("dialog", { name: "Break Down #100" });
    await dialog.getByRole("button", { name: "Suggest Tickets" }).click();
    await expect(dialog.getByLabel("Ticket 1 description")).toHaveValue("So it lasts.");
    // The dialog itself: the page behind it has its own colours, some of them GitHub's.
    expect(await audit(page, "[data-breakdown]")).toEqual([]);
    await context.close();
  });
}

// HOME-SPEC §3.8: Home in both themes.
test("axe: Home in the dark theme has no serious or critical violations", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { colorScheme: "dark" });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto("/home");
  await expect(page.locator('[data-home-panel="sprint"]')).toContainText("At risk");
  expect(await audit(page)).toEqual([]);
  await context.close();
});

// CALENDAR-SPEC §3.5: the Calendar panel in both themes, with meetings in it.
const calendarFixture = () => {
  const at = (h: number, m = 0) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  return {
    status: "fullAccess",
    connected: true,
    calendars: [{ id: "work", title: "Work", color: "#3366cc" }],
    events: [
      { id: "a", calendarId: "work", title: "Design review", start: at(10), end: at(11), allDay: false, timeZone: null, location: "Room 2", url: null, myStatus: "accepted", organizerIsMe: false, attendeeCount: 3, isRecurring: false, occurrenceDate: null, calendarTitle: "Work", calendarColor: "#3366cc", joinUrl: "https://acme.zoom.us/j/1" },
      { id: "b", calendarId: "work", title: "Pairing", start: at(10, 30), end: at(11, 30), allDay: false, timeZone: null, location: null, url: null, myStatus: "accepted", organizerIsMe: false, attendeeCount: 0, isRecurring: false, occurrenceDate: null, calendarTitle: "Work", calendarColor: "#3366cc", joinUrl: null },
    ],
    readAt: new Date().toISOString(),
    prefs: { hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" },
  };
};

for (const scheme of ["light", "dark"] as const) {
  test(`axe: the Calendar panel has no serious or critical violations (${scheme})`, async ({ browser }) => {
    const { context, page } = await as(browser, "alice", { colorScheme: scheme });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
    await page.route("**/api/calendar/events**", (route) => route.fulfill({ json: calendarFixture() }));
    // A planned task on the grid too (CALENDAR-SPEC §4.4), next to the meetings.
    const planned = await page.request.post("/api/tasks", { data: { title: `a11y planned ${Date.now()}`, dueDate: new Date().toLocaleDateString("en-CA"), dueTime: "10:30", durationMin: 45, priority: 1 } });
    const { task } = (await planned.json()) as { task: { id: string } };
    await page.goto("/home");
    await expect(page.locator('[data-home-panel="calendar"]')).toHaveAttribute("data-calendar-state", "connected");
    await expect(page.locator("[data-calendar-timed]")).toHaveCount(2);
    await expect(page.locator(`[data-calendar-task="${task.id}"]`)).toBeVisible();
    expect(await audit(page)).toEqual([]);
    await page.request.delete(`/api/tasks/${task.id}`);
    await context.close();
  });
}

test("Tab reaches the first issue row; Enter opens the panel; Esc closes it and focus is back on the row", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/backlog");
  const first = page.locator("[data-row-id]").first();
  await expect(first).toBeVisible();
  const firstNumber = await first.getAttribute("data-issue");
  // Tab from the start of the page until the first row has focus.
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  let reached = false;
  for (let n = 0; n < 80 && !reached; n++) {
    await page.keyboard.press("Tab");
    reached = await first.evaluate((el) => el === document.activeElement);
  }
  expect(reached).toBe(true);
  await page.keyboard.press("Enter");
  const panel = page.getByRole("complementary", { name: `Issue #${firstNumber}` });
  await expect(panel).toBeVisible();
  // Focus moved into the panel (its heading).
  await expect.poll(() => panel.evaluate((p) => p.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-issue"))).toBe(firstNumber);
  await context.close();
});

test("Tab inside the quick-add dialog never leaves it", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/tasks");
  await page.getByRole("button", { name: "New Task" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Task" });
  await expect(dialog).toBeVisible();
  for (let n = 0; n < 25; n++) {
    await page.keyboard.press(n % 3 === 2 ? "Shift+Tab" : "Tab");
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  await context.close();
});

test("Alt+↓ moves a task down and the order survives a reload", async ({ browser }) => {
  const { context, page } = await as(browser);
  const stamp = Date.now().toString(36);
  const project = await (await page.request.post("/api/task-projects", { data: { name: `Order ${stamp}`, color: "blue" } })).json();
  for (const t of ["First", "Second", "Third"]) await page.request.post("/api/tasks", { data: { title: `${t} ${stamp}`, projectId: project.id } });
  await page.goto(`/tasks/p/${project.id}`);
  const titles = () => page.locator("[data-task-row] [data-peek-title]").allInnerTexts();
  await expect.poll(titles).toEqual([`First ${stamp}`, `Second ${stamp}`, `Third ${stamp}`]);
  await page.locator("[data-task-row]").first().focus();
  // The reorder is optimistic; wait for the server to have the new position before reloading.
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && /\/api\/tasks\/[^/]+$/.test(new URL(r.url()).pathname) && r.ok());
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(titles).toEqual([`Second ${stamp}`, `First ${stamp}`, `Third ${stamp}`]);
  // Focus stays on the moved task.
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent ?? "")).toContain(`First ${stamp}`);
  await saved;
  await page.reload();
  await expect.poll(titles).toEqual([`Second ${stamp}`, `First ${stamp}`, `Third ${stamp}`]);
  await context.close();
});

// DESIGN-PASS-2 §3 #11: the Mac's Increase Contrast and Reduce Transparency.
test("Increase Contrast: a thicker focus ring, darker borders and secondary text", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/tasks");
  const read = () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return { border: style.getPropertyValue("--border").trim(), muted: style.getPropertyValue("--fg-muted").trim() };
    });
  const usual = await read();
  await page.emulateMedia({ contrast: "more" });
  const more = await read();
  expect(more.border).not.toBe(usual.border);
  expect(more.muted).not.toBe(usual.muted);
  // The ring on whatever the keyboard reaches first.
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineWidth);
  expect(ring).toBe("3px");
  await page.emulateMedia({ contrast: "no-preference" });
  expect(await read()).toEqual(usual);
  await context.close();
});

test("Reduce Transparency: every material is its solid token", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/tasks");
  // Make a material see-through, as the desktop sidebar is, then ask for less transparency.
  await page.addStyleTag({ content: ":root { --material-sidebar: transparent; }" });
  const material = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--material-sidebar").trim());
  expect(await material()).toBe("transparent");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
  const sunken = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sunken").trim());
  expect(await material()).toBe(sunken);
  await context.close();
});

// Native selects drop the browser outline (`outline-none`), so they mark focus
// with the focus border instead, the way inputs and buttons do. Without it, a
// keyboard user tabbing onto one of these saw nothing change.
async function expectFocusBorder(page: Page, select: Locator) {
  await expect(select).toBeVisible();
  const idle = await select.evaluate((el) => getComputedStyle(el).borderTopColor);
  // Arrive by keyboard: focus it, step back, then Tab onto it again.
  await select.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(select).toBeFocused();
  const style = await select.evaluate((el) => {
    const probe = document.createElement("div");
    probe.style.border = "1px solid var(--focus)";
    el.parentElement!.appendChild(probe);
    const focus = getComputedStyle(probe).borderTopColor;
    probe.remove();
    const s = getComputedStyle(el);
    return { border: s.borderTopColor, outline: s.outlineStyle, focus };
  });
  expect(style.outline).toBe("none");
  expect(style.border).toBe(style.focus);
  expect(style.border).not.toBe(idle);
}

for (const scheme of ["light", "dark"] as const) {
  test(`Tabbing onto a native select shows the focus border (${scheme})`, async ({ browser }) => {
    const { context, page } = await as(browser, "alice", { colorScheme: scheme });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: scheme });
    const label = (await (await page.request.post("/api/task-labels", { data: { name: `focus ${Date.now().toString(36)}` } })).json()) as { id: string };
    try {
      // Explorer → Display: the sort select and "Add sort key".
      await page.goto("/backlog");
      await expect(page.getByText("Bug: crash on start")).toBeVisible();
      await page.getByRole("button", { name: "Display" }).click();
      await expectFocusBorder(page, page.getByLabel("Sort by"));
      await expectFocusBorder(page, page.getByLabel("Add sort key"));
      await page.keyboard.press("Escape");

      // Settings › Appearance → My default.
      await page.goto("/settings/appearance");
      await expectFocusBorder(page, page.getByRole("dialog", { name: "Settings" }).getByLabel("My default"));
      await page.keyboard.press("Escape");

      // Insights → Scope.
      await page.goto("/insights");
      await expectFocusBorder(page, page.getByLabel("Scope"));

      // Tasks Inbox → Filter by label (shown once a label exists).
      await page.goto("/tasks");
      await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
      await expectFocusBorder(page, page.getByLabel("Filter by label"));
    } finally {
      await page.request.delete(`/api/task-labels/${label.id}`);
      await context.close();
    }
  });
}
