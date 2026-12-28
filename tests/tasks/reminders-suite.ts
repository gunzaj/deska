// Reminders after days away, and reminders of tasks in an archived project
// (SPEC §4.6 [Notify]), run on both task stores.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { createProject, createTask, updateProject, updateTask } = await import("@/lib/tasks/service");
const { createTaskSchema, patchTaskSchema } = await import("@/lib/tasks/model");
const { fireReminders } = await import("@/lib/tasks/notify");
const { newReminderState, reminderTick } = await import("@/lib/desktop/reminders");
const { notificationsFor, setPrefs } = await import("@/lib/tasks/prefs");
const { taskRepo } = await import("@/lib/tasks/repo");
const { LOCAL_OWNER } = await import("@/lib/local-owner");

const make = async (input: Record<string, unknown>) => {
  const r = await createTask(LOCAL_OWNER, createTaskSchema.parse({ tz: "UTC", ...input }));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const bell = async () => (await notificationsFor(LOCAL_OWNER)) as { list: { title: string; missedAt?: string | null; readAt: string | null }[]; unread: number };

export function reminderSuite(reset: () => Promise<void> | void) {
  beforeEach(async () => {
    await reset();
    vi.useFakeTimers({ now: new Date("2026-10-12T08:00:00Z"), toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("a reminder missed for days comes once, marked with its day", async () => {
    await make({ title: "Pay rent", dueDate: "2026-10-14", dueTime: "09:00" });
    await make({ title: "Ping", reminders: [{ kind: "absolute", at: "2026-10-16T07:00:00Z" }] });
    await make({ title: "This morning", dueDate: "2026-10-20", dueTime: "07:00" });
    expect(await fireReminders()).toBe(0);
    // Closed from the 12th to the 20th.
    at("2026-10-20T08:00:00Z");
    const { items } = await reminderTick(newReminderState(new Date(0)), new Date(), "UTC");
    expect(new Map(items.map((i) => [i.title, i.context]))).toEqual(
      new Map([
        ["Pay rent", "Missed reminder from 14 Oct · Overdue since Wednesday"],
        ["Ping", "Missed reminder from 16 Oct"],
        ["This morning", "Due today at 07:00"],
      ]),
    );
    const { list, unread } = await bell();
    expect(unread).toBe(3);
    expect(Object.fromEntries(list.map((n) => [n.title, n.missedAt ?? null]))).toEqual({
      "Pay rent": "2026-10-14T09:00:00.000Z",
      Ping: "2026-10-16T07:00:00.000Z",
      "This morning": null,
    });
    // Once: not on the next check, nor after another week away.
    expect(await fireReminders()).toBe(0);
    at("2026-10-28T08:00:00Z");
    expect(await fireReminders()).toBe(0);
  });

  it("a task finished meanwhile, or one whose topic is off, does not ring", async () => {
    const done = await make({ title: "Done", dueDate: "2026-10-14", dueTime: "09:00" });
    await fireReminders();
    await updateTask(LOCAL_OWNER, done.id, patchTaskSchema.parse({ completed: true }));
    await make({ title: "Quiet", dueDate: "2026-10-14", dueTime: "09:00" });
    await setPrefs(LOCAL_OWNER, { notify: { tasks: false, issueTasks: true, watchedIssues: true, watchedViews: true } });
    at("2026-10-20T08:00:00Z");
    expect(await bell()).toEqual({ list: [], unread: 0 });
    await setPrefs(LOCAL_OWNER, { notify: null });
    expect((await bell()).unread).toBe(0);
  });

  it("the first check ever goes back a day, not to every old reminder", async () => {
    await make({ title: "Old", dueDate: "2026-10-14", dueTime: "09:00" });
    await make({ title: "Yesterday", dueDate: "2026-10-19", dueTime: "09:00" });
    at("2026-10-20T08:00:00Z");
    expect((await bell()).list.map((n) => n.title)).toEqual(["Yesterday"]);
  });

  it("a clock that was set ahead and back does not skip reminders", async () => {
    at("2027-10-12T08:00:00Z");
    await fireReminders();
    at("2026-10-12T08:00:00Z");
    await make({ title: "Pay rent", dueDate: "2026-10-14", dueTime: "09:00" });
    await fireReminders();
    at("2026-10-20T08:00:00Z");
    expect((await bell()).list.map((n) => n.title)).toEqual(["Pay rent"]);
  });

  it("the last check is stored at most once an hour", async () => {
    await fireReminders();
    at("2026-10-12T08:30:00Z");
    await fireReminders();
    expect((await taskRepo().remindersCheckedAt())?.toISOString()).toBe("2026-10-12T08:00:00.000Z");
    at("2026-10-12T09:00:00Z");
    await fireReminders();
    expect((await taskRepo().remindersCheckedAt())?.toISOString()).toBe("2026-10-12T09:00:00.000Z");
  });

  it("tasks in an archived project, sub-tasks too, do not remind; those that did leave the bell", async () => {
    const project = await createProject(LOCAL_OWNER, { name: "Old plans", color: "blue" });
    if (!project.ok) throw new Error(project.error);
    const { id } = project.value;
    const parent = await make({ title: "Parent", projectId: id, dueDate: "2026-10-12", dueTime: "08:10" });
    await make({ title: "Sub", parentId: parent.id, dueDate: "2026-10-12", dueTime: "10:00" });
    await make({ title: "Mine", dueDate: "2026-10-12", dueTime: "10:00" });
    at("2026-10-12T08:11:00Z");
    expect((await bell()).list.map((n) => n.title)).toEqual(["Parent"]);

    await updateProject(LOCAL_OWNER, id, { archived: true });
    expect(await bell()).toEqual({ list: [], unread: 0 });
    at("2026-10-12T10:01:00Z");
    const { items } = await reminderTick(newReminderState(new Date(0)), new Date(), "UTC");
    expect(items.map((i) => i.title)).toEqual(["Mine"]);
    expect((await bell()).unread).toBe(1);

    // Out of the archive: what came due meanwhile is there, but does not ring.
    await updateProject(LOCAL_OWNER, id, { archived: false });
    const after = await bell();
    expect(after.list.map((n) => n.title).sort()).toEqual(["Mine", "Parent", "Sub"]);
    expect(after.list.find((n) => n.title === "Sub")?.readAt).toBeTruthy();
  });
}
