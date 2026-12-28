import { AsyncLocalStorage } from "node:async_hooks";
// The Postgres task store: one row per task, with its links, reminders,
// placements, labels, comments, completions, notifications and preferences in
// their own tables. All of it belongs to this install (§4.6).
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, notExists, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import {
  appSettings,
  notifications as notificationsTable,
  taskComments,
  taskCompletions,
  taskLabelLinks,
  taskLabels,
  taskLinks,
  taskMeetings,
  taskPlacements,
  taskProjects,
  taskReminders,
  taskSections,
  tasks as tasksTable,
  userPrefs,
} from "@/db/schema";
import type { AppNotification, NotificationTopic, Prefs, Priority, Reminder, TaskComment, TaskLink, TaskMeeting } from "./model";
import { COMPLETED_LIMIT, DEFAULT_PREFS, REMINDERS_CHECKED_KEY, topicOf, type MeetingKey, type MeetingWindow, type NewNotification, type Placement, type ProgressScope, type StoredLabel, type StoredProject, type StoredSection, type StoredTask, type TaskRepo } from "./store";

/**
 * The transaction `locked()` opened, if this call runs inside one (S9), else
 * the shared client. Every query below goes through it, so the service's reads
 * and writes for one update share the transaction that holds the row lock.
 */
const txScope = new AsyncLocalStorage<ReturnType<typeof getDb>>();
function conn(): ReturnType<typeof getDb> {
  return txScope.getStore() ?? getDb();
}

type Row = typeof tasksTable.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

function fromRow(r: Row, links: TaskLink[] = [], reminders: Reminder[] = [], meetings: TaskMeeting[] = []): StoredTask {
  return {
    id: r.id,
    creator: r.creatorLogin,
    parentId: r.parentId,
    sectionId: r.sectionId,
    title: r.title,
    description: r.description,
    priority: r.priority as Priority,
    dueDate: r.dueDate,
    dueTime: r.dueTime,
    dueTz: r.dueTz,
    durationMin: r.durationMin,
    recurrence: r.recurrenceRule ? { rule: r.recurrenceRule, text: r.recurrenceText ?? "", fromCompletion: r.recurrenceFromCompletion } : null,
    reminders,
    completedAt: iso(r.completedAt),
    completedBy: r.completedBy,
    links,
    meetings,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    deletedAt: iso(r.deletedAt),
  };
}

function toRow(p: Partial<StoredTask>): Partial<Row> {
  const out: Partial<Row> = {};
  if (p.creator !== undefined) out.creatorLogin = p.creator;
  if (p.parentId !== undefined) out.parentId = p.parentId;
  if (p.sectionId !== undefined) out.sectionId = p.sectionId;
  if (p.title !== undefined) out.title = p.title;
  if (p.description !== undefined) out.description = p.description;
  if (p.priority !== undefined) out.priority = p.priority;
  if (p.dueDate !== undefined) out.dueDate = p.dueDate;
  if (p.dueTime !== undefined) out.dueTime = p.dueTime;
  if (p.dueTz !== undefined) out.dueTz = p.dueTz;
  if (p.durationMin !== undefined) out.durationMin = p.durationMin;
  if (p.recurrence !== undefined) {
    out.recurrenceRule = p.recurrence?.rule ?? null;
    out.recurrenceText = p.recurrence?.text ?? null;
    out.recurrenceFromCompletion = p.recurrence?.fromCompletion ?? false;
  }
  if (p.completedAt !== undefined) out.completedAt = p.completedAt ? new Date(p.completedAt) : null;
  if (p.completedBy !== undefined) out.completedBy = p.completedBy;
  if (p.createdAt !== undefined) out.createdAt = new Date(p.createdAt);
  if (p.updatedAt !== undefined) out.updatedAt = new Date(p.updatedAt);
  if (p.deletedAt !== undefined) out.deletedAt = p.deletedAt ? new Date(p.deletedAt) : null;
  return out;
}

async function linksFor(ids: string[]): Promise<Map<string, TaskLink[]>> {
  const out = new Map<string, TaskLink[]>();
  if (!ids.length) return out;
  const rows = await conn().select().from(taskLinks).where(inArray(taskLinks.taskId, ids)).orderBy(asc(taskLinks.position));
  for (const r of rows) {
    const list = out.get(r.taskId) ?? [];
    list.push({ kind: "issue", nodeId: r.targetNodeId, number: r.targetNumber });
    out.set(r.taskId, list);
  }
  return out;
}

