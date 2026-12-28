// The in-memory task store: demo fixtures, tests, and any run with no database
// directory. It follows the same contract as the Postgres store (SPEC §12).
import { meetingKey } from "../calendar/meeting-link";
import type { AppNotification, NotificationTopic, Prefs, TaskComment, TaskMeeting } from "./model";
import { DEFAULT_PREFS, capCompleted, copy, topicOf, type MeetingKey, type MeetingWindow, type NewNotification, type Placement, type ProgressScope, type StoredLabel, type StoredProject, type StoredSection, type StoredTask, type TaskRepo } from "./store";

export class MemoryTaskRepo implements TaskRepo {
  map = new Map<string, StoredTask>();
  place = new Map<string, Placement>(); // `${taskId}|${login}`
  projectMap = new Map<string, StoredProject>();
  labelMap = new Map<string, StoredLabel>();
  sectionMap = new Map<string, StoredSection>();
  labelLinkSet = new Set<string>(); // `${taskId}|${labelId}`
  completions: { taskId: string; login: string; dueDate: string | null; at: string }[] = [];
  commentList: (TaskComment & { deleted: boolean; deletedAt?: string })[] = [];
  notes: (AppNotification & { login: string; dedupeKey: string; topic: NotificationTopic | null; occurrence: string | null })[] = [];
  prefMap = new Map<string, Prefs>();
  private checkedAt: Date | null = null;

  /** The project a task is in: a sub-task's is its parent's (`archivedTest`). */
  private projectOf(t: StoredTask, login: string): string | null {
    const parent = t.parentId ? this.map.get(t.parentId) : undefined;
    return this.place.get(`${parent && !parent.deletedAt ? parent.id : t.id}|${login}`)?.projectId ?? null;
  }

