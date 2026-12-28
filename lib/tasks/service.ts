import { randomUUID } from "node:crypto";
import { addDays, daysBetween, localToday, shiftInstant, zonedToUtc } from "./dates";
import { tasksChanged } from "../desktop/events";
import { meetingKey, uniqueMeetings } from "../calendar/meeting-link";
import type { CreateTaskInput, MeetingRef, PatchTaskInput, Reminder, ReminderInput, Task, TaskLabel, TaskLink, TaskMeeting, TaskProject, TaskSection } from "./model";
import { DEFAULT_REMINDER_TIME } from "./notify";
import { rollMeetings } from "./meeting-roll";
import { nextOccurrence, pinMonthDay, repinMonthDay } from "./recurrence";
import { taskRepo, type StoredTask, type TaskRepo } from "./repo";
import { bad, noResolve, notFound, type Resolve, type Result } from "./result";
import { ensureLabels, ownProject, ownSection, publicSection, view, viewOne } from "./task-view";

/**
 * Task operations for the API (SPEC §12). Nothing here calls GitHub or depends
 * on WRITE_MODE: tasks are Deska-native data.
 *
 * Every function takes the owner key (LOCAL_OWNER, lib/local-owner.ts): all
 * tasks belong to this install, whichever GitHub account is connected (§4.6).
 */
/**
 * Turn requested numbers into links. Numbers already linked keep their stored
 * link even if the item has since left the cache; new ones must resolve.
 */
function resolveLinks(numbers: number[], resolve: Resolve, existing: TaskLink[] = []): { links: TaskLink[]; missing: number[] } {
  const links: TaskLink[] = [];
  const missing: number[] = [];
  for (const n of [...new Set(numbers)]) {
    const kept = existing.find((l) => l.number === n);
    const r = kept ?? resolve(n);
    if (!r) missing.push(n);
    else links.push({ kind: r.kind, nodeId: r.nodeId, number: r.number });
  }
  return { links, missing };
}

/**
 * The meetings to keep (§4.11): one per occurrence, in the order asked. A
 * meeting already linked keeps the copy Deska has (a later calendar read
 * refreshes it); a new one takes the copy the browser read.
 */
function resolveMeetings(refs: MeetingRef[], existing: TaskMeeting[] = []): TaskMeeting[] {
  const kept = new Map(existing.map((m) => [meetingKey(m), m]));
  return uniqueMeetings(refs).map((r) => kept.get(meetingKey(r)) ?? { ...r, occurrence: r.occurrence ? new Date(r.occurrence).toISOString() : null, start: new Date(r.start).toISOString(), end: new Date(r.end).toISOString(), removed: false });
}

/**
 * Give reminders IDs. The client always sends the full set, so a reminder that
 * matches an existing one keeps its ID: the ID is part of the dedupe key, and a
 * new one would fire an already-fired reminder again.
 */
function withIds(list: ReminderInput[], existing: Reminder[] = []): Reminder[] {
  const unused = [...existing];
  const same = (a: Reminder, b: ReminderInput) =>
    a.kind === "relative" ? b.kind === "relative" && a.offsetMin === b.offsetMin : b.kind === "absolute" && Date.parse(a.at) === Date.parse(b.at);
  const key = (r: Reminder | ReminderInput) => (r.kind === "relative" ? `rel:${r.offsetMin}` : `abs:${Date.parse(r.at)}`);
  const out: Reminder[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    // Two identical reminders are one: a second row would fire twice (no DB
    // unique constraint catches it, so dedupe here).
    const k = key(r);
    if (seen.has(k)) continue;
    seen.add(k);
    const i = unused.findIndex((e) => same(e, r));
    const match = i >= 0 ? unused.splice(i, 1)[0]! : null;
    // A snooze stays one: the client resends the set without the flag.
    const snooze = r.kind === "absolute" && (r.snooze || (match?.kind === "absolute" && match.snooze));
    const { snooze: _s, ...rest } = r as ReminderInput & { snooze?: true };
    out.push({ ...rest, id: match?.id ?? randomUUID(), ...(snooze ? { snooze: true } : {}) } as Reminder);
  }
  return out;
}

