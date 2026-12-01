// What every task operation answers with: a value, or a failure with the HTTP
// status the route should send (and, for a stale edit, the current task).
import type { Task, TaskLink } from "./model";

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403 | 404; error: string }
  /** The task changed since the client's `expectedUpdatedAt` (S9). */
  | { ok: false; status: 409; error: string; current: Task }
  /** A unique name was taken between the check and the insert. */
  | { ok: false; status: 409; error: string; current?: undefined };

/** Look up an issue in the cache by number. */
export type Resolve = (n: number) => (TaskLink & { title: string }) | null;

export const noResolve: Resolve = () => null;
export const bad = (error: string) => ({ ok: false, status: 400, error }) as const;
export const notFound = { ok: false, status: 404, error: "task not found" } as const;
