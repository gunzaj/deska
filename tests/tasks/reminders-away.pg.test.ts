// The reminder suite on PostgresTaskRepo over PGlite (shared with reminders-away.test.ts).
import { describe } from "vitest";
import { getDb } from "@/db";
import { appSettings } from "@/db/schema";
import { resetTasks } from "../setup/db";
import { reminderSuite } from "./reminders-suite";

describe("reminders after days away, and archived projects (Postgres)", () =>
  reminderSuite(async () => {
    await resetTasks();
    await getDb().delete(appSettings);
  }));
