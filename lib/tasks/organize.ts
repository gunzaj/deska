// Personal projects and labels (§12.3): the filing the user owns, independent of
// GitHub's project fields.
import { randomUUID } from "node:crypto";
import type { ProjectSource, TaskLabel, TaskProject } from "./model";
import { taskRepo } from "./repo";
import { bad, type Result } from "./result";

export async function createProject(me: string, input: { name: string; color: string }): Promise<Result<TaskProject>> {
  const repo = taskRepo();
  const all = await repo.projects(me);
  if (all.some((x) => x.name.toLowerCase() === input.name.trim().toLowerCase())) return bad("a project with that name exists");
  const p = { id: randomUUID(), owner: me, name: input.name, color: input.color, position: Math.max(0, ...all.map((x) => x.position)) + 1, archived: false, source: null };
  // The check above is not atomic: the unique index decides a race.
  if (!(await repo.insertProject(p))) return { ok: false, status: 409, error: "a project with that name exists" };
  const { owner: _o, ...out } = p;
  return { ok: true, value: out };
}

export async function updateProject(
  me: string,
  id: string,
  patch: Partial<{ name: string; color: string; position: number; archived: boolean; source: ProjectSource | null }>,
): Promise<Result<TaskProject>> {
  const repo = taskRepo();
  const all = await repo.projects(me);
  const prev = all.find((p) => p.id === id);
  if (!prev) return { ok: false, status: 404, error: "project not found" };
  if (patch.name && all.some((p) => p.id !== id && p.name.toLowerCase() === patch.name!.trim().toLowerCase())) return bad("a project with that name exists");
  await repo.updateProject(id, patch);
  const { owner: _o, ...out } = { ...prev, ...patch };
  return { ok: true, value: out };
}

export async function createLabel(me: string, input: { name: string; color: string }): Promise<Result<TaskLabel>> {
  const repo = taskRepo();
  if ((await repo.labels(me)).some((l) => l.name.toLowerCase() === input.name.toLowerCase())) return bad("a label with that name exists");
  const l = { id: randomUUID(), owner: me, name: input.name, color: input.color };
  if (!(await repo.insertLabel(l))) return bad("a label with that name exists");
  const { owner: _o, ...out } = l;
  return { ok: true, value: out };
}

export async function updateLabel(me: string, id: string, patch: Partial<{ name: string; color: string }>): Promise<Result<TaskLabel>> {
  const repo = taskRepo();
  const mine = await repo.labels(me);
  const prev = mine.find((l) => l.id === id);
  if (!prev) return { ok: false, status: 404, error: "label not found" };
  if (patch.name && mine.some((l) => l.id !== id && l.name.toLowerCase() === patch.name!.toLowerCase())) return bad("a label with that name exists");
  await repo.updateLabel(id, patch);
  const { owner: _o, ...out } = { ...prev, ...patch };
  return { ok: true, value: out };
}

export async function deleteLabel(me: string, id: string): Promise<Result<true>> {
  const repo = taskRepo();
  if (!(await repo.labels(me)).some((l) => l.id === id)) return { ok: false, status: 404, error: "label not found" };
  await repo.deleteLabel(id);
  return { ok: true, value: true };
}
