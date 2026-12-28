import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { as, resetSharedSettings, showOnlyTask } from "./helpers";

// HOME-SPEC §3.2 + CALENDAR-SPEC §3.2, §3.5: the Home Calendar panel with
// fixture events. The API is answered here, so the spec never needs the macOS
// helper and the fictional events are made relative to today.
test.beforeEach(async ({ request }) => {
  await resetSharedSettings(request);
  await setTasksOnly(request, false);
});
test.afterEach(async ({ request }) => {
  await setTasksOnly(request, false);
  await resetSharedSettings(request);
});

const setTasksOnly = (request: APIRequestContext, tasksOnly: boolean) =>
  request.post("/api/settings/mode", { headers: { "x-e2e-login": "alice" }, data: { tasksOnly } });

const todayAt = (hours: number, minutes = 0): Date => {
  const d = new Date();
  d.setHours(hours, minutes, 0, 0);
  return d;
};

type Ev = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  location?: string | null;
  attendeeCount?: number;
  joinUrl?: string | null;
  myStatus?: string | null;
};

const event = (e: Ev) => ({
  calendarId: "work",
  allDay: false,
  timeZone: null,
  location: null,
  url: null,
  myStatus: "accepted",
  organizerIsMe: false,
  attendeeCount: 0,
  isRecurring: false,
  occurrenceDate: null,
  calendarTitle: "Work",
  calendarColor: "#3366cc",
  joinUrl: null,
  ...e,
});

const prefs = { hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" };

function feed(events: Ev[], over: Record<string, unknown> = {}) {
  return {
    status: "fullAccess",
    connected: true,
    calendars: [{ id: "work", title: "Work", color: "#3366cc" }],
    events: events.map(event),
    readAt: new Date().toISOString(),
    prefs,
    ...over,
  };
}

/** Answer the events read from `body()`, so a test can change it between reads. */
function mockFeed(page: Page, body: () => unknown) {
  return page.route("**/api/calendar/events**", (route) => route.fulfill({ json: body() }));
}

test("Home shows today's meetings in order, the all-day band, the next line and the context count", async ({ browser }) => {
  const { context, page } = await as(browser);
  // The page's clock is pinned to 10:00: with the real time, a run late in the
  // evening put "in 90 minutes" on tomorrow and the second meeting left today.
  const now = todayAt(10);
  await page.clock.setFixedTime(now);
  const inMinutes = (minutes: number): Date => new Date(now.getTime() + minutes * 60_000);
  const midnight = todayAt(0);
  const tomorrow = todayAt(0);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const events: Ev[] = [
    { id: "all-day", title: "Company offsite", start: midnight.toISOString(), end: tomorrow.toISOString(), allDay: true },
    { id: "first", title: "Design review", start: inMinutes(30).toISOString(), end: inMinutes(60).toISOString() },
    { id: "second", title: "Pairing", start: inMinutes(90).toISOString(), end: inMinutes(150).toISOString() },
  ];
  await mockFeed(page, () => feed(events));
  await page.goto("/home");

  const panel = page.locator('[data-home-panel="calendar"]');
  await expect(panel).toHaveAttribute("data-calendar-state", "connected");
  await expect(panel.locator("[data-calendar-all-day]")).toContainText("Company offsite");
  await expect(panel.locator("[data-calendar-timed]")).toHaveText([/Design review/, /Pairing/]);
  await expect(panel.locator("[data-calendar-next]")).toContainText("Next: Design review in");
  // The meetings are said once, in their panel: the summary line does not count them again.
  await expect(page.locator("[data-home-summary]")).not.toContainText("meeting");
  await context.close();
});

test("an event opens a read-only popover with Join and Open in Calendar", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.deska = {
      calendar: {
        status: async () => "fullAccess",
        connect: async () => "fullAccess",
        openEvent: async (id: string) => {
          (window as unknown as { __opened: string[] }).__opened.push(id);
          return true;
        },
        openSettings: async () => {},
        onChanged: () => () => {},
      },
    } as unknown as typeof window.deska;
  });
  const start = todayAt(10);
  const end = todayAt(11);
  await mockFeed(page, () =>
    feed([
      {
        id: "evt-1",
        title: "Design review",
        start: start.toISOString(),
        end: end.toISOString(),
        location: "Room 2 · https://acme.zoom.us/j/123",
        attendeeCount: 3,
        joinUrl: "https://acme.zoom.us/j/123",
      },
    ]),
  );
  await page.goto("/home");
  await page.locator("[data-calendar-timed]").first().click();

  const popover = page.locator("[data-calendar-popover]");
  await expect(popover).toBeVisible();
  await expect(popover).toContainText("Design review");
  await expect(popover).toContainText("10:00–11:00");
  await expect(popover.locator("[data-calendar-popover-calendar]")).toHaveText("Work");
  await expect(popover.locator("[data-calendar-popover-location]")).toContainText("Room 2");
  await expect(popover.locator("[data-calendar-popover-attendees]")).toContainText("3 people");
  await expect(popover.locator("[data-calendar-join]")).toHaveAttribute("href", "https://acme.zoom.us/j/123");

  await popover.locator("[data-calendar-open-app]").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(["evt-1"]);
  await context.close();
});

