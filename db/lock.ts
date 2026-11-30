// One process per database directory (SPEC §2.1). PGlite is a single
// connection over files: two processes on one directory corrupt it, and the
// sync lock (lib/sync/lock.ts) only serializes cycles inside one process. The
// app holds this for its whole life; `sync:full --db` and a second app launch
// then fail at once with a clear message instead of damaging the data.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const LOCK_FILE = "deska.pid";

function readPid(file: string): number | null {
  try {
    const pid = Number(readFileSync(file, "utf8").trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/** Whether `pid` names a running process (EPERM = it runs as another user). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export class DatabaseInUseError extends Error {
  constructor(
    readonly dir: string,
    readonly pid: number,
  ) {
    super(`The database in ${dir} is open in another process (pid ${pid}). Quit Deska there and try again.`);
    this.name = "DatabaseInUseError";
  }
}

/**
 * Claim `dir` for this process. A file from a process that no longer runs is
 * stale (a crash, a kill -9) and is replaced. Throws `DatabaseInUseError` when
 * another live process holds it.
 */
export function takeDbLock(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, LOCK_FILE);
  const owner = readPid(file);
  if (owner !== null && owner !== process.pid && alive(owner)) throw new DatabaseInUseError(dir, owner);
  writeFileSync(file, String(process.pid), { mode: 0o600 });
}

/** Release `dir` if this process holds it. Never throws (a locked dir may be gone). */
export function releaseDbLock(dir: string): void {
  const file = path.join(dir, LOCK_FILE);
  try {
    if (readPid(file) === process.pid) rmSync(file, { force: true });
  } catch {
    // Nothing to release.
  }
}
