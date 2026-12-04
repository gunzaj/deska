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
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const LOCK_FILE = "deska.pid";
/** `ps` reports whole seconds, and on Linux its answer for one process can move by one. */
const START_SLACK_S = 2;
/** `os.uptime()` and the boot clock can disagree by a little; a lock is only "from before the boot" well before it. */
const BOOT_SLACK_S = 60;

type Lock = { pid: number; start: number | null };
/** When a process started, in epoch seconds; null when that cannot be read. */
export type StartProbe = (pid: number) => number | null;

function parseLock(text: string): Lock | null {
  const [pidText, startText] = text.trim().split(/\s+/);
  const pid = Number(pidText);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const start = Number(startText);
  // A file with the pid only is from a version before the start time was kept.
  return { pid, start: startText !== undefined && Number.isInteger(start) && start > 0 ? start : null };
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readLock(file: string): Lock | null {
  const text = readText(file);
  return text === null ? null : parseLock(text);
}

/** When this machine last started, in epoch seconds; null when it cannot be read (some sandboxes refuse it). */
export type BootProbe = () => number | null;

export const bootTime: BootProbe = () => {
  try {
    return Date.now() / 1000 - os.uptime();
  } catch {
    return null;
  }
};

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
 * the start time cannot be read the answer is yes, unless the lock is from
 * before this machine last started: a false "in use" is an error message, a
 * false "free" is two writers on one database.
 */
function ownerRuns(file: string, lock: Lock, startOf: StartProbe, bootOf: BootProbe): boolean {
  if (!alive(lock.pid)) return false;
  const started = startOf(lock.pid);
  if (started === null) {
    // No owner survives a reboot: a lock from before it is stale whoever has the pid now.
    const written = lock.start ?? mtime(file);
    const booted = bootOf();
    return written === null || booted === null || written >= booted - BOOT_SLACK_S;
  }
  if (lock.start !== null) return Math.abs(started - lock.start) <= START_SLACK_S;
  // No start time in the file: its owner wrote it while running, so a process
  // that started after the file was last written is not the owner.
  const written = mtime(file);
  return written === null || started <= written + START_SLACK_S;
}

function mtime(file: string): number | null {
  try {
    return statSync(file).mtimeMs / 1000;
  } catch {
    return null;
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
 * Put the lock in place only if there is none: a hard link of the finished
 * draft. A folder on a disk without hard links (exFAT) gets an exclusive
 * create instead, which can show a reader an empty file for a moment.
 * Throws EEXIST when a lock is there.
 */
function claim(draft: string, file: string, text: string): void {
  try {
    linkSync(draft, file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || !["EPERM", "ENOTSUP", "ENOSYS", "EXDEV", "EOPNOTSUPP"].includes(code ?? "")) throw e;
    writeFileSync(file, text, { flag: "wx", mode: 0o600 });
  }
}

/**
 * Claim `dir` for this process. A file whose owner no longer runs is stale (a
 * crash, a kill -9, a reboot) and is replaced, also when its pid now belongs
 * to another process. Throws `DatabaseInUseError` when the owner still runs.
 *
 * The claim is atomic: the lock is written whole to a file of its own and
 * hard-linked into place, which fails when a lock is already there. Two
 * processes starting at once cannot both get it, and no reader ever sees a
 * half-written file.
 */
export function takeDbLock(dir: string, startOf: StartProbe = processStart, bootOf: BootProbe = bootTime): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, LOCK_FILE);
  const start = startOf(process.pid);
  const mine = start === null ? String(process.pid) : `${process.pid} ${start}`;
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, mine, { mode: 0o600 });
  try {
    // A stale lock is moved out of the way and the link tried again; a few
    // rounds cover another process doing the same at the same moment.
    for (let round = 0; round < 5; round++) {
      try {
        claim(draft, file, mine);
        held().add(dir);
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const text = readText(file);
      if (text === null) continue; // removed meanwhile
      const owner = parseLock(text);
      if (owner?.pid === process.pid) {
        // Ours already (this process opens the directory again): refresh it.
        writeFileSync(file, mine, { mode: 0o600 });
        held().add(dir);
        return;
      }
      if (owner !== null && ownerRuns(file, owner, startOf, bootOf)) throw new DatabaseInUseError(dir, owner.pid);
      // Stale, or not a lock at all. Move it aside under a name of our own and
      // look at what was moved: when another process put a live lock there in
      // the meantime, give that one back and stop.
      const aside = `${file}.${process.pid}.stale`;
      try {
        renameSync(file, aside);
      } catch {
        continue; // gone already
      }
      const moved = readText(aside);
      if (moved !== text) {
        try {
          linkSync(aside, file);
        } catch {
          // A third process holds it now; the next round reads its lock.
        }
        rmSync(aside, { force: true });
        const other = moved === null ? null : parseLock(moved);
        if (other !== null && other.pid !== process.pid) throw new DatabaseInUseError(dir, other.pid);
        continue;
      }
      rmSync(aside, { force: true });
    }
    const owner = readLock(file);
    throw new DatabaseInUseError(dir, owner?.pid ?? 0);
  } finally {
    rmSync(draft, { force: true });
  }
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