test("connecting from the panel turns reading on with the default calendars", async ({ browser }) => {
  const { context, page } = await as(browser);
  let connected = false;
  await mockFeed(page, () => (connected ? feed([{ id: "a", title: "Standup", start: todayAt(9).toISOString(), end: todayAt(9, 15).toISOString() }]) : feed([], { connected: false, status: "notDetermined", calendars: [] })));
  await page.route("**/api/calendar", async (route) => {
    if (route.request().method() === "PATCH") {
      connected = true;
      await route.fulfill({ json: { prefs: { enabled: true, calendarIds: ["work"], hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" } } });
      return;
    }
    await route.fulfill({
      json: {
        status: "fullAccess",
        calendars: [{ id: "work", title: "Work", color: "#3366cc", source: "iCloud", allowsWrite: true, subscribed: false, birthday: false }],
        prefs: { enabled: false, calendarIds: [], hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" },
      },
    });
  });

  await page.goto("/home");
  const panel = page.locator('[data-home-panel="calendar"]');
  await expect(panel).toHaveAttribute("data-calendar-state", "not-connected");
  await expect(panel).toContainText("See your meetings here");
  await panel.locator("[data-calendar-connect]").click();
  await expect(panel).toHaveAttribute("data-calendar-state", "connected");
  await expect(panel).toContainText("Standup");
  await context.close();
});

test("denied access explains where to allow it; the arrows step through today and the next two weeks", async ({ browser }) => {
  const { context, page } = await as(browser);
  await mockFeed(page, () => feed([], { connected: false, status: "denied", calendars: [] }));
  await page.goto("/home");
  const panel = page.locator('[data-home-panel="calendar"]');
  await expect(panel).toHaveAttribute("data-calendar-state", "denied");
  await expect(panel).toContainText("Deska can’t read your calendars");
  await expect(panel).toContainText("System Settings");

  const tomorrow = todayAt(0);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const later = new Date(tomorrow);
  later.setHours(9, 0, 0, 0);
  const laterEnd = new Date(later.getTime() + 30 * 60_000);
  await mockFeed(page, () => feed([{ id: "tm", title: "Retro", start: later.toISOString(), end: laterEnd.toISOString() }]));
  await page.goto("/home");
  await panel.getByRole("button", { name: "Next day" }).click();
  await expect(panel.getByRole("heading", { name: "Tomorrow" })).toBeVisible();
  await expect(panel.locator("[data-calendar-timed]")).toContainText("Retro");
  await panel.getByRole("button", { name: "Previous day" }).click();
  await expect(panel.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Previous day" })).toBeDisabled();

  // Fourteen days ahead and no further; each later day is named by its weekday.
  const next = panel.getByRole("button", { name: "Next day" });
  const dayAhead = (days: number) => {
    const d = todayAt(0);
    d.setDate(d.getDate() + days);
    return d;
  };
  for (let n = 1; n <= 14; n++) {
    await next.click();
    if (n === 7) {
      await expect(panel.getByRole("heading", { name: dayAhead(7).toLocaleDateString("en-GB", { weekday: "long" }) })).toBeVisible();
      await expect(panel.locator("[data-calendar-date]")).toHaveText(dayAhead(7).toLocaleDateString("en-GB", { day: "numeric", month: "short" }));
      await expect(panel).toContainText("No meetings on");
    }
  }
  await expect(next).toBeDisabled();
  await expect(panel.locator("[data-calendar-date]")).toHaveText(dayAhead(14).toLocaleDateString("en-GB", { day: "numeric", month: "short" }));
  await panel.locator("[data-calendar-today]").click();
  await expect(panel.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(panel.locator("[data-calendar-today]")).toHaveCount(0);
  await context.close();
});

// CALENDAR-SPEC §4.3, §4.4: a task dragged from My work onto the panel gets
// that day and time in Deska (nothing is written to a calendar), then moves,
// changes length and loses its time again, each with Undo.
test("a task dragged from My work onto the grid is planned there; it moves, resizes and can lose its time again", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1280, height: 1100 } });
  const at = (h: number, m = 0) => todayAt(h, m).toISOString();
  await mockFeed(page, () => feed([{ id: "review", title: "Design review", start: at(14), end: at(15) }]));
  const title = `Plan me ${Date.now()}`;
  const created = await page.request.post("/api/tasks", { data: { title, dueDate: new Date().toLocaleDateString("en-CA") } });
  expect(created.status()).toBe(201);
  const { task } = (await created.json()) as { task: { id: string } };
  await showOnlyTask(page, task.id);
  const stored = async () => ((await (await page.request.get("/api/tasks")).json()) as { tasks: { id: string; dueDate: string | null; dueTime: string | null; durationMin: number | null }[] }).tasks.find((t) => t.id === task.id);

  // Off macOS, Alt+← / Alt+→ are also Back and Forward: a focused block must keep them.
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "Linux x86_64" }));
  await page.goto("/home");
  const panel = page.locator('[data-home-panel="calendar"]');
  await expect(panel).toHaveAttribute("data-calendar-state", "connected");
  const row = page.locator(`[data-home-panel="work"] [data-task-row="${task.id}"]`);
  await expect(row).toBeVisible();
  const column = panel.locator("[data-calendar-column]");
  const block = panel.locator(`[data-calendar-task="${task.id}"]`);
  // The grid shows 08:00–18:00: `y` pixels down the column is that minute of the day.
  const yOf = async (minute: number) => ((await column.boundingBox())!.height * (minute - 8 * 60)) / (10 * 60);

  // Drop on 14:05: the 14:00 slot, beside the meeting that is already there.
  // A drop on the meeting itself would link the task to it (SPEC §4.11); while
  // a task is dragged the meeting leaves a strip on its right for planning.
  const box = (await column.boundingBox())!;
  await row.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 10, { steps: 4 });
  const meetingBlock = panel.locator('[data-calendar-event="review"]');
  await expect(meetingBlock).toHaveAttribute("data-calendar-narrow", "true");
  await expect.poll(async () => (await meetingBlock.boundingBox())!.width).toBeLessThan(box.width * 0.75);
  await page.mouse.move(box.x + box.width - 12, box.y + (await yOf(14 * 60 + 5)), { steps: 4 });
  await page.mouse.up();
  await expect(block).toHaveAttribute("data-calendar-task-time", "14:00–14:30");
  await expect(page.locator("[data-toast]").filter({ hasText: "Planned for Today 14:00" })).toBeVisible();
  await expect(row).toContainText("14:00");
  const [meeting, planned] = [await panel.locator('[data-calendar-event="review"]').boundingBox(), await block.boundingBox()];
  expect(planned!.x).toBeGreaterThan(meeting!.x + meeting!.width - 4);
  expect(await stored()).toMatchObject({ dueTime: "14:00", durationMin: null });

  // Keyboard: a quarter hour later, then a quarter hour longer.
  await block.focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(block).toHaveAttribute("data-calendar-task-time", "14:15–14:45");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await expect(block).toHaveAttribute("data-calendar-task-time", "14:15–15:00");
  await expect.poll(async () => (await stored())?.durationMin).toBe(45);

  // A click on the bottom edge changes nothing.
  const handle = block.locator("[data-calendar-resize]");
  await handle.click();
  await expect(block).toHaveAttribute("data-calendar-task-time", "14:15–15:00");

  // The bottom edge resizes: down to 16:00.
  const edge = (await handle.boundingBox())!;
  const top = (await column.boundingBox())!.y;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2, top + (await yOf(16 * 60)) + 1, { steps: 5 });
  await page.mouse.up();
  await expect(block).toHaveAttribute("data-calendar-task-time", "14:15–16:00");
  await expect.poll(async () => (await stored())?.durationMin).toBe(105);

  // Dragged to 09:00 by its top edge, it keeps its length.
  await block.dragTo(column, { sourcePosition: { x: 60, y: 2 }, targetPosition: { x: 40, y: (await yOf(9 * 60)) + 2 } });
  await expect(block).toHaveAttribute("data-calendar-task-time", "09:00–10:45");

  // A day later: the panel follows the task, and it leaves Today in My work.
  await block.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(panel.getByRole("heading", { name: "Tomorrow" })).toBeVisible();
  await expect(block).toBeVisible();
  await expect(block).toBeFocused();
  await expect(row).toHaveCount(0);
  // Undo brings it back to today.
  await page.locator("[data-toast]").filter({ hasText: "Planned for Tomorrow 09:00" }).getByRole("button", { name: "Undo" }).click();
  await expect(block).toHaveCount(0);
  await panel.locator("[data-calendar-today]").click();
  await expect(block).toHaveAttribute("data-calendar-task-time", "09:00–10:45");
  await expect(row).toBeVisible();

  // Dropped above the grid it keeps the day and loses its time and length.
  const from = (await block.boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + 3);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 });
  const band = panel.locator("[data-calendar-drop-all-day]");
  await expect(band).toBeVisible();
  const to = (await band.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(block).toHaveCount(0);
  await expect.poll(stored).toMatchObject({ dueDate: new Date().toLocaleDateString("en-CA"), dueTime: null, durationMin: null });

  expect((await page.request.delete(`/api/tasks/${task.id}`)).ok()).toBe(true);
  await context.close();
});

