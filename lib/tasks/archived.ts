// Which tasks belong to an archived project (SPEC §4.6): Today, Upcoming, All
// Tasks, the counts, the calendar and the menu bar all leave them out.
import type { Task, TaskProject } from "./model";

type Placed = Pick<Task, "id" | "parentId" | "projectId">;

/**
 * Tests a task against the archived projects. A sub-task goes with its parent:
 * it usually has no project of its own, so its own would say "Inbox". `tasks`
 * is the whole list, the parents included.
 */
export function archivedTest(tasks: readonly Placed[], projects: readonly Pick<TaskProject, "id" | "archived">[]): (task: Placed) => boolean {
  const archived = new Set(projects.filter((p) => p.archived).map((p) => p.id));
  if (!archived.size) return () => false;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return (task) => {
    const { projectId } = (task.parentId && byId.get(task.parentId)) || task;
    return projectId !== null && archived.has(projectId);
  };
}
