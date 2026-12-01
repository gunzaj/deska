// CALENDAR-SPEC §4.1 against Postgres: the planned length is stored with the
// task, only means something with a due time, and is 5 to 720 minutes.
// Runs on in-memory PGlite (tests/setup/db.ts), so the migration is applied too.
import { beforeEach, describe, expect, it } from "vitest";
import { resetTasks } from "../setup/db";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { createTaskSchema, patchTaskSchema } from "@/lib/tasks/model";
import { createTask, updateTask } from "@/lib/tasks/service";

const input = (over: Record<string, unknown> = {}) => createTaskSchema.parse({ title: "Write the report", ...over });

async function create(over: Record<string, unknown> = {}) {
  const r = await createTask("alice", input(over));
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

async function patch(id: string, p: Record<string, unknown>) {
  const r = await updateTask("alice", id, patchTaskSchema.parse(p));
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("duration_min (Postgres)", () => {
  beforeEach(async () => {
    await resetTasks();
  });

  it("is stored with a timed task and read back", async () => {
    const t = await create({ dueDate: "2026-12-03", dueTime: "14:00", durationMin: 45, tz: "Europe/Prague" });
    expect(t).toMatchObject({ dueTime: "14:00", durationMin: 45 });
    const rows = await getDb().execute(sql`select duration_min from tasks where id = ${t.id}`);
    expect(rows.rows[0]).toEqual({ duration_min: 45 });
  });

  it("is dropped when the task has no time", async () => {
    expect((await create({ dueDate: "2026-12-03", durationMin: 45 })).durationMin).toBeNull();
    expect((await create({ durationMin: 45 })).durationMin).toBeNull();
  });

  it("can be set on a timed task, and goes when the time or the date is cleared", async () => {
    const t = await create({ dueDate: "2026-12-03", dueTime: "14:00", tz: "UTC" });
    expect(t.durationMin).toBeNull();
    expect((await patch(t.id, { durationMin: 60 })).durationMin).toBe(60);
    expect((await patch(t.id, { dueTime: null })).durationMin).toBeNull();
    // Undo of that edit names the time and the length again.
    expect(await patch(t.id, { dueTime: "14:00", durationMin: 60 })).toMatchObject({ dueTime: "14:00", durationMin: 60 });
    expect(await patch(t.id, { dueDate: null })).toMatchObject({ dueTime: null, durationMin: null });
  });

  it("is not kept on a task with no time", async () => {
    const t = await create({ dueDate: "2026-12-03" });
    expect((await patch(t.id, { durationMin: 60 })).durationMin).toBeNull();
  });

  it("moving the task to another day and time keeps its length", async () => {
    const t = await create({ dueDate: "2026-12-03", dueTime: "14:00", durationMin: 90, tz: "UTC" });
    expect(await patch(t.id, { dueDate: "2026-12-04", dueTime: "09:15", tz: "Europe/Prague" })).toMatchObject({ dueDate: "2026-12-04", dueTime: "09:15", dueTz: "Europe/Prague", durationMin: 90 });
  });

  it("is 5 to 720 whole minutes", () => {
    for (const bad of [0, 4, 721, 30.5]) expect(patchTaskSchema.safeParse({ durationMin: bad }).success).toBe(false);
    for (const ok of [5, 30, 720, null]) expect(patchTaskSchema.safeParse({ durationMin: ok }).success).toBe(true);
  });

  it("the database refuses a length outside the range", async () => {
    const t = await create({ dueDate: "2026-12-03", dueTime: "14:00", tz: "UTC" });
    await expect(getDb().execute(sql`update tasks set duration_min = 900 where id = ${t.id}`)).rejects.toThrow();
  });
});
