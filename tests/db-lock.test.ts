// One process per database directory (SPEC §2.1): the pid lockfile that keeps
// `sync:full --db` and a second launch away from the running app's files.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseInUseError, releaseDbLock, takeDbLock } from "@/db/lock";

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "deska-lock-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("the database pid lock", () => {
  it("claims the directory with this process's pid, and lets this process take it again", () => {
    const dir = tempDir();
    takeDbLock(dir);
    expect(readFileSync(path.join(dir, "deska.pid"), "utf8")).toBe(String(process.pid));
    expect(() => takeDbLock(dir)).not.toThrow();
  });

  it("refuses a directory another live process holds", () => {
    const dir = tempDir();
    // pid 1 is always running; it belongs to another process.
    writeFileSync(path.join(dir, "deska.pid"), "1");
    expect(() => takeDbLock(dir)).toThrow(DatabaseInUseError);
    expect(() => takeDbLock(dir)).toThrow(/open in another process \(pid 1\)/);
  });

  it("replaces a lockfile from a process that no longer runs", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "deska.pid"), "999999");
    takeDbLock(dir);
    expect(readFileSync(path.join(dir, "deska.pid"), "utf8")).toBe(String(process.pid));
  });

  it("releases only its own claim", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "deska.pid"), "1");
    releaseDbLock(dir);
    expect(readFileSync(path.join(dir, "deska.pid"), "utf8")).toBe("1");
    writeFileSync(path.join(dir, "deska.pid"), String(process.pid));
    releaseDbLock(dir);
    expect(() => readFileSync(path.join(dir, "deska.pid"), "utf8")).toThrow();
  });
});
