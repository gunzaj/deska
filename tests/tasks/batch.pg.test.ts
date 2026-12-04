// Item 13 against Postgres: Ramble's one batch create — all tasks or none,
// and a retry with the same key never duplicates them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetTasks } from "../setup/db";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({ getViewerLogin: async () => "alice" }));

const { getDb } = await import("@/db");
const { POST } = await import("@/app/api/tasks/batch/route");
const { __resetBatches } = await import("@/lib/tasks/batches");
const { createTasks, createProject } = await import("@/lib/tasks/service");
const { listTasks } = await import("@/lib/tasks/service");
const { LOCAL_OWNER } = await import("@/lib/local-owner");

const json = (body: unknown) => new NextRequest("http://127.0.0.1:3000/api/tasks/batch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const count = async () => Number((await getDb().execute(sql`SELECT count(*)::int AS n FROM tasks`)).rows[0]!.n);
const input = (over: Record<string, unknown> = {}) => ({ title: "Task", description: "", priority: 4 as const, dueDate: null, dueTime: null, durationMin: null, recurrence: null, reminders: [], links: [], meetings: [], parentId: null, projectId: null, sectionId: null, labels: [], ...over });

beforeEach(async () => {
  __resetBatches();
  await resetTasks();
});

describe("batch create (item 13)", () => {
  it("creates every task in one batch", async () => {
    const r = await createTasks(LOCAL_OWNER, [input({ title: "Buy milk" }), input({ title: "Call the dentist", priority: 1 })]);
    expect(r.ok).toBe(true);
    expect(r.ok && r.value.map((t) => t.title)).toEqual(["Buy milk", "Call the dentist"]);
    expect((await listTasks(LOCAL_OWNER)).tasks.map((t) => t.title).sort()).toEqual(["Buy milk", "Call the dentist"]);
  });

  it("creates none when one task in the batch is refused", async () => {
    const project = await createProject(LOCAL_OWNER, { name: "Home", color: "blue" });
    expect(project.ok).toBe(true);
    const bad = await createTasks(LOCAL_OWNER, [input({ title: "First" }), input({ title: "Second", sectionId: "00000000-0000-4000-8000-000000000001", projectId: project.ok ? project.value.id : null })]);
    expect(bad).toMatchObject({ ok: false, status: 400 });
    expect(await count()).toBe(0);
  });

  it("a retry with the same key returns the first tasks and makes no duplicates", async () => {
    const body = { idempotencyKey: "ramble-test-1", tasks: [input({ title: "Buy milk" }), input({ title: "Call the dentist" })] };
    const first = await POST(json(body));
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as { tasks: { id: string }[] };
    expect(firstBody.tasks).toHaveLength(2);
    const again = await POST(json(body));
    expect(again.status).toBe(200);
    const againBody = (await again.json()) as { tasks: { id: string }[] };
    expect(againBody.tasks.map((t) => t.id)).toEqual(firstBody.tasks.map((t) => t.id));
    expect(await count()).toBe(2);
  });

  it("two overlapping retries with the same key create one batch", async () => {
    const body = { idempotencyKey: "ramble-race-1", tasks: [input({ title: "Buy milk" }), input({ title: "Call the dentist" })] };
    const [a, b] = await Promise.all([POST(json(body)), POST(json(body))]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const [ab, bb] = (await Promise.all([a.json(), b.json()])) as { tasks: { id: string }[] }[];
    expect(ab!.tasks.map((t) => t.id)).toEqual(bb!.tasks.map((t) => t.id));
    expect(await count()).toBe(2);
  });

  it("a nested batch makes the first task the parent of the others, in the given order", async () => {
    const r = await createTasks(LOCAL_OWNER, [input({ title: "Question", description: "Answer" }), input({ title: "#3 Third" }), input({ title: "#1 First" }), input({ title: "#2 Second" })], undefined, { nested: true });
    expect(r.ok).toBe(true);
    const { tasks } = await listTasks(LOCAL_OWNER);
    const parent = tasks.find((t) => t.title === "Question")!;
    expect(parent.parentId).toBeNull();
    const subs = tasks.filter((t) => t.parentId === parent.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    // The task panel lists sub-tasks by creation time: the batch's order survives.
    expect(subs.map((t) => t.title)).toEqual(["#3 Third", "#1 First", "#2 Second"]);
    expect(await count()).toBe(4);
  });

  it("a nested batch is refused whole when a sub-task is refused, has a parent, or there is none", async () => {
    const other = await createTasks(LOCAL_OWNER, [input({ title: "Other" })]);
    const otherId = other.ok ? other.value[0]!.id : "";
    expect(await createTasks(LOCAL_OWNER, [input({ title: "Question" })], undefined, { nested: true })).toMatchObject({ ok: false, status: 400 });
    expect(await createTasks(LOCAL_OWNER, [input({ title: "Question" }), input({ title: "Sub", parentId: otherId })], undefined, { nested: true })).toMatchObject({ ok: false, status: 400 });
    // An issue the cache doesn't know: nothing is written, the parent included.
    expect(await createTasks(LOCAL_OWNER, [input({ title: "Question" }), input({ title: "Sub" }), input({ title: "#9 Gone", links: [9] })], undefined, { nested: true })).toMatchObject({ ok: false, status: 400 });
    expect(await count()).toBe(1);
  });

  it("the route takes 12 tasks, or one parent and up to 50 sub-tasks", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => input({ title: `Task ${i}` }));
    expect((await POST(json({ idempotencyKey: "plain-13", tasks: many(13) }))).status).toBe(400);
    expect((await POST(json({ idempotencyKey: "nested-1", nested: true, tasks: many(1) }))).status).toBe(400);
    expect((await POST(json({ idempotencyKey: "nested-52", nested: true, tasks: many(52) }))).status).toBe(400);
    expect(await count()).toBe(0);
    const res = await POST(json({ idempotencyKey: "nested-51", nested: true, tasks: many(51) }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { tasks: { id: string; parentId: string | null }[] };
    expect(body.tasks[0]!.parentId).toBeNull();
    expect(body.tasks.slice(1).every((t) => t.parentId === body.tasks[0]!.id)).toBe(true);
    expect(await count()).toBe(51);
  });

  it("refuses an empty batch and an empty key", async () => {
    expect((await POST(json({ idempotencyKey: "k", tasks: [] }))).status).toBe(400);
    expect((await POST(json({ idempotencyKey: "", tasks: [input()] }))).status).toBe(400);
    expect(await count()).toBe(0);
  });
});