/** The client or an open transaction: a task row and its child rows are written together. */
type Db = Pick<ReturnType<typeof getDb>, "select" | "insert" | "update" | "delete">;

async function writeLinks(db: Db, taskId: string, links: TaskLink[]) {
  await db.delete(taskLinks).where(eq(taskLinks.taskId, taskId));
  if (links.length) {
    await db.insert(taskLinks).values(
      links.map((l, i) => ({ taskId, targetKind: l.kind, targetNodeId: l.nodeId, targetNumber: l.number, position: i })),
    );
  }
}

type MeetingRow = typeof taskMeetings.$inferSelect;

function meetingFromRow(r: MeetingRow): TaskMeeting {
  return {
    eventId: r.eventId,
    occurrence: r.occurrence || null,
    calendarId: r.calendarId,
    title: r.title,
    start: r.startsAt.toISOString(),
    end: r.endsAt.toISOString(),
    allDay: r.allDay,
    removed: r.removedAt != null,
  };
}

function meetingCopy(m: TaskMeeting) {
  return { calendarId: m.calendarId, title: m.title, startsAt: new Date(m.start), endsAt: new Date(m.end), allDay: m.allDay };
}

async function meetingsFor(ids: string[]): Promise<Map<string, TaskMeeting[]>> {
  const out = new Map<string, TaskMeeting[]>();
  if (!ids.length) return out;
  const rows = await conn().select().from(taskMeetings).where(inArray(taskMeetings.taskId, ids)).orderBy(asc(taskMeetings.position));
  for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), meetingFromRow(r)]);
  return out;
}

async function writeMeetings(db: Db, taskId: string, meetings: TaskMeeting[]) {
  // A meeting kept from before keeps when it was found missing.
  const before = new Map(
    (await db.select({ eventId: taskMeetings.eventId, occurrence: taskMeetings.occurrence, removedAt: taskMeetings.removedAt }).from(taskMeetings).where(eq(taskMeetings.taskId, taskId))).map((r) => [
      `${r.eventId}\u0000${r.occurrence}`,
      r.removedAt,
    ]),
  );
  await db.delete(taskMeetings).where(eq(taskMeetings.taskId, taskId));
  if (meetings.length) {
    await db.insert(taskMeetings).values(
      meetings.map((m, i) => {
        const occurrence = m.occurrence ?? "";
        const removedAt = m.removed ? (before.get(`${m.eventId}\u0000${occurrence}`) ?? new Date()) : null;
        return { taskId, eventId: m.eventId, occurrence, ...meetingCopy(m), removedAt, position: i };
      }),
    );
  }
}

const SNOOZE_KIND = "snooze";

async function remindersFor(ids: string[]): Promise<Map<string, Reminder[]>> {
  const out = new Map<string, Reminder[]>();
  if (!ids.length) return out;
  const rows = await conn().select().from(taskReminders).where(inArray(taskReminders.taskId, ids));
  for (const r of rows) {
    // A snoozed reminder is stored as kind "snooze" (the column is plain text).
    const rem: Reminder | null =
      r.kind === "absolute" && r.at
        ? { id: r.id, kind: "absolute", at: r.at.toISOString() }
        : r.kind === SNOOZE_KIND && r.at
          ? { id: r.id, kind: "absolute", at: r.at.toISOString(), snooze: true }
          : r.kind === "relative"
            ? { id: r.id, kind: "relative", offsetMin: r.offsetMin ?? 0 }
            : null;
    if (rem) out.set(r.taskId, [...(out.get(r.taskId) ?? []), rem]);
  }
  return out;
}

async function writeReminders(db: Db, taskId: string, reminders: Reminder[]) {
  await db.delete(taskReminders).where(eq(taskReminders.taskId, taskId));
  if (reminders.length) {
    await db.insert(taskReminders).values(
      reminders.map((r) =>
        r.kind === "absolute"
          ? { id: r.id, taskId, kind: r.snooze ? SNOOZE_KIND : "absolute", at: new Date(r.at), offsetMin: null }
          : { id: r.id, taskId, kind: "relative", offsetMin: r.offsetMin, at: null },
      ),
    );
  }
}

/** Internal: carries a refused result out of a transaction that is being rolled back. */
class Refused {
  constructor(readonly result: unknown) {}
}

function isRefusal(out: unknown): boolean {
  const o = out as { ok?: unknown; result?: { ok?: unknown } } | null;
  return o?.ok === false || o?.result?.ok === false;
}