  async dueCount(login: string, today: string) {
    const archived = new Set((await this.projects(login)).filter((p) => p.archived).map((p) => p.id));
    let n = 0;
    for (const t of this.map.values()) {
      if (t.deletedAt || t.completedAt || !t.dueDate || t.dueDate > today) continue;
      const projectId = this.projectOf(t, login);
      if (projectId && archived.has(projectId)) continue;
      n++;
    }
    return n;
  }
  async doneCount(login: string, scope: ProgressScope) {
    const project = (id: string) => this.place.get(`${id}|${login}`)?.projectId;
    if ("projectId" in scope) {
      let done = 0;
      for (const t of this.map.values()) {
        if (!t.deletedAt && !t.parentId && t.completedAt && project(t.id) === scope.projectId) done++;
      }
      return done;
    }
    const { today, start, end } = scope;
    const done = new Set<string>();
    const record = (id: string, due: string | null, at: string | null) => {
      if (!due || due > today || !at) return;
      const time = Date.parse(at);
      if (time < start.getTime() || time >= end.getTime()) return;
      const task = this.map.get(id);
      if (!task || task.deletedAt) return;
      const p = this.projectMap.get(this.projectOf(task, login) ?? "");
      if (p?.owner === login && p.archived) return;
      done.add(`${id}|${due}`);
    };
    for (const t of this.map.values()) record(t.id, t.dueDate, t.completedAt);
    for (const c of this.completions) record(c.taskId, c.dueDate, c.at);
    return done.size;
  }
  async getMany(ids: string[]) {
    return ids.flatMap((id) => {
      const t = this.map.get(id);
      return t && !t.deletedAt ? [copy(t)] : [];
    });
  }
  async list() {
    return capCompleted([...this.map.values()].filter((t) => !t.deletedAt).map(copy));
  }
  async get(id: string) {
    const t = this.map.get(id);
    return t && !t.deletedAt ? copy(t) : null;
  }
  async getDeleted(id: string) {
    const t = this.map.get(id);
    return t?.deletedAt ? copy(t) : null;
  }
  async children(parentId: string) {
    return [...this.map.values()].filter((t) => t.parentId === parentId && !t.deletedAt).map(copy);
  }
  async insert(t: StoredTask) {
    this.map.set(t.id, copy(t));
  }
  async update(id: string, patch: Partial<StoredTask>) {
    const t = this.map.get(id);
    if (t) this.map.set(id, { ...t, ...patch });
  }
  async meetingLinks(read?: MeetingWindow) {
    const ids = new Set(read?.eventIds);
    const near = (m: TaskMeeting) => !read || ids.has(m.eventId) || (Date.parse(m.start) < read.to.getTime() && Date.parse(m.end) > read.from.getTime());
    const out: { taskId: string; meeting: TaskMeeting }[] = [];
    for (const t of this.map.values()) if (!t.deletedAt) for (const m of t.meetings ?? []) if (near(m)) out.push({ taskId: t.id, meeting: { ...m } });
    return out;
  }
  async refreshMeeting(key: MeetingKey, meeting: TaskMeeting) {
    const from = meetingKey(key);
    const to = meetingKey(meeting);
    for (const [id, t] of this.map) {
      const list = t.meetings ?? [];
      if (!list.some((m) => meetingKey(m) === from)) continue;
      // The link moves to another occurrence the task already links: one link stays.
      const twice = from !== to && list.some((m) => meetingKey(m) === to);
      this.map.set(id, { ...t, meetings: twice ? list.filter((m) => meetingKey(m) !== from) : list.map((m) => (meetingKey(m) === from ? { ...meeting } : m)) });
    }
  }
  async placements(login: string) {
    const out = new Map<string, Placement>();
    for (const [k, p] of this.place) {
      const [taskId, l] = k.split("|");
      if (l === login && taskId) out.set(taskId, { ...p });
    }
    return out;
  }
  async setPlacement(taskId: string, login: string, p: Placement) {
    this.place.set(`${taskId}|${login}`, { ...p });
  }
  async maxPosition(login: string, projectId: string | null) {
    // Like SQL max(): 0 only when the list is empty, so positions dragged below 0 count.
    let max: number | null = null;
    for (const [k, p] of this.place) if (k.endsWith(`|${login}`) && p.projectId === projectId) max = Math.max(max ?? p.position, p.position);
    return max ?? 0;
  }
  async labelLinks(login: string) {
    const out = new Map<string, string[]>();
    for (const k of this.labelLinkSet) {
      const [taskId, labelId] = k.split("|");
      if (!taskId || !labelId || this.labelMap.get(labelId)?.owner !== login) continue;
      out.set(taskId, [...(out.get(taskId) ?? []), labelId]);
    }
    return out;
  }
  async setLabelLinks(taskId: string, login: string, labelIds: string[]) {
    for (const k of [...this.labelLinkSet]) {
      const [t, l] = k.split("|");
      if (t === taskId && l && this.labelMap.get(l)?.owner === login) this.labelLinkSet.delete(k);
    }
    for (const id of labelIds) this.labelLinkSet.add(`${taskId}|${id}`);
  }
  async projects(login: string) {
    return [...this.projectMap.values()].filter((p) => p.owner === login).map((p) => ({ ...p }));
  }
  async insertProject(p: StoredProject) {
    // Mirrors the (owner, lower(name)) unique index.
    const name = p.name.toLowerCase();
    for (const x of this.projectMap.values()) if (x.owner === p.owner && x.name.toLowerCase() === name) return false;
    this.projectMap.set(p.id, { ...p });
    return true;
  }
  async updateProject(id: string, patch: Partial<StoredProject>) {
    const p = this.projectMap.get(id);
    if (p) this.projectMap.set(id, { ...p, ...patch });
  }
  async sections(login: string) {
    return [...this.sectionMap.values()].filter((s) => s.owner === login).map((s) => ({ ...s }));
  }
  async insertSection(s: StoredSection) {
    this.sectionMap.set(s.id, { ...s });
  }
  async updateSection(id: string, patch: Partial<StoredSection>) {
    const s = this.sectionMap.get(id);
    if (s) this.sectionMap.set(id, { ...s, ...patch });
  }
  async deleteSection(id: string) {
    this.sectionMap.delete(id);
    for (const [k, t] of this.map) if (t.sectionId === id) this.map.set(k, { ...t, sectionId: null });
  }
  async maxSectionPosition(login: string, projectId: string) {
    let max = 0;
    for (const s of this.sectionMap.values()) if (s.owner === login && s.projectId === projectId) max = Math.max(max, s.position);
    return max;
  }
  async completedSince(since: string, limit: number) {
    return [...this.map.values()]
      .filter((t) => !t.deletedAt && t.completedAt != null && t.completedAt >= since)
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
      .slice(0, limit)
      .map(copy);
  }
  async completionsSince(since: string, limit: number) {
    return this.completions
      .filter((c) => c.at >= since && c.taskId != null && this.map.get(c.taskId) != null && !this.map.get(c.taskId)!.deletedAt)
      // Same instant: the later due date is the later occurrence.
      .sort((a, b) => b.at.localeCompare(a.at) || (b.dueDate ?? "").localeCompare(a.dueDate ?? ""))
      .slice(0, limit)
      .map((c) => ({ taskId: c.taskId, dueDate: c.dueDate, at: c.at }));
  }
  async search(words: string[], limit: number) {
    const live = [...this.map.values()].filter((t) => !t.deletedAt);
    const comments = new Map<string, string>();
    for (const c of this.commentList) if (!c.deleted) comments.set(c.taskId, `${comments.get(c.taskId) ?? ""}\n${c.body}`);
    const lower = words.map((w) => w.toLowerCase());
    return live
      .filter((t) => {
        const hay = `${t.title}\n${t.description}\n${comments.get(t.id) ?? ""}`.toLowerCase();
        return lower.every((w) => hay.includes(w));
      })
      .sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map(copy);
  }
  async labels(login: string) {
    return [...this.labelMap.values()].filter((l) => l.owner === login).map((l) => ({ ...l }));
  }
  async insertLabel(l: StoredLabel) {
    // Mirrors the (owner, lower(name)) unique index: a duplicate name is ignored.
    const name = l.name.toLowerCase();
    for (const x of this.labelMap.values()) if (x.owner === l.owner && x.name.toLowerCase() === name) return false;
    this.labelMap.set(l.id, { ...l });
    return true;
  }
  async updateLabel(id: string, patch: Partial<StoredLabel>) {
    const l = this.labelMap.get(id);
    if (l) this.labelMap.set(id, { ...l, ...patch });
  }
  async deleteLabel(id: string) {
    this.labelMap.delete(id);
    for (const k of [...this.labelLinkSet]) if (k.endsWith(`|${id}`)) this.labelLinkSet.delete(k);
  }
  async addCompletion(taskId: string, login: string, dueDate: string | null) {
    if (dueDate && this.completions.some((c) => c.taskId === taskId && c.dueDate === dueDate)) return false;
    this.completions.push({ taskId, login, dueDate, at: new Date().toISOString() });
    return true;
  }
  async locked<T>(_id: string, fn: () => Promise<T>) {
    return fn();
  }
  async comments(taskId: string) {
    return this.commentList
      .filter((c) => c.taskId === taskId && !c.deleted)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(({ deleted: _d, ...c }) => c);
  }
  async comment(taskId: string, id: string) {
    const c = this.commentList.find((x) => x.id === id && x.taskId === taskId && !x.deleted);
    if (!c) return null;
    const { deleted: _d, ...out } = c;
    return out;
  }
  async insertComment(c: TaskComment) {
    this.commentList.push({ ...c, deleted: false });
  }
  async updateComment(id: string, body: string) {
    const c = this.commentList.find((x) => x.id === id);
    if (c) Object.assign(c, { body, updatedAt: new Date().toISOString() });
  }
  async deleteComment(id: string) {
    const c = this.commentList.find((x) => x.id === id);
    if (c) c.deleted = true;
  }
  async deleteCommentsForTask(taskId: string, at = new Date().toISOString()) {
    for (const c of this.commentList) {
      if (c.taskId !== taskId || c.deleted) continue;
      c.deleted = true;
      c.deletedAt = at;
    }
  }
  async restoreTask(id: string, deletedAt: string) {
    const ids = new Set<string>();
    for (const t of this.map.values()) {
      if ((t.id === id || t.parentId === id) && t.deletedAt === deletedAt) {
        this.map.set(t.id, { ...t, deletedAt: null });
        ids.add(t.id);
      }
    }
    for (const c of this.commentList) {
      if (ids.has(c.taskId) && c.deleted && c.deletedAt === deletedAt) {
        c.deleted = false;
        delete c.deletedAt;
      }
    }
  }
  async hasCompletionAfter(taskId: string, dueDate: string) {
    return this.completions.some((c) => c.taskId === taskId && c.dueDate !== null && c.dueDate > dueDate);
  }
  async removeCompletion(taskId: string, dueDate: string) {
    const i = this.completions.findIndex((c) => c.taskId === taskId && c.dueDate === dueDate);
    if (i < 0) return false;
    this.completions.splice(i, 1);
    return true;
  }
  async reminderCandidates(fromDate: string, toDate: string, since: Date, until: Date) {
    return [...this.map.values()]
      .filter(
        (t) =>
          !t.deletedAt &&
          !t.completedAt &&
          ((t.dueDate != null && t.dueDate >= fromDate && t.dueDate <= toDate) ||
            t.reminders.some((r) => r.kind === "absolute" && Date.parse(r.at) > since.getTime() && Date.parse(r.at) <= until.getTime())),
      )
      .map(copy);
  }
  async addNotification(n: NewNotification) {
    if (this.notes.some((x) => x.dedupeKey === n.dedupeKey)) return false;
    const { read, ...rest } = n;
    const createdAt = new Date().toISOString();
    this.notes.push({ ...rest, topic: topicOf(n), occurrence: n.occurrence ?? null, id: crypto.randomUUID(), createdAt, readAt: read ? createdAt : null });
    return true;
  }
  async remindersCheckedAt() {
    return this.checkedAt;
  }
  async setRemindersCheckedAt(at: Date) {
    this.checkedAt = at;
  }
  async notificationAt(dedupeKey: string) {
    return this.notes.find((x) => x.dedupeKey === dedupeKey)?.createdAt ?? null;
  }
  async notifications(login: string, limit: number, muted: readonly NotificationTopic[] = []) {
    const archived = new Set((await this.projects(login)).filter((p) => p.archived).map((p) => p.id));
    const shown = (n: (typeof this.notes)[number]) => {
      if (n.topic && muted.includes(n.topic)) return false;
      if (n.taskId === null) return true;
      // A deleted task's notifications drop out.
      const t = this.map.get(n.taskId);
      if (!t || t.deletedAt) return false;
      // So does a reminder for a task, or an occurrence, that is done.
      if (n.kind !== "reminder") return true;
      // Or for a task in an archived project.
      const projectId = this.projectOf(t, login);
      if (projectId && archived.has(projectId)) return false;
      return !t.completedAt && !(n.occurrence && this.completions.some((c) => c.taskId === n.taskId && c.dueDate === n.occurrence));
    };
    const mine = this.notes.filter((n) => n.login === login && shown(n)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      list: mine.slice(0, limit).map(({ login: _l, dedupeKey: _d, topic: _t, occurrence: _o, ...n }) => n),
      unread: mine.filter((n) => !n.readAt).length,
    };
  }
  async markRead(login: string, ids: string[] | "all") {
    const now = new Date().toISOString();
    for (const n of this.notes) if (n.login === login && !n.readAt && (ids === "all" || ids.includes(n.id))) n.readAt = now;
  }
  async prefs(login: string) {
    return { ...(this.prefMap.get(login) ?? DEFAULT_PREFS) };
  }
  async setPrefs(login: string, p: Partial<Prefs>) {
    const next = { ...(this.prefMap.get(login) ?? DEFAULT_PREFS), ...p };
    this.prefMap.set(login, next);
    return { ...next };
  }
}

