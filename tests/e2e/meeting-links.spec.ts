import { expect, test, type Page } from "@playwright/test";
import { as, resetSharedSettings } from "./helpers";

// SPEC §4.11 + CALENDAR-SPEC §7a: tasks linked to calendar meetings. The
// events route is answered here with fictional meetings made relative to
// today, so the spec never needs the macOS helper. The Home panel shares the
// settings server with calendar-home.spec.ts.
test.beforeEach(async ({ request }) => {
  await resetSharedSettings(request);
});
test.afterEach(async ({ request }) => {
  await resetSharedSettings(request);
});

const todayAt = (hours: number, minutes = 0): Date => {
  const d = new Date();
  d.setHours(hours, minutes, 0, 0);
  return d;
};

const meeting = (id: string, title: string, start: Date, end: Date, over: Record<string, unknown> = {}) => ({
  id,
  calendarId: "work",
  title,
  start: start.toISOString(),
  end: end.toISOString(),
  allDay: false,
  timeZone: null,
  location: null,
  url: null,
  meetingUrl: null,
  myStatus: "accepted",
  organizerIsMe: false,
  attendeeCount: 4,
  isRecurring: false,
  occurrenceDate: null,
  calendarTitle: "Work",
  calendarColor: "#3366cc",
  joinUrl: null,
  ...over,
});

const prefs = { hideDeclined: true, weekStart: "monday", workStart: "08:00", workEnd: "18:00" };

/** The page's clock is pinned to 09:00, so every meeting below is still ahead. */
async function setup(page: Page) {
  await page.clock.setFixedTime(todayAt(9));
  const tomorrow = (h: number, m = 0) => {
    const d = todayAt(h, m);
    d.setDate(d.getDate() + 1);
    return d;
  };
  const events = [
    meeting("ev-review", "Pricing review", todayAt(14), todayAt(15), { joinUrl: "https://meet.google.com/abc-defg-hij" }),
    meeting("ev-standup", "Standup", tomorrow(10), tomorrow(10, 15), { isRecurring: true, occurrenceDate: tomorrow(10).toISOString() }),
  ];
  await page.route("**/api/calendar/events**", (route) =>
    route.fulfill({ json: { status: "fullAccess", connected: true, calendars: [{ id: "work", title: "Work", color: "#3366cc" }], events, readAt: new Date().toISOString(), prefs } }),
  );
}

type Stored = { id: string; title: string; dueDate: string | null; dueTime: string | null; completedAt: string | null; meetings: { eventId: string; title: string }[] };
const stored = async (page: Page, id: string) => ((await (await page.request.get("/api/tasks")).json()) as { tasks: Stored[] }).tasks.find((t) => t.id === id);

test("a meeting's popover adds a task for it, lists it with a checkbox, and the block counts it", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1280, height: 1000 } });
  await setup(page);
  await page.goto("/home");
  const panel = page.locator('[data-home-panel="calendar"]');
  const block = panel.locator('[data-calendar-event="ev-review"]');
  await block.click();
  const popover = page.locator("[data-calendar-popover]");
  await expect(popover.locator("[data-meeting-tasks]")).toContainText("No tasks for this meeting yet");
  await popover.locator("[data-meeting-add-task]").click();

  // Quick add opens with the meeting attached.
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator('[data-meeting-chip="ev-review"]')).toContainText("Pricing review");
  const title = `Prepare the numbers ${Date.now()}`;
  await dialog.getByRole("combobox", { name: "Task" }).fill(title);
  await dialog.getByRole("button", { name: "Create Task" }).click();

  // The task panel shows the meeting, and the task is due when the meeting starts.
  const link = page.locator('[data-meeting-link="ev-review"]');
  await expect(link).toContainText("Pricing review");
  const id = new URL(page.url()).searchParams.get("task")!;
  const day = todayAt(14);
  const ymd = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  expect(await stored(page, id)).toMatchObject({ title, dueDate: ymd, dueTime: "14:00", meetings: [{ eventId: "ev-review", title: "Pricing review" }] });

  // Back on Home, the block counts one open task and its popover lists it.
  await page.keyboard.press("Escape");
  await expect(block.locator("[data-calendar-event-tasks]")).toHaveAttribute("data-calendar-event-tasks", "1");
  await block.click();
  const row = popover.locator(`[data-meeting-task="${id}"]`);
  await expect(row).toContainText(title);
  await row.getByRole("checkbox").click();
  await expect.poll(async () => (await stored(page, id))?.completedAt).not.toBeNull();
  await expect(block.locator("[data-calendar-event-tasks]")).toHaveAttribute("data-calendar-event-tasks", "done:1");
  await context.close();
});