/**
 * Absolute reminders move with recurrence (§12.6). A moved one keeps its ID:
 * the dedupe key has the instant in it (notify.ts), so it fires again for the
 * next occurrence, and an undo that moves it back finds the key it already
 * fired under. A snooze belonged to the occurrence just completed: it is
 * dropped, not moved (`dropSnoozes`); an undo leaves snoozes where they are.
 */
function shiftAbsolute(list: Reminder[], days: number, tz: string, dropSnoozes: boolean): Reminder[] {
  return list.flatMap((r): Reminder[] => {
    if (r.kind !== "absolute") return [r];
    if (r.snooze) return dropSnoozes ? [] : [r];
    return [{ ...r, at: shiftInstant(r.at, days, tz) }];
  });
}

const FILING_FIELDS = new Set<keyof PatchTaskInput>(["projectId", "position", "sectionId", "labels", "expectedUpdatedAt"]);

/**
 * Update a task. The read, the checks and every write run under the task's
 * row lock in one transaction (S9), so a double-click or two tabs can't log a
 * recurring task's completion twice or move its date twice.
 */
export async function listTasks(me: string): Promise<{ tasks: Task[]; projects: TaskProject[]; labels: TaskLabel[]; sections: TaskSection[] }> {
  const repo = taskRepo();
  const [stored, placements, labelLinks, projects, labels, sections] = await Promise.all([
    repo.list(),
    repo.placements(me),
    repo.labelLinks(me),
    repo.projects(me),
    repo.labels(me),
    repo.sections(me),
  ]);
  return {
    tasks: stored.map((t) => view(t, placements.get(t.id), labelLinks.get(t.id))),
    projects: projects.map(({ owner: _o, ...p }) => p).sort((a, b) => a.position - b.position),
    labels: labels.map(({ owner: _o, ...l }) => l).sort((a, b) => a.name.localeCompare(b.name)),
    sections: sections.map(publicSection).sort((a, b) => a.position - b.position),
  };
}

export async function getTask(me: string, id: string): Promise<Result<Task>> {
  const repo = taskRepo();
  const t = await repo.get(id);
  return t ? { ok: true, value: await viewOne(repo, me, t) } : notFound;
}

/** Validate one create input and build its task, before anything is written. */
async function prepareTask(repo: TaskRepo, me: string, input: CreateTaskInput, resolve: Resolve): Promise<Result<StoredTask>> {
  const { links, missing } = resolveLinks(input.links, resolve);
  if (missing.length) return bad(`unknown issue: #${missing.join(", #")}`);
  if (input.parentId) {
    const parent = await repo.get(input.parentId);
    if (!parent) return bad("unknown parent task");
    if (parent.parentId) return bad("sub-tasks can't have sub-tasks");
  }
  if (!(await ownProject(repo, me, input.projectId))) return bad("unknown project");
  if (input.sectionId) {
    const section = await ownSection(repo, me, input.sectionId);
    if (input.parentId || !section || section.projectId !== input.projectId) return bad("unknown section");
  }
  const meetings = resolveMeetings(input.meetings ?? []);
  // An empty title takes the first linked item's title (§12.1), else the meeting's.
  const title = input.title || (links[0] ? resolve(links[0].number)?.title : "") || meetings[0]?.title.trim() || "";
  if (!title) return bad("title required");

  const now = new Date().toISOString();
  const dueTz = input.dueDate ? (input.tz ?? (await repo.prefs(me)).tz ?? "UTC") : null;
  return {
    ok: true,
    value: {
      id: randomUUID(),
      creator: me,
      parentId: input.parentId,
      sectionId: input.sectionId,
      title,
      description: input.description,
      priority: input.priority,
      dueDate: input.dueDate,
      dueTime: input.dueDate ? input.dueTime : null,
      dueTz,
      durationMin: input.dueDate && input.dueTime ? input.durationMin : null,
      recurrence: input.recurrence && input.dueDate ? pinMonthDay(input.recurrence, input.dueDate) : null,
      reminders: withIds(input.reminders),
      completedAt: null,
      completedBy: null,
      links,
      meetings,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    },
  };
}

/** The task, its placement and its labels, inside the caller's transaction. */
async function insertTask(repo: TaskRepo, me: string, task: StoredTask, input: CreateTaskInput): Promise<void> {
  await repo.insert(task);
  if (input.projectId || !input.parentId) {
    await repo.setPlacement(task.id, me, { projectId: input.projectId, position: (await repo.maxPosition(me, input.projectId)) + 1 });
  }
  if (input.labels.length) await repo.setLabelLinks(task.id, me, await ensureLabels(repo, me, input.labels));
}

