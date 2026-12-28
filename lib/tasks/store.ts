// The task store's contract: the types it moves, the interface the service
// uses, and the few rules both stores share. Two implementations follow it, the
// in-memory store and the Postgres one.
import type { AppNotification, NotificationTopic, Prefs, TaskComment, TaskCore, TaskLabel, TaskMeeting, TaskProject, TaskSection } from "./model";

export type StoredTask = TaskCore & { deletedAt: string | null };
/** The occurrence a link names: the event and, for a repeating meeting, the occurrence's original date. */
export type MeetingKey = { eventId: string; occurrence: string | null };
/** What a calendar read covered: the IDs of the events it returned and its window. */
export type MeetingWindow = { eventIds: readonly string[]; from: Date; to: Date };
export type Placement = { projectId: string | null; position: number };
export type StoredProject = TaskProject & { owner: string };
export type StoredLabel = TaskLabel & { owner: string };
export type StoredSection = TaskSection & { owner: string };
/** A logged occurrence of a recurring task. */
export type StoredCompletion = { taskId: string; dueDate: string | null; at: string };
/** A project or a local day with its half-open UTC interval. */
export type ProgressScope = { projectId: string } | { today: string; start: Date; end: Date };

/** The `app_settings` row that holds when reminders were last checked. It is about this Mac's clock, so an import leaves it out. */
export const REMINDERS_CHECKED_KEY = "reminders.checked-at";

/** Most hits a task search returns. */
export const SEARCH_LIMIT = 20;
export type NewNotification = Omit<AppNotification, "id" | "createdAt" | "readAt"> & {
  login: string;
  dedupeKey: string;
  /** Its group in Settings → Notifications; unset: "watch" for a digest, "task" for a reminder. */
  topic?: NotificationTopic;
  /** A reminder's occurrence (the task's due date when it fired): completing that occurrence hides it. */
  occurrence?: string | null;
  /** Made already read: its topic is turned off, so it only holds the dedupe key. */
  read?: boolean;
};

/** A notification's topic when the caller named none. */
export const topicOf = (n: NewNotification): NotificationTopic => n.topic ?? (n.kind === "watch_digest" ? "watch" : "task");

/** Completed tasks returned per list call; older ones stay in the DB. */
export const COMPLETED_LIMIT = 200;

export interface TaskRepo {
  list(): Promise<StoredTask[]>;
  /** The Today badge count (`dueCount`'s definition) without loading the tasks. */
  dueCount(login: string, today: string): Promise<number>;
  /** Exact count, independent of the list and Completed view limits. */
  doneCount(login: string, scope: ProgressScope): Promise<number>;
  /** Live tasks by ID, in no particular order. */
  getMany(ids: string[]): Promise<StoredTask[]>;
  get(id: string): Promise<StoredTask | null>;
  /** A soft-deleted task: the undo path. Retention hard-deletes it after RETENTION_DELETED_DAYS (S8). */
  getDeleted(id: string): Promise<StoredTask | null>;
  /** Sub-tasks of a task. */
  children(parentId: string): Promise<StoredTask[]>;
  insert(t: StoredTask): Promise<void>;
  update(id: string, patch: Partial<StoredTask>): Promise<void>;

  /**
   * The meetings live tasks link, with the task (§4.11): a calendar read
   * refreshes their copies. With `read`, only the links that read can say
   * something about: those to an event it returned, and those whose copy
   * overlaps its window.
   */
  meetingLinks(read?: MeetingWindow): Promise<{ taskId: string; meeting: TaskMeeting }[]>;
  /**
   * Store a newer copy of a linked meeting on every task that links the
   * occurrence `key` names. The copy may name another occurrence or event (a
   * single meeting made repeating, a meeting whose ID changed): the link then
   * moves to it, and a task that already links that one keeps a single link.
   * Not a task edit: the task's `updatedAt` stays, so no edit in flight is
   * refused for it.
   */
  refreshMeeting(key: MeetingKey, meeting: TaskMeeting): Promise<void>;

  placements(login: string): Promise<Map<string, Placement>>;
  setPlacement(taskId: string, login: string, p: Placement): Promise<void>;
  /** Highest position the login uses in a project (null = Inbox). */
  maxPosition(login: string, projectId: string | null): Promise<number>;

  labelLinks(login: string): Promise<Map<string, string[]>>;
  /** Replace the task's labels. */
  setLabelLinks(taskId: string, login: string, labelIds: string[]): Promise<void>;

  projects(login: string): Promise<StoredProject[]>;
  /** False when the owner already has a project with this name (case-insensitive). */
  insertProject(p: StoredProject): Promise<boolean>;
  updateProject(id: string, patch: Partial<StoredProject>): Promise<void>;

