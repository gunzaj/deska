import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { taskCompletions } from "@/db/schema";
import { LOCAL_OWNER } from "@/lib/local-owner";
import * as repos from "@/lib/tasks/repo";
import { GET } from "@/app/api/tasks/progress/route";
import { resetTasks } from "../setup/db";

let viewer: string | null = "alice";
vi.mock("@/lib/session", () => ({ getViewerLogin: async () => viewer }));

const request = (query: string) => GET(new NextRequest(`http://x/api/tasks/progress?${query}`));
const projectId = crypto.randomUUID();
const today = "2026-03-29";
const at = "2026-03-28T22:00:00.000Z"; // Midnight in Nicosia, on a 23-hour day.

function task(patch: Partial<repos.StoredTask> = {}): repos.StoredTask {
  return {
    id: crypto.randomUUID(), creator: "alice", parentId: null, sectionId: null,
    title: "Widgets", description: "", priority: 4, dueDate: today, dueTime: null,
    durationMin: null, dueTz: null, recurrence: null, reminders: [], links: [], meetings: [],
    completedAt: at, completedBy: "alice", createdAt: at, updatedAt: at, deletedAt: null, ...patch,
  };
}

afterEach(() => {
  viewer = "alice";
  vi.restoreAllMocks();
});

it("requires a viewer", async () => {
  viewer = null;
  expect((await request(`projectId=${projectId}`)).status).toBe(401);
});

it.each(["", "projectId=bad", `projectId=${projectId}&today=${today}`, `today=${today}`, `today=${today}&tz=invalid`, "today=2026-02-30&tz=UTC", `today=${today}&tz=UTC&tz=UTC`])("rejects invalid scope %s", async (query) => {
  expect((await request(query)).status).toBe(400);
});

describe.each([{ name: "memory", Repo: repos.MemoryTaskRepo }, { name: "Postgres", Repo: repos.PostgresTaskRepo }])("$name progress", ({ Repo }) => {
  async function setup(archived = false) {
    const repo = new Repo();
    if (repo instanceof repos.PostgresTaskRepo) await resetTasks();
    vi.spyOn(repos, "taskRepo").mockReturnValue(repo);
    await repo.insertProject({ id: projectId, name: "Widgets", owner: LOCAL_OWNER, archived, color: "grey", position: 0, source: null });
    return repo;
  }

  it("counts all completed live top-level tasks in the owner's project beyond the list cap", async () => {
    const repo = await setup();
    const parent = task();
    const completed = [parent, ...Array.from({ length: repos.COMPLETED_LIMIT }, () => task())];
    for (const t of [...completed, task({ parentId: parent.id }), task({ deletedAt: at }), task({ completedAt: null })]) {
      await repo.insert(t);
      await repo.setPlacement(t.id, LOCAL_OWNER, { projectId, position: 0 });
    }
    await repo.insert(task());
    expect(await (await request(`projectId=${projectId}`)).json()).toEqual({ done: completed.length });
  });

  it("counts distinct due occurrences in the local day, including overdue subtasks", async () => {
    const repo = await setup(true);
    const parent = task();
    const series = task({ completedAt: null, dueDate: "2026-03-30" });
    const archived = task();
    const gone = task({ deletedAt: at });
    const end = "2026-03-29T21:00:00.000Z";
    for (const t of [parent, series, archived, gone, task({ parentId: parent.id, dueDate: "2026-03-28", completedAt: "2026-03-29T20:59:59.999Z" }),
      task({ parentId: archived.id }),
      task({ completedAt: end }), task({ completedAt: "2026-03-28T21:59:59.999Z" }), task({ dueDate: null }), task({ dueDate: "2026-03-30" })]) {
      await repo.insert(t);
    }
    await repo.setPlacement(archived.id, LOCAL_OWNER, { projectId, position: 0 });
    const log = (taskId: string, dueDate = today, time = at) => ({ taskId, login: "bob", dueDate, at: time });
    const logs = [log(parent.id), log(series.id), log(series.id, "2026-03-28"), log(series.id, "2026-03-27", end),
      log(series.id, "2026-03-30"), log(archived.id, "2026-03-28"), log(gone.id, "2026-03-28")];
    if (repo instanceof repos.MemoryTaskRepo) repo.completions.push(...logs);
    else await getDb().insert(taskCompletions).values(logs.map((c) => ({ ...c, at: new Date(c.at) })));
    expect(await (await request(`today=${today}&tz=Asia%2FNicosia`)).json()).toEqual({ done: 4 });
  });
});
