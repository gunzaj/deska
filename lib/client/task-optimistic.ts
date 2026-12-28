// What an edit looks like in the browser before the server answers. Pure, so the
// rules are unit-tested; the store applies the result and rolls it back.
import { meetingKey, uniqueMeetings } from "../calendar/meeting-link";
import type { PatchTaskInput, Reminder, Task, TaskLabel, TaskLink, TaskMeeting } from "../tasks/model";

const sameReminder = (a: Reminder, b: NonNullable<PatchTaskInput["reminders"]>[number]) =>
  a.kind === b.kind && (a.kind === "relative" ? a.offsetMin === (b as { offsetMin: number }).offsetMin : Date.parse(a.at) === Date.parse((b as { at: string }).at));

/**
 * The fields of `task` that `patch` changes, as the server will most likely
 * set them. The label, link and reminder lists are included, so a second quick
 * edit builds on the first one instead of on the list from before it (T-4).
 * Anything the browser can't know (a brand-new label's ID, a link's node ID)
 * gets a placeholder that the server's answer replaces.
 */
export function optimisticFields(task: Task, patch: PatchTaskInput, labels: readonly TaskLabel[]): Partial<Task> {
  const o: Partial<Task> = {};
  if (patch.title !== undefined) o.title = patch.title;
  if (patch.description !== undefined) o.description = patch.description;
  if (patch.priority !== undefined) o.priority = patch.priority;
  if (patch.dueDate !== undefined) o.dueDate = patch.dueDate;
  if (patch.dueTime !== undefined) o.dueTime = patch.dueTime;
  // No date, no time or recurrence (the server does the same).
  if (patch.durationMin !== undefined) o.durationMin = patch.durationMin;
  if (patch.dueDate === null) Object.assign(o, { dueTime: null, recurrence: null });
  // No time, no length (the server does the same).
  if (patch.dueDate === null || patch.dueTime === null) o.durationMin = null;
  if (patch.recurrence !== undefined) o.recurrence = patch.recurrence;
  if (patch.projectId !== undefined) o.projectId = patch.projectId;
  // Another project drops the old section, unless the patch names one (the server does the same).
  if (patch.sectionId !== undefined) o.sectionId = patch.sectionId;
  else if (patch.projectId !== undefined && patch.projectId !== task.projectId) o.sectionId = null;
  if (patch.position !== undefined) o.position = patch.position;
  if (patch.labels !== undefined) {
    const byName = new Map(labels.map((l) => [l.name.toLowerCase(), l.id]));
    o.labels = [...new Set(patch.labels.map((n) => byName.get(n.toLowerCase()) ?? `pending:${n.toLowerCase()}`))];
  }
  if (patch.links !== undefined) {
    const known = new Map(task.links.map((l) => [l.number, l]));
    o.links = patch.links.map((n): TaskLink => known.get(n) ?? { kind: "issue", nodeId: `pending:${n}`, number: n });
  }
  if (patch.meetings !== undefined) {
    // A meeting already linked keeps its copy, as on the server.
    const known = new Map(task.meetings.map((m) => [meetingKey(m), m]));
    o.meetings = uniqueMeetings(patch.meetings).map((m): TaskMeeting => known.get(meetingKey(m)) ?? { ...m, removed: false });
  }
  if (patch.reminders !== undefined) {
    const spare = [...task.reminders];
    o.reminders = patch.reminders.map((r, i): Reminder => {
      const at = spare.findIndex((x) => sameReminder(x, r));
      if (at >= 0) return spare.splice(at, 1)[0]!;
      return r.kind === "relative" ? { id: `pending:${i}`, kind: "relative", offsetMin: r.offsetMin } : { id: `pending:${i}`, kind: "absolute", at: r.at };
    });
  }
  return o;
}

/**
 * The sub-tasks that completing `parent` closes with it. None when it repeats:
 * it moves on to its next date and they stay open for that (the server does the same).
 */
export function cascadedIds(tasks: readonly Task[], parent: Task, patch: PatchTaskInput): string[] {
  if (!patch.completed || !patch.cascade || (parent.recurrence && !patch.endRecurrence)) return [];
  return tasks.filter((t) => t.parentId === parent.id && !t.completedAt).map((t) => t.id);
}

/** A label's name for display and editing; an ID the browser made up for a new label carries its name. */
export function labelNameOf(id: string, labels: readonly TaskLabel[]): string | undefined {
  return id.startsWith("pending:") ? id.slice("pending:".length) : labels.find((l) => l.id === id)?.name;
}

/**
 * The list after the server's copy of a task arrives. A task that isn't in the
 * list is added only for a create or restore (`insert`): a late answer for one
 * deleted meanwhile must not bring it back (T-15). An older copy never replaces
 * a newer one.
 */
export function mergeServerTask(prev: Task[], task: Task, insert: boolean): Task[] {
  const cur = prev.find((t) => t.id === task.id);
  if (!cur) return insert ? [...prev, task] : prev;
  if (cur.updatedAt > task.updatedAt) return prev;
  return prev.map((t) => (t.id === task.id ? task : t));
}

/** An edit on its way: per task it shows, the fields it changed and their values before it. */
export type Flight = Map<string, Partial<Task>>;

/**
 * What to show once `failed` is refused. A field a later edit has changed since
 * stays as that edit shows it; the older value goes to that edit instead, so if
 * it fails too the task is back to what was saved, not to the text that wasn't.
 */
export function takeBack(flights: readonly Flight[], failed: Flight): Flight {
  const later = flights.slice(flights.indexOf(failed) + 1);
  const back: Flight = new Map();
  for (const [id, fields] of failed) {
    const show: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) {
      const next = later.find((f) => key in (f.get(id) ?? {}));
      if (next) next.set(id, { ...next.get(id), [key]: value });
      else show[key] = value;
    }
    back.set(id, show);
  }
  return back;
}
