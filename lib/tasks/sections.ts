// Sections: named groups inside a personal project (§4.6, D13). A section's
// tasks stay in the project when it is deleted.
import { randomUUID } from "node:crypto";
import type { TaskSection } from "./model";
import { taskRepo, type StoredSection } from "./repo";
import { bad, type Result } from "./result";
import { ownProject, ownSection, publicSection } from "./task-view";

export async function createSection(me: string, input: { projectId: string; name: string }): Promise<Result<TaskSection>> {
  const repo = taskRepo();
  if (!(await ownProject(repo, me, input.projectId)) || input.projectId == null) return bad("unknown project");
  const s: StoredSection = { id: randomUUID(), owner: me, projectId: input.projectId, name: input.name, position: (await repo.maxSectionPosition(me, input.projectId)) + 1, collapsed: false };
  await repo.insertSection(s);
  return { ok: true, value: publicSection(s) };
}

export async function updateSection(me: string, id: string, patch: Partial<{ name: string; position: number; collapsed: boolean }>): Promise<Result<TaskSection>> {
  const repo = taskRepo();
  const prev = await ownSection(repo, me, id);
  if (!prev) return { ok: false, status: 404, error: "section not found" };
  await repo.updateSection(id, patch);
  return { ok: true, value: publicSection({ ...prev, ...patch }) };
}

/** Its tasks stay in the project, without a section. */
export async function deleteSection(me: string, id: string): Promise<Result<true>> {
  const repo = taskRepo();
  if (!(await ownSection(repo, me, id))) return { ok: false, status: 404, error: "section not found" };
  await repo.deleteSection(id);
  return { ok: true, value: true };
}
