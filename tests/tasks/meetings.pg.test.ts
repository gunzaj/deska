// SPEC §4.11 on PostgresTaskRepo over PGlite (the suite is shared with meetings.test.ts).
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { resetTasks } from "../setup/db";
import { defineMeetingTests } from "./meetings-suite";

defineMeetingTests(async () => {
  await resetTasks();
});

describe("task_meetings schema", () => {
  it("one row per occurrence, gone with its task", async () => {
    const db = getDb();
    const q = async (text: string) => (await db.execute(sql.raw(text))).rows as Record<string, unknown>[];
    await q(`INSERT INTO tasks (id, creator_login, title) VALUES ('80000000-0000-0000-0000-0000000000b1', 'local', 'T')`);
    const row = (occurrence: string) =>
      `INSERT INTO task_meetings (task_id, event_id, occurrence, calendar_id, title, starts_at, ends_at) VALUES ('80000000-0000-0000-0000-0000000000b1', 'EV', '${occurrence}', 'work', 'Standup', now(), now())`;
    await q(row(""));
    await q(row("2026-12-07T08:00:00.000Z"));
    await expect(q(row(""))).rejects.toThrow();
    await q(`DELETE FROM tasks`);
    expect(await q(`SELECT 1 FROM task_meetings`)).toEqual([]);
  });
});
