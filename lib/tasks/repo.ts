// Task storage (SPEC §12). With DESKA_DB_DIR tasks live in Postgres; without
// one (demo fixtures, tests) in-memory maps are the store, as for views.
//
// All of it belongs to this install (§4.6): reads take no viewer. The
// placement, labels and sections a person files tasks under do belong to them.
import { dbDir } from "@/db";
import type { TaskRepo } from "./store";
import { MemoryTaskRepo } from "./repo-memory";
import { PostgresTaskRepo } from "./repo-postgres";

export type { NewNotification, Placement, StoredCompletion, StoredLabel, StoredProject, StoredSection, StoredTask, TaskRepo } from "./store";
export { COMPLETED_LIMIT, SEARCH_LIMIT } from "./store";

const g = globalThis as { __deskaTasks?: Record<string, unknown> };
const methods = Object.getOwnPropertyNames(MemoryTaskRepo.prototype);
if (!g.__deskaTasks || !methods.every((m) => typeof g.__deskaTasks![m] === "function")) {
  g.__deskaTasks = new MemoryTaskRepo() as unknown as Record<string, unknown>;
}
const memory = g.__deskaTasks as unknown as MemoryTaskRepo;

export function taskRepo(): TaskRepo {
  return dbDir() ? new PostgresTaskRepo() : memory;
}

/** Test helper: reset the in-memory task store. */
export function __resetTasks(): void {
  memory.map.clear();
  memory.place.clear();
  memory.projectMap.clear();
  memory.labelMap.clear();
  memory.sectionMap.clear();
  memory.labelLinkSet.clear();
  memory.completions = [];
  memory.commentList = [];
  memory.notes = [];
  memory.prefMap.clear();
}


export { MemoryTaskRepo, PostgresTaskRepo };
