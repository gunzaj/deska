// Reading a stored task back as the API's task, and the ownership checks the
// operations share. Both are read-only; no operation lives here.
import { randomUUID } from "node:crypto";
import type { Task, TaskSection } from "./model";
import type { Placement, StoredSection, StoredTask, TaskRepo } from "./repo";

/** The task with its filing and labels. */
export function view(t: StoredTask, placement: Placement | undefined, labels: string[] | undefined): Task {
  const { deletedAt: _deleted, ...core } = t;
  return { ...core, projectId: placement?.projectId ?? null, position: placement?.position ?? 0, labels: labels ?? [] };
}

export async function viewOne(repo: TaskRepo, me: string, t: StoredTask): Promise<Task> {
  // One after the other: this runs inside the task's transaction, whose single
  // client runs one query at a time, so these must not overlap (v5 2.12).
  const placements = await repo.placements(me);
  const labels = await repo.labelLinks(me);
  return view(t, placements.get(t.id), labels.get(t.id));
}

/** The label IDs for these names; unknown names become new labels (§12.4 `+label`). */
export async function ensureLabels(repo: TaskRepo, me: string, names: string[]): Promise<string[]> {
  const byName = async () => new Map((await repo.labels(me)).map((l) => [l.name.toLowerCase(), l.id]));
  let known = await byName();
  const wanted = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  const missing = wanted.filter((n) => !known.has(n.toLowerCase()));
  if (missing.length) {
    // Insert ignores a name another request created first, so re-read to get the winning IDs.
    for (const name of missing) await repo.insertLabel({ id: randomUUID(), owner: me, name, color: "grey" });
    known = await byName();
  }
  return [...new Set(wanted.map((n) => known.get(n.toLowerCase())).filter((id): id is string => !!id))];
}

export async function ownProject(repo: TaskRepo, me: string, id: string | null): Promise<boolean> {
  if (id == null) return true;
  return (await repo.projects(me)).some((p) => p.id === id && !p.archived);
}

/** A section the viewer owns, in the project it belongs to. */
export async function ownSection(repo: TaskRepo, me: string, id: string): Promise<StoredSection | null> {
  return (await repo.sections(me)).find((s) => s.id === id) ?? null;
}

export const publicSection = ({ owner: _o, ...s }: StoredSection): TaskSection => s;