/**
 * Run queries together, or one after another inside a `locked()` transaction:
 * its single client runs one query at a time, so they must not overlap
 * (v5 2.12).
 */
async function together<const T extends readonly (() => Promise<unknown>)[]>(fns: T): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  if (!txScope.getStore()) return (await Promise.all(fns.map((f) => f()))) as never;
  const out: unknown[] = [];
  for (const f of fns) out.push(await f());
  return out as never;
}

// The project a task is in: a sub-task's is its parent's (`archivedTest`).
const parents = alias(tasksTable, "parents");
const parentPlacements = alias(taskPlacements, "parent_placements");
const projectOf = sql<string | null>`CASE WHEN ${parents.id} IS NULL THEN ${taskPlacements.projectId} ELSE ${parentPlacements.projectId} END`;
const liveParent = () => and(eq(parents.id, tasksTable.parentId), isNull(parents.deletedAt));
const parentPlacement = (login: string) => and(eq(parentPlacements.taskId, parents.id), eq(parentPlacements.login, login));
const notArchived = (archived: readonly string[]) => (archived.length ? or(isNull(projectOf), sql`${projectOf} NOT IN (${sql.join(archived.map((a) => sql`${a}`), sql`, `)})`) : undefined);

const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export class PostgresTaskRepo implements TaskRepo {
  private async withLinks(rows: Row[]) {
    const ids = rows.map((r) => r.id);
    const [links, reminders, meetings] = await together([() => linksFor(ids), () => remindersFor(ids), () => meetingsFor(ids)]);
    return rows.map((r) => fromRow(r, links.get(r.id), reminders.get(r.id), meetings.get(r.id)));
  }
  async dueCount(login: string, today: string) {
    const archived = (await this.projects(login)).filter((p) => p.archived).map((p) => p.id);
    const rows = await conn()
      .select({ n: count() })
      .from(tasksTable)
      .leftJoin(taskPlacements, and(eq(taskPlacements.taskId, tasksTable.id), eq(taskPlacements.login, login)))
      .leftJoin(parents, liveParent())
      .leftJoin(parentPlacements, parentPlacement(login))
      .where(
        and(
          isNull(tasksTable.deletedAt),
          isNull(tasksTable.completedAt),
          lte(tasksTable.dueDate, today),
          notArchived(archived),
        ),
      );
    return Number(rows[0]?.n ?? 0);
  }
  async doneCount(login: string, scope: ProgressScope) {
    const db = conn();
    const placement = and(eq(taskPlacements.taskId, tasksTable.id), eq(taskPlacements.login, login));
    if ("projectId" in scope) {
      const [row] = await db.select({ n: count() }).from(tasksTable)
        .innerJoin(taskPlacements, placement)
        .where(and(eq(taskPlacements.projectId, scope.projectId), isNull(tasksTable.deletedAt), isNull(tasksTable.parentId), isNotNull(tasksTable.completedAt)));
      return row?.n ?? 0;
    }
    const { today, start, end } = scope;
    // UNION counts each (task, due date) once even if both sources name it.
    const occurrences = db.select({ id: taskCompletions.taskId, due: taskCompletions.dueDate }).from(taskCompletions)
      .where(and(lte(taskCompletions.dueDate, today), gte(taskCompletions.at, start), lt(taskCompletions.at, end)))
      .union(db.select({ id: tasksTable.id, due: tasksTable.dueDate }).from(tasksTable)
        .where(and(lte(tasksTable.dueDate, today), gte(tasksTable.completedAt, start), lt(tasksTable.completedAt, end))))
      .as("occurrences");
    const [row] = await db.select({ n: count() }).from(occurrences)
      .innerJoin(tasksTable, eq(tasksTable.id, occurrences.id))
      .leftJoin(taskPlacements, placement)
      .leftJoin(parents, liveParent())
      .leftJoin(parentPlacements, parentPlacement(login))
      .leftJoin(taskProjects, and(eq(taskProjects.id, projectOf), eq(taskProjects.ownerLogin, login)))
      .where(and(isNull(tasksTable.deletedAt), isNull(taskProjects.archivedAt)));
    return row?.n ?? 0;
  }
  async getMany(ids: string[]) {
    const valid = ids.filter(isUuid);
    if (!valid.length) return [];
    const rows = await conn().select().from(tasksTable).where(and(inArray(tasksTable.id, valid), isNull(tasksTable.deletedAt)));
    return this.withLinks(rows);
  }
  async list() {
    const db = conn();
    const [open, done] = await together([
      () => db.select().from(tasksTable).where(and(isNull(tasksTable.deletedAt), isNull(tasksTable.completedAt))),
      () =>
        db
          .select()
          .from(tasksTable)
          .where(and(isNull(tasksTable.deletedAt), isNotNull(tasksTable.completedAt)))
          .orderBy(desc(tasksTable.completedAt))
          .limit(COMPLETED_LIMIT),
    ]);
    return this.withLinks([...open, ...done]);
  }
  async get(id: string) {
    // Malformed IDs would make Postgres throw on the uuid cast; treat as absent.
    if (!isUuid(id)) return null;
    const rows = await conn()
      .select()
      .from(tasksTable)
      .where(and(eq(tasksTable.id, id), isNull(tasksTable.deletedAt)))
      .limit(1);
    return rows[0] ? (await this.withLinks(rows))[0]! : null;
  }
  async getDeleted(id: string) {
    if (!isUuid(id)) return null;
    const rows = await conn()
      .select()
      .from(tasksTable)
      .where(and(eq(tasksTable.id, id), isNotNull(tasksTable.deletedAt)))
      .limit(1);
    return rows[0] ? (await this.withLinks(rows))[0]! : null;
  }
  async children(parentId: string) {
    if (!isUuid(parentId)) return [];
    const rows = await conn()
      .select()
      .from(tasksTable)
      .where(and(eq(tasksTable.parentId, parentId), isNull(tasksTable.deletedAt)));
    return this.withLinks(rows);
  }
  async insert(t: StoredTask) {
    await conn().transaction(async (tx) => {
      await tx.insert(tasksTable).values({ id: t.id, ...toRow(t) } as Row);
      await writeLinks(tx, t.id, t.links);
      await writeMeetings(tx, t.id, t.meetings ?? []);
      await writeReminders(tx, t.id, t.reminders);
    });
  }
  async update(id: string, patch: Partial<StoredTask>) {
    const set = toRow(patch);
    await conn().transaction(async (tx) => {
      if (Object.keys(set).length) await tx.update(tasksTable).set(set).where(eq(tasksTable.id, id));
      if (patch.links) await writeLinks(tx, id, patch.links);
      if (patch.meetings) await writeMeetings(tx, id, patch.meetings);
      if (patch.reminders) await writeReminders(tx, id, patch.reminders);
    });
  }
  async meetingLinks(read?: MeetingWindow) {
    const inWindow = read ? and(lt(taskMeetings.startsAt, read.to), gt(taskMeetings.endsAt, read.from)) : undefined;
    const ids = [...new Set(read?.eventIds)];
    const near = read ? (ids.length ? or(inArray(taskMeetings.eventId, ids), inWindow) : inWindow) : undefined;
    const rows = await conn()
      .select({ m: taskMeetings })
      .from(taskMeetings)
      .innerJoin(tasksTable, eq(tasksTable.id, taskMeetings.taskId))
      .where(and(isNull(tasksTable.deletedAt), near));
    return rows.map(({ m }) => ({ taskId: m.taskId, meeting: meetingFromRow(m) }));
  }
  async refreshMeeting(key: MeetingKey, meeting: TaskMeeting) {
    const from = { eventId: key.eventId, occurrence: key.occurrence ?? "" };
    const to = { eventId: meeting.eventId, occurrence: meeting.occurrence ?? "" };
    const moved = from.eventId !== to.eventId || from.occurrence !== to.occurrence;
    const old = and(eq(taskMeetings.eventId, from.eventId), eq(taskMeetings.occurrence, from.occurrence));
    await conn().transaction(async (tx) => {
      if (moved) {
        // The link moves to another occurrence: a task that already links that
        // one keeps a single link (the two would share a primary key).
        const both = await tx
          .select({ taskId: taskMeetings.taskId })
          .from(taskMeetings)
          .where(and(eq(taskMeetings.eventId, to.eventId), eq(taskMeetings.occurrence, to.occurrence)));
        if (both.length) await tx.delete(taskMeetings).where(and(old, inArray(taskMeetings.taskId, both.map((r) => r.taskId))));
      }
      await tx
        .update(taskMeetings)
        .set({ ...(moved ? to : {}), ...meetingCopy(meeting), removedAt: meeting.removed ? sql`coalesce(${taskMeetings.removedAt}, now())` : null })
        .where(old);
    });
  }
  async placements(login: string) {
    const rows = await conn().select().from(taskPlacements).where(eq(taskPlacements.login, login));
    return new Map(rows.map((r) => [r.taskId, { projectId: r.projectId, position: r.position }]));
  }
  async setPlacement(taskId: string, login: string, p: Placement) {
    await conn()
      .insert(taskPlacements)
      .values({ taskId, login, projectId: p.projectId, position: p.position })
      .onConflictDoUpdate({ target: [taskPlacements.taskId, taskPlacements.login], set: { projectId: p.projectId, position: p.position } });
  }
  async maxPosition(login: string, projectId: string | null) {
    const rows = await conn()
      .select({ max: sql<number | null>`max(${taskPlacements.position})` })
      .from(taskPlacements)
      .where(and(eq(taskPlacements.login, login), projectId ? eq(taskPlacements.projectId, projectId) : isNull(taskPlacements.projectId)));
    return Number(rows[0]?.max ?? 0);
  }
  async labelLinks(login: string) {
    const rows = await conn()
      .select({ taskId: taskLabelLinks.taskId, labelId: taskLabelLinks.labelId })
      .from(taskLabelLinks)
      .innerJoin(taskLabels, eq(taskLabels.id, taskLabelLinks.labelId))
      .where(eq(taskLabels.ownerLogin, login));
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), r.labelId]);
    return out;
  }
  async setLabelLinks(taskId: string, login: string, labelIds: string[]) {
    const db = conn();
    await db
      .delete(taskLabelLinks)
      .where(
        and(
          eq(taskLabelLinks.taskId, taskId),
          inArray(taskLabelLinks.labelId, db.select({ id: taskLabels.id }).from(taskLabels).where(eq(taskLabels.ownerLogin, login))),
        ),
      );
    if (labelIds.length) await db.insert(taskLabelLinks).values(labelIds.map((labelId) => ({ taskId, labelId }))).onConflictDoNothing();
  }
  async projects(login: string) {
    const rows = await conn().select().from(taskProjects).where(eq(taskProjects.ownerLogin, login));
    return rows.map((r) => ({ id: r.id, owner: r.ownerLogin, name: r.name, color: r.color, position: r.position, archived: r.archivedAt != null, source: r.source ?? null }));
  }
  async insertProject(p: StoredProject) {
    const rows = await conn()
      .insert(taskProjects)
      .values({ id: p.id, ownerLogin: p.owner, name: p.name, color: p.color, position: p.position, archivedAt: p.archived ? new Date() : null, source: p.source })
      .onConflictDoNothing()
      .returning({ id: taskProjects.id });
    return rows.length > 0;
  }
  async updateProject(id: string, patch: Partial<StoredProject>) {
    const set: Partial<typeof taskProjects.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.color !== undefined) set.color = patch.color;
    if (patch.position !== undefined) set.position = patch.position;
    if (patch.archived !== undefined) set.archivedAt = patch.archived ? new Date() : null;
    if (patch.source !== undefined) set.source = patch.source;
    if (Object.keys(set).length) await conn().update(taskProjects).set(set).where(eq(taskProjects.id, id));
  }
  async sections(login: string) {
    const rows = await conn().select().from(taskSections).where(eq(taskSections.ownerLogin, login));
    return rows.map((r) => ({ id: r.id, owner: r.ownerLogin, projectId: r.projectId, name: r.name, position: r.position, collapsed: r.collapsed }));
  }
  async insertSection(s: StoredSection) {
    await conn().insert(taskSections).values({ id: s.id, ownerLogin: s.owner, projectId: s.projectId, name: s.name, position: s.position, collapsed: s.collapsed });
  }
  async updateSection(id: string, patch: Partial<StoredSection>) {
    const set: Partial<typeof taskSections.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.position !== undefined) set.position = patch.position;
    if (patch.collapsed !== undefined) set.collapsed = patch.collapsed;
    if (Object.keys(set).length && isUuid(id)) await conn().update(taskSections).set(set).where(eq(taskSections.id, id));
  }
  async deleteSection(id: string) {
    if (isUuid(id)) await conn().delete(taskSections).where(eq(taskSections.id, id)); // tasks.section_id is ON DELETE SET NULL
  }
  async maxSectionPosition(login: string, projectId: string) {
    const rows = await conn()
      .select({ max: sql<number | null>`max(${taskSections.position})` })
      .from(taskSections)
      .where(and(eq(taskSections.ownerLogin, login), eq(taskSections.projectId, projectId)));
    return Number(rows[0]?.max ?? 0);
  }
  async completedSince(since: string, limit: number) {
    const rows = await conn()
      .select()
      .from(tasksTable)
      .where(and(isNull(tasksTable.deletedAt), isNotNull(tasksTable.completedAt), gte(tasksTable.completedAt, new Date(since))))
      .orderBy(desc(tasksTable.completedAt))
      .limit(limit);
    return this.withLinks(rows);
  }
  async completionsSince(since: string, limit: number) {
    const rows = await conn()
      .select({ taskId: taskCompletions.taskId, dueDate: taskCompletions.dueDate, at: taskCompletions.at })
      .from(taskCompletions)
      .innerJoin(tasksTable, eq(tasksTable.id, taskCompletions.taskId))
      .where(and(isNull(tasksTable.deletedAt), gte(taskCompletions.at, new Date(since))))
      .orderBy(desc(taskCompletions.at), desc(taskCompletions.dueDate))
      .limit(limit);
    return rows.map((r) => ({ taskId: r.taskId!, dueDate: r.dueDate, at: r.at.toISOString() }));
  }
  async search(words: string[], limit: number) {
    if (!words.length) return [];
    // Every word must be somewhere in the task or its live comments; % _ \ in a word are literal.
    const each = words.map((w) => {
      const like = `%${w.replace(/[\\%_]/g, "\\$&")}%`;
      return or(
        ilike(tasksTable.title, like),
        ilike(tasksTable.description, like),
        sql`EXISTS (SELECT 1 FROM task_comments c WHERE c.task_id = ${tasksTable.id} AND c.deleted_at IS NULL AND c.body ILIKE ${like})`,
      );
    });
    const rows = await conn()
      .select()
      .from(tasksTable)
      .where(and(isNull(tasksTable.deletedAt), ...each))
      .orderBy(sql`(${tasksTable.completedAt} IS NOT NULL)`, desc(tasksTable.updatedAt))
      .limit(limit);
    return this.withLinks(rows);
  }
  async labels(login: string) {
    const rows = await conn().select().from(taskLabels).where(eq(taskLabels.ownerLogin, login));
    return rows.map((r) => ({ id: r.id, owner: r.ownerLogin, name: r.name, color: r.color }));
  }
  async insertLabel(l: StoredLabel) {
    const rows = await conn()
      .insert(taskLabels)
      .values({ id: l.id, ownerLogin: l.owner, name: l.name, color: l.color })
      .onConflictDoNothing()
      .returning({ id: taskLabels.id });
    return rows.length > 0;
  }
  async updateLabel(id: string, patch: Partial<StoredLabel>) {
    const set: Partial<typeof taskLabels.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.color !== undefined) set.color = patch.color;
    if (Object.keys(set).length) await conn().update(taskLabels).set(set).where(eq(taskLabels.id, id));
  }
  async deleteLabel(id: string) {
    const db = conn();
    await db.delete(taskLabelLinks).where(eq(taskLabelLinks.labelId, id));
    await db.delete(taskLabels).where(eq(taskLabels.id, id));
  }
  async addCompletion(taskId: string, login: string, dueDate: string | null) {
    const rows = await conn().insert(taskCompletions).values({ taskId, login, dueDate }).onConflictDoNothing().returning({ id: taskCompletions.id });
    return rows.length > 0;
  }
  async locked<T>(id: string, fn: () => Promise<T>) {
    // Already inside a locked call: same transaction.
    if (txScope.getStore()) return fn();
    try {
      return await getDb().transaction(async (tx) => {
        if (isUuid(id)) await tx.execute(sql`SELECT id FROM tasks WHERE id = ${id} FOR UPDATE`);
        const out = await txScope.run(tx as unknown as ReturnType<typeof getDb>, fn);
        // Throwing is how a Drizzle transaction rolls back; the sentinel carries
        // the result out so the caller still gets its 400/403/409.
        if (isRefusal(out)) throw new Refused(out);
        return out;
      });
    } catch (e) {
      if (e instanceof Refused) return e.result as T;
      throw e;
    }
  }
  private toComment(r: typeof taskComments.$inferSelect): TaskComment {
    return { id: r.id, taskId: r.taskId, author: r.authorLogin, body: r.body, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() };
  }
  async comments(taskId: string) {
    if (!isUuid(taskId)) return [];
    const rows = await conn()
      .select()
      .from(taskComments)
      .where(and(eq(taskComments.taskId, taskId), isNull(taskComments.deletedAt)))
      .orderBy(asc(taskComments.createdAt));
    return rows.map((r) => this.toComment(r));
  }
  async comment(taskId: string, id: string) {
    if (!isUuid(taskId) || !isUuid(id)) return null;
    const rows = await conn()
      .select()
      .from(taskComments)
      .where(and(eq(taskComments.id, id), eq(taskComments.taskId, taskId), isNull(taskComments.deletedAt)))
      .limit(1);
    return rows[0] ? this.toComment(rows[0]) : null;
  }
  async insertComment(c: TaskComment) {
    await conn()
      .insert(taskComments)
      .values({ id: c.id, taskId: c.taskId, authorLogin: c.author, body: c.body, createdAt: new Date(c.createdAt), updatedAt: new Date(c.updatedAt) });
  }
  async updateComment(id: string, body: string) {
    await conn().update(taskComments).set({ body, updatedAt: new Date() }).where(eq(taskComments.id, id));
  }
  async deleteComment(id: string) {
    await conn().update(taskComments).set({ deletedAt: new Date() }).where(eq(taskComments.id, id));
  }
  async deleteCommentsForTask(taskId: string, at?: string) {
    await conn()
      .update(taskComments)
      .set({ deletedAt: at ? new Date(at) : new Date() })
      .where(and(eq(taskComments.taskId, taskId), isNull(taskComments.deletedAt)));
  }
  async restoreTask(id: string, deletedAt: string) {
    if (!isUuid(id)) return;
    const at = new Date(deletedAt);
    await conn().transaction(async (tx) => {
      const back = await tx
        .update(tasksTable)
        .set({ deletedAt: null })
        .where(and(or(eq(tasksTable.id, id), eq(tasksTable.parentId, id)), eq(tasksTable.deletedAt, at)))
        .returning({ id: tasksTable.id });
      if (back.length) {
        await tx
          .update(taskComments)
          .set({ deletedAt: null })
          .where(
            and(
              inArray(
                taskComments.taskId,
                back.map((r) => r.id),
              ),
              eq(taskComments.deletedAt, at),
            ),
          );
      }
    });
  }
  async hasCompletionAfter(taskId: string, dueDate: string) {
    if (!isUuid(taskId)) return false;
    const rows = await conn()
      .select({ id: taskCompletions.id })
      .from(taskCompletions)
      .where(and(eq(taskCompletions.taskId, taskId), gt(taskCompletions.dueDate, dueDate)))
      .limit(1);
    return rows.length > 0;
  }
  async removeCompletion(taskId: string, dueDate: string) {
    if (!isUuid(taskId)) return false;
    const gone = await conn()
      .delete(taskCompletions)
      .where(and(eq(taskCompletions.taskId, taskId), eq(taskCompletions.dueDate, dueDate)))
      .returning({ id: taskCompletions.id });
    return gone.length > 0;
  }
  async reminderCandidates(fromDate: string, toDate: string, since: Date, until: Date) {
    const absolute = conn()
      .select({ id: taskReminders.taskId })
      .from(taskReminders)
      .where(and(inArray(taskReminders.kind, ["absolute", SNOOZE_KIND]), gt(taskReminders.at, since), lte(taskReminders.at, until)));
    const rows = await conn()
      .select()
      .from(tasksTable)
      .where(
        and(
          isNull(tasksTable.deletedAt),
          isNull(tasksTable.completedAt),
          or(and(gte(tasksTable.dueDate, fromDate), lte(tasksTable.dueDate, toDate)), inArray(tasksTable.id, absolute)),
        ),
      );
    return this.withLinks(rows);
  }
  async addNotification(n: NewNotification) {
    const rows = await conn()
      .insert(notificationsTable)
      .values({ login: n.login, kind: n.kind, taskId: n.taskId, title: n.title, dedupeKey: n.dedupeKey, topic: topicOf(n), occurrence: n.occurrence ?? null, missedAt: n.missedAt ? new Date(n.missedAt) : null, readAt: n.read ? new Date() : null })
      .onConflictDoNothing({ target: notificationsTable.dedupeKey })
      .returning({ id: notificationsTable.id });
    return rows.length > 0;
  }
  async remindersCheckedAt() {
    const [row] = await conn().select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, REMINDERS_CHECKED_KEY));
    const ms = typeof row?.value === "string" ? Date.parse(row.value) : NaN;
    return Number.isFinite(ms) ? new Date(ms) : null;
  }
  async setRemindersCheckedAt(at: Date) {
    const next = { value: at.toISOString(), updatedAt: new Date() };
    await conn().insert(appSettings).values({ key: REMINDERS_CHECKED_KEY, ...next }).onConflictDoUpdate({ target: appSettings.key, set: next });
  }
  async notificationAt(dedupeKey: string) {
    const rows = await conn().select({ at: notificationsTable.createdAt }).from(notificationsTable).where(eq(notificationsTable.dedupeKey, dedupeKey)).limit(1);
    return rows[0] ? rows[0].at.toISOString() : null;
  }
  async notifications(login: string, limit: number, muted: readonly NotificationTopic[] = []) {
    const db = conn();
    const archived = (await this.projects(login)).filter((p) => p.archived).map((p) => p.id);
    // A deleted task's notifications drop out. A digest has no task, so the joined row is null: it stays.
    const mine = and(
      eq(notificationsTable.login, login),
      isNull(tasksTable.deletedAt),
      // A reminder for a task, or an occurrence, that is done drops out too.
      or(
        ne(notificationsTable.kind, "reminder"),
        and(
          isNull(tasksTable.completedAt),
          notArchived(archived),
          or(
            isNull(notificationsTable.occurrence),
            notExists(
              db
                .select({ one: sql`1` })
                .from(taskCompletions)
                .where(and(eq(taskCompletions.taskId, notificationsTable.taskId), eq(taskCompletions.dueDate, notificationsTable.occurrence))),
            ),
          ),
        ),
      ),
      // And whatever Settings → Notifications turned off.
      muted.length ? or(isNull(notificationsTable.topic), notInArray(notificationsTable.topic, [...muted])) : undefined,
    );
    const [rows, unread] = await Promise.all([
      db
        .select({ n: notificationsTable })
        .from(notificationsTable)
        .leftJoin(tasksTable, eq(tasksTable.id, notificationsTable.taskId))
        .leftJoin(taskPlacements, and(eq(taskPlacements.taskId, tasksTable.id), eq(taskPlacements.login, login)))
        .leftJoin(parents, liveParent())
        .leftJoin(parentPlacements, parentPlacement(login))
        .where(mine)
        .orderBy(desc(notificationsTable.createdAt))
        .limit(limit),
      db
        .select({ n: count() })
        .from(notificationsTable)
        .leftJoin(tasksTable, eq(tasksTable.id, notificationsTable.taskId))
        .leftJoin(taskPlacements, and(eq(taskPlacements.taskId, tasksTable.id), eq(taskPlacements.login, login)))
        .leftJoin(parents, liveParent())
        .leftJoin(parentPlacements, parentPlacement(login))
        .where(and(mine, isNull(notificationsTable.readAt))),
    ]);
    return {
      list: rows.map(({ n: r }) => ({
        id: r.id,
        kind: r.kind as AppNotification["kind"],
        taskId: r.taskId,
        title: r.title,
        createdAt: r.createdAt.toISOString(),
        readAt: iso(r.readAt),
        missedAt: iso(r.missedAt),
      })),
      unread: Number(unread[0]?.n ?? 0),
    };
  }
  async markRead(login: string, ids: string[] | "all") {
    const scope = ids === "all" ? undefined : inArray(notificationsTable.id, ids.filter(isUuid));
    if (ids !== "all" && !ids.some(isUuid)) return;
    await conn()
      .update(notificationsTable)
      .set({ readAt: new Date() })
      .where(and(eq(notificationsTable.login, login), isNull(notificationsTable.readAt), scope));
  }
  async prefs(login: string) {
    const rows = await conn().select().from(userPrefs).where(eq(userPrefs.login, login)).limit(1);
    const r = rows[0];
    return r
      ? { tz: r.tz, browserNotifications: r.browserNotifications, sidebar: r.sidebar ?? null, defaultTeam: r.defaultTeam ?? null, startPage: r.startPage ?? null, home: r.home ?? null, notify: r.notify ?? null }
      : { ...DEFAULT_PREFS };
  }
  async setPrefs(login: string, p: Partial<Prefs>) {
    const next = { ...(await this.prefs(login)), ...p };
    await conn()
      .insert(userPrefs)
      .values({ login, ...next })
      .onConflictDoUpdate({ target: userPrefs.login, set: next });
    return next;
  }
}

// On globalThis, not module scope: Next bundles each route separately in dev,
// so a module-level Map gave /api/tasks and /api/tasks/[id] different stores.
// Each route bundle has its own copy of the class, so `instanceof` can't tell
// a usable store apart; check its shape. A hot reload that adds a method
// starts a fresh store (dev only).
