// The bell only tells you about work that is still open, and only about what
// Settings → Notifications keeps on: a reminder leaves the bell when its task
// (or its occurrence) is completed, and each topic can be turned off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({ getViewerLogin: async () => "alice" }));

const tasksRoute = await import("@/app/api/tasks/route");
const taskRoute = await import("@/app/api/tasks/[id]/route");
const notesRoute = await import("@/app/api/notifications/route");
const prefsRoute = await import("@/app/api/me/prefs/route");
const { __resetTasks } = await import("@/lib/tasks/repo");
const { fireReminders } = await import("@/lib/tasks/notify");
const { mutedTopics, DEFAULT_NOTIFY } = await import("@/lib/tasks/model");
const { newReminderState, reminderTick } = await import("@/lib/desktop/reminders");

type J = Record<string, unknown>;
const req = (method: string, body?: unknown) =>
  new NextRequest("http://x/api", { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = async <T,>(r: Response) => ({ status: r.status, body: (await r.json()) as T });
type T = J & { id: string; dueDate: string | null };
const create = async (body: J) => (await json<{ task: T }>(await tasksRoute.POST(req("POST", { tz: "UTC", ...body })))).body.task;
const patch = async (id: string, body: J) => json<{ task: T }>(await taskRoute.PATCH(req("PATCH", body), ctx(id)));
type N = { list: { kind: string; title: string; taskId: string | null; readAt: string | null }[]; unread: number };
const bell = async () => (await json<N>(await notesRoute.GET(req("GET")))).body;
const setNotify = async (notify: J | null) => json<J>(await prefsRoute.PATCH(req("PATCH", { notify })));

beforeEach(() => {
  __resetTasks();
  vi.useFakeTimers({ now: new Date("2026-12-08T08:00:00Z"), toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("completed tasks leave the bell", () => {
  it("a task completed before its reminder never notifies", async () => {
    const t = await create({ title: "Pay rent", dueDate: "2026-12-08", dueTime: "09:00" });
    await patch(t.id, { completed: true });
    vi.setSystemTime(new Date("2026-12-08T09:01:00Z"));
    expect(await fireReminders()).toBe(0);
    expect((await bell()).list).toEqual([]);
  });

  it("completing a task after an early reminder takes the reminder out, and undoing brings it back", async () => {
    // Reminded a day ahead, completed before the due date.
    const t = await create({ title: "Send invoice", dueDate: "2026-12-09", dueTime: "09:00", reminders: [{ kind: "relative", offsetMin: 24 * 60 }] });
    vi.setSystemTime(new Date("2026-12-08T09:01:00Z"));
    expect((await bell()).list.map((n) => n.title)).toEqual(["Send invoice"]);
    expect((await bell()).unread).toBe(1);

    await patch(t.id, { completed: true });
    expect(await bell()).toEqual({ list: [], unread: 0 });
    // The due time passes: nothing fires for a completed task.
    vi.setSystemTime(new Date("2026-12-09T09:01:00Z"));
    expect(await bell()).toEqual({ list: [], unread: 0 });

    await patch(t.id, { completed: false });
    expect((await bell()).list.map((n) => n.title)).toContain("Send invoice");
  });

  it("completing one occurrence of a recurring task hides that occurrence's reminder only", async () => {
    const t = await create({
      title: "Standup notes",
      dueDate: "2026-12-09",
      dueTime: "09:00",
      recurrence: { rule: "FREQ=DAILY", text: "every day", fromCompletion: false },
      reminders: [{ kind: "relative", offsetMin: 24 * 60 }],
    });
    vi.setSystemTime(new Date("2026-12-08T09:01:00Z"));
    expect((await bell()).unread).toBe(1);

    const done = await patch(t.id, { completed: true });
    expect(done.body.task.dueDate).toBe("2026-12-10");
    expect(await bell()).toEqual({ list: [], unread: 0 });

    // The next occurrence reminds as usual.
    vi.setSystemTime(new Date("2026-12-09T09:01:00Z"));
    const next = await bell();
    expect(next.list.map((n) => n.title)).toEqual(["Standup notes"]);
    expect(next.unread).toBe(1);
  });
});

describe("Settings → Notifications", () => {
  it("mutes topics from the settings", () => {
    expect(mutedTopics(null)).toEqual([]);
    expect(mutedTopics({ ...DEFAULT_NOTIFY, tasks: false })).toEqual(["task"]);
    expect(mutedTopics({ ...DEFAULT_NOTIFY, issueTasks: false, watchedIssues: false })).toEqual(["issue_task"]);
    // The digest goes only when neither watched kind is wanted.
    expect(mutedTopics({ ...DEFAULT_NOTIFY, watchedIssues: false, watchedViews: false })).toEqual(["watch"]);
  });

  it("saves the setting and refuses a partial or unknown one", async () => {
    const off = { ...DEFAULT_NOTIFY, tasks: false };
    expect((await setNotify(off)).body).toMatchObject({ notify: off });
    expect((await json<J>(await prefsRoute.GET(req("GET")))).body).toMatchObject({ notify: off });
    expect((await setNotify({ tasks: false })).status).toBe(400);
    expect((await setNotify({ ...DEFAULT_NOTIFY, comments: true })).status).toBe(400);
    expect((await setNotify(null)).body).toMatchObject({ notify: null });
  });

  it("turns off reminders for your own tasks but keeps those for tasks linked to an issue", async () => {
    await setNotify({ ...DEFAULT_NOTIFY, tasks: false });
    await create({ title: "Buy milk", dueDate: "2026-12-08", dueTime: "09:00" });
    await create({ title: "Review #101", dueDate: "2026-12-08", dueTime: "09:00", links: [101] });
    vi.setSystemTime(new Date("2026-12-08T09:01:00Z"));
    const state = newReminderState(new Date("2026-12-08T08:00:00Z"));
    // No macOS banner for the muted one either.
    expect((await reminderTick(state)).items.map((i) => i.title)).toEqual(["Review #101"]);
    expect(await bell()).toMatchObject({ list: [{ title: "Review #101" }], unread: 1 });

    // Turned back on, the muted reminder shows as already read: nothing rings for it.
    await setNotify(null);
    const after = await bell();
    expect(after.list.map((n) => n.title).sort()).toEqual(["Buy milk", "Review #101"]);
    expect(after.unread).toBe(1);
    expect((await reminderTick(state)).items).toEqual([]);
  });

  it("turns off reminders for tasks linked to an issue", async () => {
    await setNotify({ ...DEFAULT_NOTIFY, issueTasks: false });
    await create({ title: "Buy milk", dueDate: "2026-12-08", dueTime: "09:00" });
    await create({ title: "Review #101", dueDate: "2026-12-08", dueTime: "09:00", links: [101] });
    vi.setSystemTime(new Date("2026-12-08T09:01:00Z"));
    expect(await bell()).toMatchObject({ list: [{ title: "Buy milk" }], unread: 1 });
  });
});
