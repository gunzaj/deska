// SPEC §4.11 on the in-memory task repo (the suite is shared with meetings.pg.test.ts).
import { __resetTasks } from "@/lib/tasks/repo";
import { defineMeetingTests } from "./meetings-suite";

defineMeetingTests(() => __resetTasks());
