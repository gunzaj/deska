// Reminders and notifications (SPEC §12.6). Reminders become `notifications`
// rows lazily: when the viewer's client polls (app/api/notifications).
// The dedupe key makes each reminder occurrence fire exactly once.
import { addDays, zonedToUtc } from "./dates";
import { LOCAL_OWNER } from "../local-owner";
import { archivedTest } from "./archived";
import { mutedTopics, type NotificationTopic, type TaskCore } from "./model";
import { taskRepo } from "./repo";
import type { StoredTask } from "./store";

/** A reminder up to this late comes as usual. Later than that it is marked as missed. */
export const CATCH_UP_MS = 24 * 60 * 60_000;
/** The last check is stored this often, not on every 30 s pass. */
const CHECKED_EVERY_MS = 60 * 60_000;
/** All-day tasks have no time; relative reminders count back from this. */
export const DEFAULT_REMINDER_TIME = "09:00";

/**
 * Every reminder instant for the task's current occurrence. A timed task
 * reminds at its due time; an all-day task only through explicit reminders
 * (Q5). Keys include the due date, so a recurring task reminds again for
 * each occurrence.
 */
/** `legacyKey`: the key older versions used for a one-off task's absolute reminder. */
export function reminderTimes(t: TaskCore): { key: string; at: Date; legacyKey?: string }[] {
  const out: { key: string; at: Date; legacyKey?: string }[] = [];
  const tz = t.dueTz ?? "UTC";
  const occurrence = `${t.dueDate ?? "nodate"}T${t.dueTime ?? "allday"}`;
  if (t.dueDate && t.dueTime) out.push({ key: `due:${occurrence}`, at: zonedToUtc(t.dueDate, t.dueTime, tz) });
  for (const r of t.reminders) {
    // The instant is part of the key whether or not the task recurs, so making a
    // task recurring (or the reverse) doesn't change it and re-fire the last 24 h.
    // A one-off task's reminder used to be keyed by its ID alone: `fireReminders`
    // treats that old key as fired when it was created at or after the instant.
    if (r.kind === "absolute") out.push({ key: `abs:${r.id}:${Date.parse(r.at)}`, legacyKey: `abs:${r.id}`, at: new Date(r.at) });
    else if (t.dueDate) {
      const base = zonedToUtc(t.dueDate, t.dueTime ?? DEFAULT_REMINDER_TIME, tz);
      out.push({ key: `rel:${r.id}:${occurrence}`, at: new Date(base.getTime() - r.offsetMin * 60_000) });
    }
  }
  return out;
}

/** A reminder's group in Settings → Notifications: a task linked to a GitHub issue, or one of your own. */
export const reminderTopic = (t: Pick<TaskCore, "links">): NotificationTopic => (t.links.length ? "issue_task" : "task");

/** Turn due reminders into notifications for `login`, the local owner. Returns how many fired. */
export async function fireReminders(now = new Date(), login: string = LOCAL_OWNER): Promise<number> {
  const repo = taskRepo();
  const dayAgo = now.getTime() - CATCH_UP_MS;
  // After days closed (a holiday), back to the last check: what came due in
  // between is shown once, marked as missed. Never further: what is older was
  // handled then, or belongs to a task that never had a reminder due.
  const last = (await repo.remindersCheckedAt())?.getTime() ?? null;
  const since = new Date(last !== null && last < dayAgo ? last : dayAgo);
  // Wide enough for any zone and the longest relative reminder (14 days).
  const candidates = await repo.reminderCandidates(addDays(since.toISOString().slice(0, 10), -1), addDays(now.toISOString().slice(0, 10), 15), since, now);
  const muted = candidates.length ? mutedTopics((await repo.prefs(login)).notify) : [];
  const isArchived = candidates.length ? await archivedTasks(candidates, login) : () => false;
  const due = candidates.flatMap((t) => reminderTimes(t).map((r) => ({ t, r })));
  // In the order they came due, so the newest is on top of the bell.
  due.sort((a, b) => a.r.at.getTime() - b.r.at.getTime());
  let fired = 0;
  for (const { t, r } of due) {
    // Only reminders that came due after the task existed, within the window.
    if (r.at > now || r.at <= since || r.at.getTime() <= Date.parse(t.createdAt)) continue;
    if (r.legacyKey) {
      const old = await repo.notificationAt(`rem:${t.id}:${r.legacyKey}`);
      if (old && Date.parse(old) >= r.at.getTime()) continue;
    }
    const topic = reminderTopic(t);
    // A turned-off topic or an archived project still records the reminder,
    // already read: turning it back on, or taking the project out of the
    // archive, must not bring the last day's reminders back as new.
    const added = await repo.addNotification({
      login,
      kind: "reminder",
      taskId: t.id,
      title: t.title,
      dedupeKey: `rem:${t.id}:${r.key}`,
      topic,
      occurrence: t.dueDate,
      missedAt: r.at.getTime() <= dayAgo ? r.at.toISOString() : null,
      read: muted.includes(topic) || isArchived(t),
    });
    if (added) fired++;
  }
  // Last, so a pass that failed is made up for by the next one. A stored time
  // ahead of the clock (it was set back) is replaced.
  if (last === null || last > now.getTime() || now.getTime() - last >= CHECKED_EVERY_MS) await repo.setRemindersCheckedAt(now);
  return fired;
}

/** The archived test for these tasks, whose parents are not among them (`archivedTest`). */
async function archivedTasks(tasks: readonly StoredTask[], login: string): Promise<(t: StoredTask) => boolean> {
  const repo = taskRepo();
  const projects = await repo.projects(login);
  if (!projects.some((p) => p.archived)) return () => false;
  const parents = await repo.getMany([...new Set(tasks.flatMap((t) => t.parentId ?? []))]);
  const all = [...tasks, ...parents];
  const placed = await repo.placements(login);
  const test = archivedTest(all.map((t) => ({ ...t, projectId: placed.get(t.id)?.projectId ?? null })), projects);
  return (t) => test({ ...t, projectId: placed.get(t.id)?.projectId ?? null });
}