test("a timed task of an archived project is not on the grid", async ({ browser }) => {
  const { context, page } = await as(browser);
  await mockFeed(page, () => feed([]));
  const project = (await (await page.request.post("/api/task-projects", { data: { name: `Archive ${Date.now()}`, color: "blue" } })).json()) as { id: string };
  const dueDate = new Date().toLocaleDateString("en-CA");
  const make = async (title: string, projectId: string | null) => ((await (await page.request.post("/api/tasks", { data: { title, dueDate, dueTime: "10:00", projectId } })).json()) as { task: { id: string } }).task.id;
  const [kept, archived] = [await make("Still planned", null), await make("Archived plan", project.id)];
  await page.goto("/home");
  const panel = page.locator('[data-home-panel="calendar"]');
  await expect(panel.locator(`[data-calendar-task="${archived}"]`)).toBeVisible();
  await page.request.patch(`/api/task-projects/${project.id}`, { data: { archived: true } });
  await page.reload();
  await expect(panel.locator(`[data-calendar-task="${kept}"]`)).toBeVisible();
  await expect(panel.locator(`[data-calendar-task="${archived}"]`)).toHaveCount(0);
  for (const id of [kept, archived]) await page.request.delete(`/api/tasks/${id}`);
  await context.close();
});

test("Settings → Calendar lists the calendars and saves each change", async ({ browser }) => {
  const { context, page } = await as(browser);
  const prefs = { enabled: true, calendarIds: ["work"], hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" };
  const patches: Record<string, unknown>[] = [];
  await page.route("**/api/calendar", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.fulfill({
        json: {
          status: "fullAccess",
          calendars: [
            { id: "work", title: "Work", color: "#3366cc", source: "iCloud", allowsWrite: true, subscribed: false, birthday: false },
            { id: "holidays", title: "Holidays", color: "#cc3333", source: "iCloud", allowsWrite: false, subscribed: true, birthday: false },
          ],
          prefs,
        },
      });
      return;
    }
    const patch = route.request().postDataJSON() as Record<string, unknown>;
    patches.push(patch);
    Object.assign(prefs, patch);
    await route.fulfill({ json: { prefs } });
  });

  await page.goto("/settings/calendar");
  const section = page.locator("[data-calendar-settings]");
  await expect(section.getByRole("checkbox", { name: "Show Work" })).toBeChecked();
  await expect(section.getByRole("checkbox", { name: "Show Holidays" })).not.toBeChecked();
  await expect(section.getByRole("checkbox", { name: "Hide declined events" })).toBeChecked();

  const holidays = section.getByRole("checkbox", { name: "Show Holidays" });
  await holidays.click();
  await expect(holidays).toBeChecked();
  await expect.poll(() => patches).toContainEqual({ calendarIds: ["work", "holidays"] });
  await section.getByRole("combobox", { name: "Week starts on" }).selectOption("sunday");
  await expect.poll(() => patches).toContainEqual({ weekStart: "sunday" });

  // Saved when the field is left: while "17" is typed it reads 01:00, before the start.
  const ends = section.getByLabel("Work day ends");
  await ends.fill("01:00");
  await expect(ends).toHaveValue("01:00");
  await ends.fill("17:30");
  await ends.blur();
  await expect.poll(() => patches).toContainEqual({ workStart: "08:00", workEnd: "17:30" });
  expect(patches.filter((p) => "workEnd" in p)).toHaveLength(1);
  // An end before the start is refused in words, and the saved time comes back.
  await ends.fill("07:00");
  await ends.blur();
  await expect(section.locator("[data-calendar-settings-message]")).toHaveText("The work day must end after it starts.");
  await expect(ends).toHaveValue("17:30");

  await section.getByRole("button", { name: "Disconnect" }).click();
  await expect.poll(() => patches).toContainEqual({ enabled: false, calendarIds: [] });
  await expect(section.getByRole("button", { name: "Connect Calendars" })).toBeVisible();
  await context.close();
});