export async function createTask(me: string, input: CreateTaskInput, resolve: Resolve = noResolve): Promise<Result<Task>> {
  const repo = taskRepo();
  const prepared = await prepareTask(repo, me, input, resolve);
  if (!prepared.ok) return prepared;
  const task = prepared.value;
  // One transaction (v5 1.7): a failure after the insert (ensureLabels, say)
  // used to return 500 with the task already saved, and the client's retry
  // made a duplicate.
  await repo.locked(task.id, async () => {
    await insertTask(repo, me, task, input);
  });
  tasksChanged();
  return { ok: true, value: await viewOne(repo, me, task) };
}

/**
 * Create several tasks in one transaction (item 13): every input is validated
 * first, then the tasks, placements and labels are written together, so a batch
 * that fails part-way leaves none of them behind.
 *
 * `nested` makes a checklist: the first task is the parent of all the others,
 * which no single create can do (a sub-task names a parent that exists).
 */
export async function createTasks(me: string, inputs: CreateTaskInput[], resolve: Resolve = noResolve, { nested = false }: { nested?: boolean } = {}): Promise<Result<Task[]>> {
  const repo = taskRepo();
  if (nested) {
    if (inputs.length < 2) return bad("a checklist needs sub-tasks");
    if (inputs.some((t) => t.parentId)) return bad("sub-tasks can't have sub-tasks");
    if (inputs.slice(1).some((t) => t.sectionId)) return bad("unknown section");
  }
  const prepared: StoredTask[] = [];
  for (const input of inputs) {
    const r = await prepareTask(repo, me, input, resolve);
    if (!r.ok) return r;
    prepared.push(r.value);
  }
  let written = inputs;
  if (nested) {
    const parent = prepared[0]!;
    const base = Date.parse(parent.createdAt);
    written = inputs.map((input, i) => (i === 0 ? input : { ...input, parentId: parent.id }));
    for (let i = 1; i < prepared.length; i++) {
      // Sub-tasks are listed by creation time: a millisecond apart keeps the given order.
      const at = new Date(base + i).toISOString();
      Object.assign(prepared[i]!, { parentId: parent.id, createdAt: at, updatedAt: at });
    }
  }
  // A random id only opens the transaction; no row is locked.
  const r = await repo.locked<Result<true>>(randomUUID(), async () => {
    for (let i = 0; i < prepared.length; i++) await insertTask(repo, me, prepared[i]!, written[i]!);
    return { ok: true, value: true };
  });
  if (!r.ok) return r;
  tasksChanged();
  return { ok: true, value: await Promise.all(prepared.map((t) => viewOne(repo, me, t))) };
}

// Filing changes (project, position, labels) are never refused for a stale task.

export async function updateTask(me: string, id: string, patch: PatchTaskInput, resolve: Resolve = noResolve): Promise<Result<Task>> {
  const repo = taskRepo();
  const r = await repo.locked(id, () => applyUpdate(repo, me, id, patch, resolve));
  if (r.ok) tasksChanged();
  return r;
}

/**
 * Snooze a reminder (SPEC §4.6): remind again in an hour, or tomorrow morning
 * (09:00 in the task's time zone). It adds a one-shot absolute reminder marked
 * `snooze`, so the next firing has its own dedupe key and completing the
 * occurrence drops it. Snoozes already in the past have fired and are dropped,
 * so repeated snoozes don't pile up; the task's own reminders are kept, past
 * or not, since a recurring task's move on to the next occurrence.
 */
