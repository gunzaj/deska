// Database tests run on a throwaway in-memory PGlite (SPEC D2: no Docker). One
// database per test file, migrated before its first test.
import { beforeAll } from "vitest";

process.env.DESKA_DB_DIR = "memory://";

beforeAll(async () => {
  const { ensureMigrated } = await import("@/db");
  await ensureMigrated();
});

/** A table name as TRUNCATE wants it: quoted, so a reserved word cannot bite. */
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function truncate(names: readonly string[], restartIdentity = true): Promise<void> {
  if (!names.length) return;
  const [{ sql }, { getDb }] = await Promise.all([import("drizzle-orm"), import("@/db")]);
  await getDb().execute(sql.raw(`TRUNCATE ${names.map(quote).join(", ")}${restartIdentity ? " RESTART IDENTITY" : ""} CASCADE`));
}

/**
 * Empty the database before a test.
 *
 * The tables are read from `information_schema` instead of a copied list, so a
 * table added by a migration joins the reset without anyone editing the tests.
 * `keep` names the tables whose rows must survive: a test that seeds the GitHub
 * cache once and resets only its own side of the database passes them.
 */
export async function resetTables(keep: readonly string[] = []): Promise<void> {
  const [{ sql }, db] = await Promise.all([import("drizzle-orm"), import("@/db")]);
  const kept = new Set(keep);
  const rows = (await db.getDb().execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`)).rows as { table_name: string }[];
  await truncate(rows.map((r) => r.table_name).filter((n) => !kept.has(n)));
}

/** The task half of the database: the tasks and everything that hangs off them. */
const TASK_TABLES = [
  "tasks",
  "task_comments",
  "task_completions",
  "task_label_links",
  "task_labels",
  "task_links",
  "task_meetings",
  "task_placements",
  "task_projects",
  "task_reminders",
  "task_sections",
  "notifications",
  "user_prefs",
  // Triage state and finished AI work belong to the same "before each test" reset.
  "triage_snoozes",
  "ai_results",
] as const;

/**
 * Empty the task side, leaving the GitHub cache as it is: a test file that
 * imports the fixtures once in `beforeAll` and seeds GitHub data per test keeps
 * it while each task test starts clean.
 */
export async function resetTasks(): Promise<void> {
  await truncate(TASK_TABLES);
}
