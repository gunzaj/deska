// One process per database directory (SPEC §2.1). PGlite is a single
// connection over files: two processes on one directory corrupt it, and the
// sync lock (lib/sync/lock.ts) only serializes cycles inside one process. The
// app holds this for its whole life; `sync:full --db` and a second app launch
// then fail at once with a clear message instead of damaging the data.
//
// The file holds the owner's pid and when that process started
// ("<pid> <start, epoch seconds>"). A pid alone is not enough: after a crash or
// a reboot the number goes to some unrelated process, and the database would
// look "in use" for as long as that one runs.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const LOCK_FILE = "deska.pid";
/** `ps` reports whole seconds, and on Linux its answer for one process can move by one. */
const START_SLACK_S = 2;

type Lock = { pid: number; start: number | null };
/** When a process started, in epoch seconds; null when that cannot be read. */
export type StartProbe = (pid: number) => number | null;

function readLock(file: string): Lock | null {
  try {
    const [pidText, startText] = readFileSync(file, "utf8").trim().split(/\s+/);
    const pid = Number(pidText);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    const start = Number(startText);
    // A file with the pid only is from a version before the start time was kept.
    return { pid, start: startText !== undefined && Number.isInteger(start) && start > 0 ? start : null };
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

/**
 * When `pid` started, as `ps` tells it (UTC and the C locale, so a new time
 * zone or language never changes the answer for a running process). Null when
 * the process is gone or `ps` cannot be run.
 */
export const processStart: StartProbe = (pid) => {
  try {
    const out = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
      encoding: "utf8",
      timeout: 2_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const ms = Date.parse(`${out.trim()} UTC`);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  } catch {
    return null;
  }
};

/**
 * Whether the process that wrote `lock` still runs. A live pid whose start
 * time is not the owner's is another process that got the number later. When
 * the start time cannot be read the answer is yes: a false "in use" is an
 * error message, a false "free" is two writers on one database.
 */
function ownerRuns(file: string, lock: Lock, startOf: StartProbe): boolean {
  if (!alive(lock.pid)) return false;
  const started = startOf(lock.pid);
  if (started === null) return true;
  if (lock.start !== null) return Math.abs(started - lock.start) <= START_SLACK_S;
  // No start time in the file: its owner wrote it while running, so a process
  // that started after the file was last written is not the owner.
  try {
    return started <= statSync(file).mtimeMs / 1000 + START_SLACK_S;
  } catch {
    return true;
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

/** By name too: Next loads this module into more than one bundle, and each has its own class. */
export function isDatabaseInUse(e: unknown): boolean {
  return e instanceof DatabaseInUseError || (e instanceof Error && e.name === "DatabaseInUseError");
}

// The directories this process holds, on `globalThis` for the same reason.
const HELD = Symbol.for("deska.dbLocks");

function held(): Set<string> {
  const g = globalThis as Record<symbol, Set<string> | undefined>;
  let dirs = g[HELD];
  if (!dirs) {
    const created = new Set<string>();
    dirs = g[HELD] = created;
    // A process that exits without closing its database (`process.exit` on a
    // quit, an uncaught error) still gives the directory back on its way out.
    process.once("exit", () => {
      for (const dir of [...created]) releaseDbLock(dir);
    });
  }
  return dirs;
}

/**
 * Claim `dir` for this process. A file whose owner no longer runs is stale (a
 * crash, a kill -9, a reboot) and is replaced, also when its pid now belongs
 * to another process. Throws `DatabaseInUseError` when the owner still runs.
 */
export function takeDbLock(dir: string, startOf: StartProbe = processStart): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, LOCK_FILE);
  const owner = readLock(file);
  if (owner !== null && owner.pid !== process.pid && ownerRuns(file, owner, startOf)) throw new DatabaseInUseError(dir, owner.pid);
  const start = startOf(process.pid);
  writeFileSync(file, start === null ? String(process.pid) : `${process.pid} ${start}`, { mode: 0o600 });
  held().add(dir);
}

/** Release `dir` if this process holds it. Never throws (a locked dir may be gone). */
export function releaseDbLock(dir: string): void {
  const file = path.join(dir, LOCK_FILE);
  try {
    if (readLock(file)?.pid === process.pid) rmSync(file, { force: true });
  } catch {
    // Nothing to release.
  }
  held().delete(dir);
}