  sections(login: string): Promise<StoredSection[]>;
  insertSection(s: StoredSection): Promise<void>;
  updateSection(id: string, patch: Partial<StoredSection>): Promise<void>;
  /** Its tasks stay in the project, without a section. */
  deleteSection(id: string): Promise<void>;
  /** Highest position among a project's sections (0 when it has none). */
  maxSectionPosition(login: string, projectId: string): Promise<number>;

  /** Live tasks completed at or after `since`, newest first, at most `limit`. */
  completedSince(since: string, limit: number): Promise<StoredTask[]>;
  /** Logged occurrences of recurring tasks at or after `since`, for live tasks, newest first. */
  completionsSince(since: string, limit: number): Promise<StoredCompletion[]>;
  /**
   * Live tasks where every word is in the title, the description or a live
   * comment (case-insensitive), open ones first, then the most recently changed.
   */
  search(words: string[], limit: number): Promise<StoredTask[]>;

  labels(login: string): Promise<StoredLabel[]>;
  /** False when the owner already has a label with this name (case-insensitive). */
  insertLabel(l: StoredLabel): Promise<boolean>;
  updateLabel(id: string, patch: Partial<StoredLabel>): Promise<void>;
  deleteLabel(id: string): Promise<void>;

  /**
   * Log a completed occurrence. False when that occurrence (task, due date)
   * was already logged: the caller must not move the due date again (S9).
   */
  addCompletion(taskId: string, login: string, dueDate: string | null): Promise<boolean>;
  /**
   * Run `fn` holding the task's row lock: Postgres opens one transaction with
   * SELECT … FOR UPDATE and runs every repo call in `fn` inside it, so two
   * concurrent updates of one task apply one after the other. The in-memory
   * repo just runs `fn`.
   *
   * A refused result (`{ ok: false }`, or `{ result: { ok: false } }`) rolls the
   * transaction back and is still returned: a refusal must leave nothing
   * written, even when it was decided after a write (v5 1.7).
   */
  locked<T>(id: string, fn: () => Promise<T>): Promise<T>;

  comments(taskId: string): Promise<TaskComment[]>;
  comment(taskId: string, id: string): Promise<TaskComment | null>;
  insertComment(c: TaskComment): Promise<void>;
  updateComment(id: string, body: string): Promise<void>;
  deleteComment(id: string): Promise<void>;
  /** Soft-delete a task's comments with the task's own deletion time, so an undo can find them (U1). */
  deleteCommentsForTask(taskId: string, at?: string): Promise<void>;
  /**
   * Undo a task delete (U1): the task, and the sub-tasks and comments deleted
   * with it (same `deletedAt`), come back.
   */
  restoreTask(id: string, deletedAt: string): Promise<void>;
  /** Undo a logged occurrence; true when there was one to remove (U1). */
  removeCompletion(taskId: string, dueDate: string): Promise<boolean>;
  hasCompletionAfter(taskId: string, dueDate: string): Promise<boolean>;

  /**
   * Open tasks that may have a reminder due around now: due between the two
   * dates, or with an absolute reminder in (since, until].
   */
  reminderCandidates(fromDate: string, toDate: string, since: Date, until: Date): Promise<StoredTask[]>;

  /** Insert unless the dedupe key exists; true when inserted. */
  addNotification(n: NewNotification): Promise<boolean>;
  /**
   * When reminders were last checked, to within an hour, or null before the
   * first time. What came due since then was missed (lib/tasks/notify.ts).
   */
  remindersCheckedAt(): Promise<Date | null>;
  setRemindersCheckedAt(at: Date): Promise<void>;
  /** When the notification with this dedupe key was created, or null. */
  notificationAt(dedupeKey: string): Promise<string | null>;
  /**
   * The newest notifications and the unread count. Left out: those of a deleted
   * task, a reminder whose task or occurrence was completed or whose project is
   * archived, and any in `muted`.
   */
  notifications(login: string, limit: number, muted?: readonly NotificationTopic[]): Promise<{ list: AppNotification[]; unread: number }>;
  markRead(login: string, ids: string[] | "all"): Promise<void>;

  prefs(login: string): Promise<Prefs>;
  setPrefs(login: string, p: Partial<Prefs>): Promise<Prefs>;
}

export const DEFAULT_PREFS: Prefs = { tz: null, browserNotifications: false, sidebar: null, defaultTeam: null, startPage: null, home: null, notify: null };

export function capCompleted<T extends { completedAt: string | null }>(list: T[]): T[] {
  const open = list.filter((t) => !t.completedAt);
  const done = list
    .filter((t) => t.completedAt)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, COMPLETED_LIMIT);
  return [...open, ...done];
}

export const copy = (t: StoredTask): StoredTask => ({ ...t, links: [...t.links], meetings: (t.meetings ?? []).map((m) => ({ ...m })), reminders: t.reminders.map((r) => ({ ...r })) });