export async function snoozeTask(me: string, id: string, when: "1h" | "tomorrow", now = new Date()): Promise<Result<Task>> {
  const repo = taskRepo();
  const t = await repo.get(id);
  if (!t) return notFound;
  if (t.completedAt) return bad("task is completed");
  const tz = t.dueTz ?? (await repo.prefs(me)).tz ?? "UTC";
  const at = when === "1h" ? new Date(now.getTime() + 60 * 60_000) : zonedToUtc(addDays(localToday(now, tz), 1), DEFAULT_REMINDER_TIME, tz);
  const keep = t.reminders.filter((r) => r.kind === "relative" || !r.snooze || Date.parse(r.at) > now.getTime());
  const reminders = [
    ...keep.map((r): ReminderInput => (r.kind === "relative" ? { kind: "relative", offsetMin: r.offsetMin } : { kind: "absolute", at: r.at, ...(r.snooze ? { snooze: true as const } : {}) })),
    { kind: "absolute" as const, at: at.toISOString(), snooze: true as const },
  ];
  // At the cap, the oldest snooze goes, never one of the user's own reminders.
  while (reminders.length > 10) {
    const i = reminders.findIndex((r) => r.kind === "absolute" && r.snooze);
    if (i < 0 || i === reminders.length - 1) return bad("too many reminders to snooze");
    reminders.splice(i, 1);
  }
  // The reminders were built from the task as read above: if it changed since
  // (an edit, the notification's own Complete pressed twice), refuse instead of
  // writing the old reminder list over the newer one.
  return updateTask(me, id, { reminders, expectedUpdatedAt: t.updatedAt });
}