test("tasks-only mode shows the Calendar panel", async ({ browser, request }) => {
  await setTasksOnly(request, true);
  const { context, page } = await as(browser);
  await mockFeed(page, () => feed([{ id: "a", title: "Standup", start: todayAt(9).toISOString(), end: todayAt(9, 15).toISOString() }]));
  await page.goto("/home");
  await expect(page.locator('[data-home-panel="calendar"]')).toContainText("Standup");
  await context.close();
});

test("a first read that fails says so and offers to try again (§3.3)", async ({ browser }) => {
  const { context, page } = await as(browser);
  let fail = true;
  await page.route("**/api/calendar/events**", (route) =>
    fail ? route.fulfill({ status: 500, json: { error: "calendar helper did not answer" } }) : route.fulfill({ json: feed([{ id: "a", title: "Standup", start: todayAt(9).toISOString(), end: todayAt(9, 15).toISOString() }]) }),
  );
  await page.goto("/home");
  const panel = page.locator('[data-home-panel="calendar"]');
  await expect(panel.locator("[data-calendar-error]")).toContainText("Couldn’t read your calendar");
  fail = false;
  await panel.getByRole("button", { name: "Try Again" }).click();
  await expect(panel).toContainText("Standup");
  await context.close();
});

test("Settings → Calendar offers to connect again when macOS forgot the permission", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.route("**/api/calendar", (route) =>
    route.fulfill({ json: { status: "notDetermined", calendars: [], prefs: { enabled: true, calendarIds: ["work"], hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" } } }),
  );
  await page.goto("/settings/calendar");
  const section = page.locator("[data-calendar-settings]");
  await expect(section.getByRole("button", { name: "Connect Calendars" })).toBeVisible();
  await expect(section).toContainText("after an update");
  await context.close();
});
