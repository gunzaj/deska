// Task comments (§12.7): short notes on a task, authored by the local user.
import { randomUUID } from "node:crypto";
import type { TaskComment } from "./model";
import { taskRepo } from "./repo";
import { notFound, type Result } from "./result";

export async function listComments(_me: string, taskId: string): Promise<Result<TaskComment[]>> {
  const repo = taskRepo();
  if (!(await repo.get(taskId))) return notFound;
  return { ok: true, value: await repo.comments(taskId) };
}

export async function addComment(me: string, taskId: string, body: string): Promise<Result<TaskComment>> {
  const repo = taskRepo();
  if (!(await repo.get(taskId))) return notFound;
  const now = new Date().toISOString();
  const c: TaskComment = { id: randomUUID(), taskId, author: me, body, createdAt: now, updatedAt: now };
  await repo.insertComment(c);
  return { ok: true, value: c };
}

async function findComment(taskId: string, id: string): Promise<Result<TaskComment>> {
  const repo = taskRepo();
  if (!(await repo.get(taskId))) return notFound;
  const c = await repo.comment(taskId, id);
  return c ? { ok: true, value: c } : { ok: false, status: 404, error: "comment not found" };
}

export async function editComment(_me: string, taskId: string, id: string, body: string): Promise<Result<TaskComment>> {
  const r = await findComment(taskId, id);
  if (!r.ok) return r;
  await taskRepo().updateComment(id, body);
  return { ok: true, value: { ...r.value, body, updatedAt: new Date().toISOString() } };
}

export async function removeComment(_me: string, taskId: string, id: string): Promise<Result<true>> {
  const r = await findComment(taskId, id);
  if (!r.ok) return r;
  await taskRepo().deleteComment(id);
  return { ok: true, value: true };
}