async function applyUpdate(repo: TaskRepo, me: string, id: string, patch: PatchTaskInput, resolve: Resolve): Promise<Result<Task>> {
  const prev = await repo.get(id);
  if (!prev) return notFound;
  const shared = (Object.keys(patch) as (keyof PatchTaskInput)[]).some((k) => patch[k] !== undefined && !FILING_FIELDS.has(k));
  // Optimistic concurrency: a shared change based on an older version of the
  // task is refused, with the current task so the client can show it.
  if (shared && patch.expectedUpdatedAt !== undefined && Date.parse(patch.expectedUpdatedAt) !== Date.parse(prev.updatedAt)) {
    return { ok: false, status: 409, error: "task changed elsewhere", current: await viewOne(repo, me, prev) };
  }
  if (patch.completed && patch.occurrence !== undefined && prev.recurrence && (await repo.hasCompletionAfter(id, addDays(patch.occurrence, -1)))) {
    return { ok: true, value: await viewOne(repo, me, prev) };
  }
  const next: Partial<StoredTask> = {};
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.description !== undefined) next.description = patch.description;
  if (patch.priority !== undefined) next.priority = patch.priority;
  if (patch.dueDate !== undefined) next.dueDate = patch.dueDate;
  if (patch.dueTime !== undefined) next.dueTime = patch.dueTime;
  if (patch.tz !== undefined) next.dueTz = patch.tz;
  if (patch.durationMin !== undefined) next.durationMin = patch.durationMin;
  if (patch.recurrence !== undefined) next.recurrence = patch.recurrence;
  if (patch.reminders !== undefined) next.reminders = withIds(patch.reminders, prev.reminders);
  // Every refusal comes before the first write (v5 1.7): a request refused
  // after the completion row was deleted left the row gone and the date unmoved.
  if (patch.undoOccurrence !== undefined) {
    // Undo completing an occurrence (U1): only an earlier occurrence of a recurring task.
    if (!prev.recurrence || !prev.dueDate || patch.undoOccurrence >= prev.dueDate || patch.completed !== undefined) {
      return bad("nothing to undo");
    }
    // Only the newest completion can be taken back (SPEC D13): undoing an older
    // one would leave later rows that make every next completion a repeat.
    if (await repo.hasCompletionAfter(id, patch.undoOccurrence)) return bad("only the latest occurrence can be undone");
  }
  if (patch.links !== undefined) {
    const { links, missing } = resolveLinks(patch.links, resolve, prev.links);
    if (missing.length) return bad(`unknown issue: #${missing.join(", #")}`);
    next.links = links;
  }
  if (patch.meetings !== undefined) next.meetings = resolveMeetings(patch.meetings, prev.meetings);
  if (patch.projectId !== undefined && !(await ownProject(repo, me, patch.projectId))) return bad("unknown project");
  // Where it is filed now, and where it will be: a section only fits its own project.
  const filing = patch.projectId !== undefined || patch.sectionId !== undefined || patch.position !== undefined ? ((await repo.placements(me)).get(id) ?? { projectId: null, position: 0 }) : null;
  if (filing && (patch.projectId !== undefined || patch.sectionId !== undefined)) {
    const projectId = patch.projectId !== undefined ? patch.projectId : filing.projectId;
    // Moving to another project drops the old section unless the patch names one in the new project.
    const sectionId = patch.sectionId !== undefined ? patch.sectionId : projectId !== filing.projectId ? null : prev.sectionId;
    if (sectionId) {
      const section = await ownSection(repo, me, sectionId);
      if (prev.parentId || !section || section.projectId !== projectId) return bad("unknown section");
    }
    if (sectionId !== prev.sectionId) next.sectionId = sectionId;
  }

  if (patch.undoOccurrence !== undefined && prev.recurrence && prev.dueDate) {
    // Drop its completion row and move the date (and absolute reminders) back to it.
    if (await repo.removeCompletion(id, patch.undoOccurrence)) {
      next.dueDate = patch.undoOccurrence;
      next.reminders = shiftAbsolute(next.reminders ?? prev.reminders, daysBetween(prev.dueDate, patch.undoOccurrence), prev.dueTz || "UTC", false);
      // The links that moved on with the completion move back with it (§4.11).
      const rolled = patch.meetings === undefined ? await rollMeetings(prev.meetings ?? [], daysBetween(prev.dueDate, patch.undoOccurrence), prev.dueTz || "UTC") : null;
      if (rolled) next.meetings = rolled;
    }
  }
  const dueDate = next.dueDate !== undefined ? next.dueDate : prev.dueDate;
  if (!dueDate) {
    // No date, no time or recurrence.
    if (prev.dueTime || next.dueTime) next.dueTime = null;
    if (prev.recurrence || next.recurrence) next.recurrence = null;
  } else {
    if (!prev.dueTz && next.dueTz === undefined) next.dueTz = (await repo.prefs(me)).tz ?? "UTC";
    if (next.recurrence) next.recurrence = pinMonthDay(next.recurrence, dueDate);
    // The user moved the date: a day of the month taken from the old date
    // follows it (an explicitly chosen one stays).
    else if (patch.dueDate !== undefined && patch.dueDate !== prev.dueDate && patch.undoOccurrence === undefined && next.recurrence === undefined && prev.recurrence) {
      const r = repinMonthDay(prev.recurrence, dueDate);
      if (r !== prev.recurrence) next.recurrence = r;
    }
  }
  // No time, no length: a duration only means something on the time grid.
  const dueTime = next.dueTime !== undefined ? next.dueTime : prev.dueTime;
  if (!dueTime && (prev.durationMin != null || next.durationMin != null)) next.durationMin = null;
  const now = new Date().toISOString();
  const recurrence = next.recurrence !== undefined ? next.recurrence : prev.recurrence;
  let completedOccurrence = false;
  if (patch.completed && !prev.completedAt && recurrence && dueDate && !patch.endRecurrence) {
    // Completing a recurring task logs the occurrence and moves the due date (§12.5).
    const today = localToday(new Date(), (next.dueTz ?? prev.dueTz) || "UTC");
    let following = nextOccurrence(recurrence.rule, recurrence.fromCompletion ? today : dueDate);
    // "every!" completed early: the next date counted from today can land on (or
    // before) the current due date. The date must move past it, or the occurrence
    // is logged without moving and every later completion is refused as a repeat.
    if (following && following <= dueDate) following = nextOccurrence(recurrence.rule, dueDate);
    if (following) {
      completedOccurrence = true;
      // An occurrence that is already logged (a stale row) still moves the
      // date; otherwise the click would do nothing, every time.
      await repo.addCompletion(id, me, dueDate);
      next.dueDate = following;
      next.reminders = shiftAbsolute(next.reminders ?? prev.reminders, daysBetween(dueDate, following), (next.dueTz ?? prev.dueTz) || "UTC", true);
      // A link to one occurrence of a repeating meeting moves on with the task,
      // when the series has an occurrence as many days later (§4.11).
      const rolled = patch.meetings === undefined ? await rollMeetings(prev.meetings ?? [], daysBetween(dueDate, following), (next.dueTz ?? prev.dueTz) || "UTC") : null;
      if (rolled) next.meetings = rolled;
      for (const c of await repo.children(id)) if (c.completedAt) await repo.update(c.id, { completedAt: null, completedBy: null, updatedAt: now });
    }
  }
  if (!completedOccurrence && patch.completed !== undefined && patch.completed !== Boolean(prev.completedAt)) {
    next.completedAt = patch.completed ? now : null;
    next.completedBy = patch.completed ? me : null;
    if (patch.completed && patch.endRecurrence) next.recurrence = null;
  }
  next.updatedAt = now;
  await repo.update(id, next);
  const merged = { ...prev, ...next };

  // A recurring task's sub-tasks reopen for the next occurrence (§12.5), so
  // there is nothing to cascade to.
  if (patch.completed && patch.cascade && !completedOccurrence) {
    for (const c of await repo.children(id)) {
      if (!c.completedAt) await repo.update(c.id, { completedAt: now, completedBy: me, updatedAt: now });
    }
  }
  if (filing && (patch.projectId !== undefined || patch.position !== undefined)) {
    const current = filing;
    const projectId = patch.projectId !== undefined ? patch.projectId : current.projectId;
    const moved = projectId !== current.projectId;
    const position = patch.position ?? (moved ? (await repo.maxPosition(me, projectId)) + 1 : current.position);
    await repo.setPlacement(id, me, { projectId, position });
  }
  if (patch.labels !== undefined) await repo.setLabelLinks(id, me, await ensureLabels(repo, me, patch.labels));

  return { ok: true, value: await viewOne(repo, me, merged) };
}