test("a task dropped on a meeting is linked to it and keeps its date; Undo unlinks it", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1280, height: 1100 } });
  await setup(page);
  const title = `Research pricing ${Date.now()}`;
  const today = new Date().toLocaleDateString("en-CA");
  const created = await page.request.post("/api/tasks", { data: { title, dueDate: today } });
  const { task } = (await created.json()) as { task: { id: string } };
  await page.goto("/home");

  const row = page.locator(`[data-home-panel="work"] [data-task-row="${task.id}"]`);
  const block = page.locator('[data-home-panel="calendar"] [data-calendar-event="ev-review"]');
  await row.dragTo(block);
  await expect(page.locator("[data-toast]").filter({ hasText: `Linked “${title}” to Pricing review` })).toBeVisible();
  await expect.poll(async () => (await stored(page, task.id))?.meetings.map((m) => m.eventId)).toEqual(["ev-review"]);
  expect(await stored(page, task.id)).toMatchObject({ dueDate: today, dueTime: null });
  // The row shows the meeting; a click on the chip opens the meeting, not the task.
  const chip = row.locator('[data-meeting-chip="ev-review"]');
  await expect(chip).toContainText("Pricing review");
  await chip.click();
  await expect(page.locator("[data-calendar-popover] [data-calendar-join]")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("task")).toBeNull();
  await page.keyboard.press("Escape");

  await page.locator("[data-toast]").filter({ hasText: "Linked" }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await stored(page, task.id))?.meetings).toEqual([]);
  await context.close();
});

test("@ in quick add and Link meeting in the task panel link the next meetings", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { viewport: { width: 1280, height: 1000 } });
  await setup(page);
  await page.goto("/tasks");
  await page.getByRole("heading", { level: 1, name: "Inbox" }).click();
  await page.keyboard.press("q");
  const dialog = page.getByRole("dialog", { name: "New Task" });
  const input = dialog.getByRole("combobox", { name: "Task" });
  const title = `Agenda ${Date.now()}`;
  await input.fill(`${title} @stand`);
  await expect(dialog.getByRole("option", { name: /Standup/ })).toBeVisible();
  await page.keyboard.press("Enter");
  // The word becomes a chip; the title stays clean.
  await expect(input).toHaveValue(`${title} `);
  await expect(dialog.locator('[data-meeting-chip^="ev-standup"]')).toContainText("Standup");
  await dialog.getByRole("button", { name: "Create Task" }).click();

  const panel = page.locator('[data-meeting-link^="ev-standup"]');
  await expect(panel).toContainText("Standup");
  // The picker offers only meetings not linked yet.
  await page.locator("[data-link-meeting]").click();
  const picker = page.getByRole("listbox");
  await expect(picker.getByRole("option")).toHaveText([/Pricing review/]);
  await picker.getByRole("option", { name: /Pricing review/ }).click();
  await expect(page.locator('[data-meeting-link="ev-review"]')).toBeVisible();
  // Unlink.
  await page.getByRole("button", { name: "Unlink Standup" }).click();
  await expect(panel).toHaveCount(0);
  await context.close();
});
