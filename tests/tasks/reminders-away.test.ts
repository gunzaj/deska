// The reminder suite on the in-memory task repo (shared with reminders-away.pg.test.ts).
import { describe } from "vitest";
import { __resetTasks } from "@/lib/tasks/repo";
import { reminderSuite } from "./reminders-suite";

describe("reminders after days away, and archived projects", () => reminderSuite(() => __resetTasks()));