export async function deleteTask(_me: string, id: string): Promise<Result<true>> {
  const repo = taskRepo();
  // The whole delete runs under the task's row lock in one transaction (S9),
  // so a crash can't leave the parent deleted and its sub-tasks or comments
  // behind, and a concurrent restore can't race it.
  const r = await repo.locked(id, async (): Promise<Result<true>> => {
    const t = await repo.get(id);
    if (!t) return notFound;
    const now = new Date().toISOString();
    const children = await repo.children(id);
    await repo.update(id, { deletedAt: now, updatedAt: now });
    // Sub-tasks go with their parent; comments go with each (notifications stay: they are the reminder dedupe keys, and the bell hides deleted tasks).
    // Everything soft-deleted here carries the same time, so an undo (U1)
    // brings back exactly this delete.
    for (const c of children) {
      await repo.update(c.id, { deletedAt: now, updatedAt: now });
      await repo.deleteCommentsForTask(c.id, now);
    }
    await repo.deleteCommentsForTask(id, now);
    return { ok: true, value: true };
  });
  if (r.ok) tasksChanged();
  return r;
}

// --- comments (§12.7) ------------------------------------------------------------


/**
 * Undo a delete (U1): while the task is still soft-deleted
 * (RETENTION_DELETED_DAYS). Links, labels and placements were never removed;
 * sub-tasks and comments deleted with it come back too. A sub-task whose
 * parent has since been deleted comes back as a top-level task, filed where
 * the parent was (Inbox if that project is gone): Undo always brings back
 * what was deleted, and a sub-task of a deleted parent would be invisible.
 */
export async function restoreTask(me: string, id: string): Promise<Result<Task>> {
  const repo = taskRepo();
  const r = await repo.locked(id, async (): Promise<Result<Task>> => {
    const t = await repo.getDeleted(id);
    if (!t?.deletedAt) return notFound;
    await repo.restoreTask(id, t.deletedAt);
    if (t.parentId && !(await repo.get(t.parentId))) {
      const placements = await repo.placements(me);
      const wanted = placements.get(id)?.projectId ?? placements.get(t.parentId)?.projectId ?? null;
      const projectId = (await ownProject(repo, me, wanted)) ? wanted : null;
      await repo.update(id, { parentId: null, sectionId: null, updatedAt: new Date().toISOString() });
      await repo.setPlacement(id, me, { projectId, position: (await repo.maxPosition(me, projectId)) + 1 });
    }
    const back = await repo.get(id);
    return back ? { ok: true, value: await viewOne(repo, me, back) } : notFound;
  });
  if (r.ok) tasksChanged();
  return r;
}

// The task API is one import for the routes and the tests, whichever file a
// section lives in now.
export { addComment, editComment, listComments, removeComment } from "./comments";
export { listCompleted, searchTasks } from "./completions";
export { createLabel, createProject, deleteLabel, updateLabel, updateProject } from "./organize";
export { getPrefs, markNotificationsRead, notificationsFor, setPrefs } from "./prefs";
export { type Resolve, type Result } from "./result";
export { createSection, deleteSection, updateSection } from "./sections";
