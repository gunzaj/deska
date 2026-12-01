// Files the app must never leave half-written (prefs, token files).
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

/**
 * fsync a file descriptor. A best-effort extra for the directory: some
 * platforms refuse to fsync one, and the file's own fsync already matters most.
 */
function sync(fd: number, ignoreErrors = false): void {
  try {
    fsyncSync(fd);
  } catch (e) {
    if (!ignoreErrors) throw e;
  }
}

/**
 * Writes to `<file>.tmp`, fsyncs it, then renames over `file`, and fsyncs the
 * directory: a crash or a power cut leaves the old file whole, never an empty
 * prefs or token file. The directory sync is best effort (Windows refuses it).
 */
export function writeAtomic(file: string, data: string | Uint8Array, mode = 0o600): void {
  const tmp = `${file}.tmp`;
  try {
    const fd = openSync(tmp, "w", mode);
    try {
      let offset = 0;
      const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
      while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
      sync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    try {
      const dir = openSync(dirname(file), "r");
      try {
        sync(dir, true);
      } finally {
        closeSync(dir);
      }
    } catch {
      // Some platforms do not let a directory be opened; the rename is still whole.
    }
  } catch (e) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // A leftover temp path that is not a file stays; the old file is whole.
    }
    throw e;
  }
}

/**
 * Reads JSON. A missing file is `null`; an unparsable one is moved to
 * `<file>.bad` (so the next save cannot overwrite what might be recovered) and is also `null`.
 */
export function readJsonOrQuarantine(file: string): unknown {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    try {
      renameSync(file, `${file}.bad`);
    } catch {
      // keep going with the defaults
    }
    return null;
  }
}
