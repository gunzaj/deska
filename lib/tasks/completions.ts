// Read-only task views over the store: the Completed list and ⌘K's task search
// (§4.6, D13).
import { COMPLETED_DAYS, type CompletedItem, type SearchHit } from "./model";
import { SEARCH_LIMIT, taskRepo } from "./repo";
import { view } from "./task-view";

/** Most lines either source adds to the Completed view. */
const COMPLETED_CAP = 1000;

/**
 * The last COMPLETED_DAYS days of completions: tasks completed in that time,
 * and occurrences of recurring tasks (which stay open), newest first. Only the
 * newest occurrence of a task can be undone, and only while its due date is
 * still ahead of it.
 */
export async function listCompleted(me: string, now = new Date()): Promise<{ items: CompletedItem[] }> {
  const repo = taskRepo();
  const since = new Date(now.getTime() - COMPLETED_DAYS * 86_400_000).toISOString();
  const [done, occurrences, placements, labelLinks] = await Promise.all([repo.completedSince(since, COMPLETED_CAP), repo.completionsSince(since, COMPLETED_CAP), repo.placements(me), repo.labelLinks(me)]);
  const items: CompletedItem[] = done.map((t) => ({ key: `t:${t.id}`, task: view(t, placements.get(t.id), labelLinks.get(t.id)), at: t.completedAt!, occurrence: null, undoable: true }));
  const seen = new Set<string>();
  const byId = new Map((await repo.getMany([...new Set(occurrences.map((o) => o.taskId))])).map((t) => [t.id, t]));
  for (const o of occurrences) {
    const t = byId.get(o.taskId);
    if (!t) continue;
    // `occurrences` is newest first: the first one seen for a task is its latest.
    const latest = !seen.has(o.taskId);
    seen.add(o.taskId);
    items.push({
      key: `o:${o.taskId}:${o.dueDate ?? ""}:${o.at}`,
      task: view(t, placements.get(t.id), labelLinks.get(t.id)),
      at: o.at,
      occurrence: o.dueDate,
      undoable: latest && Boolean(t.recurrence && t.dueDate && o.dueDate && o.dueDate < t.dueDate),
    });
  }
  return { items: items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, COMPLETED_CAP) };
}

/** Tasks whose title, description or comments contain every word of `query` (⌘K, §4.6). */
export async function searchTasks(me: string, query: string): Promise<{ hits: SearchHit[] }> {
  const repo = taskRepo();
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean).map((w) => w.slice(0, 100)))].slice(0, 8);
  if (!words.length) return { hits: [] };
  const [found, placements, labelLinks] = await Promise.all([repo.search(words, SEARCH_LIMIT), repo.placements(me), repo.labelLinks(me)]);
  const all = (text: string) => words.every((w) => text.includes(w));
  return {
    hits: found.map((t) => {
      const title = t.title.toLowerCase();
      const where = all(title) ? "title" : all(`${title}\n${t.description.toLowerCase()}`) ? "description" : "comment";
      return { task: view(t, placements.get(t.id), labelLinks.get(t.id)), in: where };
    }),
  };
}
