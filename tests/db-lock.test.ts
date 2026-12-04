// One process per database directory (SPEC §2.1): the pid lockfile that keeps
// `sync:full --db` and a second launch away from the running app's files.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseInUseError, isDatabaseInUse, processStart, releaseDbLock, takeDbLock } from "@/db/lock";

const dirs: string[] = [];
const children: ChildProcess[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "deska-lock-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const c of children.splice(0)) c.kill("SIGKILL");
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// These tests start Node processes (one with tsx): slow on a busy machine or a CI runner.
vi.setConfig({ testTimeout: 30_000 });

const lockFile = (dir: string) => path.join(dir, "deska.pid");
const pidIn = (dir: string) => Number(readFileSync(lockFile(dir), "utf8").split(" ")[0]);

/** A process of this user that is certainly running and is not this one. */
async function liveProcess(script = "setInterval(() => {}, 1000)", args: string[] = []): Promise<ChildProcess & { pid: number }> {
  const child = spawn(process.execPath, [...args, "-e", `${script}; console.log("ready")`], { stdio: ["ignore", "pipe", "inherit"], cwd: process.cwd() });
  children.push(child);
  await new Promise<void>((resolve, reject) => {
    child.stdout!.once("data", () => resolve());
    child.once("exit", (code) => reject(new Error(`the helper process exited early (${code})`)));
  });
  return child as ChildProcess & { pid: number };
}

const exited = (child: ChildProcess) => new Promise<void>((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", () => resolve())));

/** Runs db/lock.ts in a process of its own (tsx, as `pnpm sync:full` does). */
const LOCK_MODULE = JSON.stringify(path.join(process.cwd(), "db", "lock.ts"));
const inOwnProcess = ["--import", "tsx", "--input-type=module"];

describe("the database pid lock", () => {
  it("claims the directory with this process's pid and start time, and lets this process take it again", () => {
    const dir = tempDir();
    takeDbLock(dir, () => 1_700_000_000);
    expect(readFileSync(lockFile(dir), "utf8")).toBe(`${process.pid} 1700000000`);
    expect(() => takeDbLock(dir, () => 1_700_000_000)).not.toThrow();
  });

  it("writes the pid alone when the start time cannot be read", () => {
    const dir = tempDir();
    takeDbLock(dir, () => null);
    expect(readFileSync(lockFile(dir), "utf8")).toBe(String(process.pid));
  });

  it("refuses a directory another live process holds", () => {
    const dir = tempDir();
    // pid 1 is always running; it belongs to another process and started long before this file.
    writeFileSync(lockFile(dir), "1");
    expect(() => takeDbLock(dir)).toThrow(DatabaseInUseError);
    expect(() => takeDbLock(dir)).toThrow(/open in another process \(pid 1\)/);
  });

  it("refuses a directory whose owner still runs: same pid, same start time", async () => {
    const dir = tempDir();
    const owner = await liveProcess();
    writeFileSync(lockFile(dir), `${owner.pid} 1700000000`);
    // One second off is the same process (`ps` rounds, and Linux can drift by one).
    for (const started of [1_700_000_000, 1_700_000_001]) {
      expect(() => takeDbLock(dir, () => started)).toThrow(DatabaseInUseError);
    }
    expect(pidIn(dir)).toBe(owner.pid);
  });

  it("replaces a lockfile from a process that no longer runs", () => {
    const dir = tempDir();
    writeFileSync(lockFile(dir), "999999 1700000000");
    takeDbLock(dir);
    expect(pidIn(dir)).toBe(process.pid);
  });

  it("replaces a lockfile whose pid now belongs to another process (a reused pid)", async () => {
    const dir = tempDir();
    // The owner quit without releasing; a later process got its number.
    const stranger = await liveProcess();
    writeFileSync(lockFile(dir), `${stranger.pid} 1700000000`);
    const startOf = (pid: number) => (pid === stranger.pid ? 1_700_009_000 : 1_700_009_500);
    expect(() => takeDbLock(dir, startOf)).not.toThrow();
    expect(readFileSync(lockFile(dir), "utf8")).toBe(`${process.pid} 1700009500`);
  });

  it("a lockfile without a start time (an older version's) is stale when its pid started after the file was written", async () => {
    const dir = tempDir();
    const stranger = await liveProcess();
    writeFileSync(lockFile(dir), String(stranger.pid));
    const written = 1_700_000_000;
    utimesSync(lockFile(dir), written, written);
    // Started before the file was written: it can be the owner.
    expect(() => takeDbLock(dir, () => written - 60)).toThrow(DatabaseInUseError);
    // Started an hour after: the number was reused.
    utimesSync(lockFile(dir), written, written);
    expect(() => takeDbLock(dir, () => written + 3600)).not.toThrow();
    expect(pidIn(dir)).toBe(process.pid);
  });

  it("stays refused when a live pid's start time cannot be read", async () => {
    const dir = tempDir();
    const owner = await liveProcess();
    const now = Math.floor(Date.now() / 1000);
    writeFileSync(lockFile(dir), `${owner.pid} ${now}`);
    expect(() => takeDbLock(dir, () => null, () => now - 3600)).toThrow(DatabaseInUseError);
    // A file with the pid alone, written since the boot: the same.
    writeFileSync(lockFile(dir), String(owner.pid));
    expect(() => takeDbLock(dir, () => null, () => now - 3600)).toThrow(DatabaseInUseError);
    // Nor can the boot time: still refused.
    expect(() => takeDbLock(dir, () => null, () => null)).toThrow(DatabaseInUseError);
  });

  it("a lock from before the last boot is stale even when the start time cannot be read", async () => {
    const dir = tempDir();
    // The pid went to another process after a reboot, and ps fails.
    const stranger = await liveProcess();
    const booted = Math.floor(Date.now() / 1000) - 600;
    writeFileSync(lockFile(dir), `${stranger.pid} ${booted - 86_400}`);
    expect(() => takeDbLock(dir, () => null, () => booted)).not.toThrow();
    expect(pidIn(dir)).toBe(process.pid);
    // The same for an older version's file, by when it was written.
    writeFileSync(lockFile(dir), String(stranger.pid));
    utimesSync(lockFile(dir), booted - 86_400, booted - 86_400);
    expect(() => takeDbLock(dir, () => null, () => booted)).not.toThrow();
    expect(pidIn(dir)).toBe(process.pid);
  });

  it("replaces a file that is not a lock, and leaves no working files behind", () => {
    const dir = tempDir();
    writeFileSync(lockFile(dir), "");
    takeDbLock(dir, () => 1_700_000_000);
    expect(readFileSync(lockFile(dir), "utf8")).toBe(`${process.pid} 1700000000`);
    expect(readdirSync(dir)).toEqual(["deska.pid"]);
  });

  it("releases only its own claim", () => {
    const dir = tempDir();
    writeFileSync(lockFile(dir), "1");
    releaseDbLock(dir);
    expect(readFileSync(lockFile(dir), "utf8")).toBe("1");
    takeDbLock(tempDir());
    writeFileSync(lockFile(dir), `${process.pid} 1700000000`);
    releaseDbLock(dir);
    expect(existsSync(lockFile(dir))).toBe(false);
  });

  it("recognizes the error by name, across module copies", () => {
    expect(isDatabaseInUse(new DatabaseInUseError("/tmp/db", 1))).toBe(true);
    expect(isDatabaseInUse(Object.assign(new Error("x"), { name: "DatabaseInUseError" }))).toBe(true);
    expect(isDatabaseInUse(new Error("PGlite failed to initialize"))).toBe(false);
  });
});

describe("the database pid lock, with real processes", () => {
  it("reads a process's start time from ps, the same on every read", ({ skip }) => {
    const mine = processStart(process.pid);
    // Some sandboxes do not let a process run `ps`; the lock then falls back to the pid alone.
    if (mine === null) skip();
    expect(mine).toBeGreaterThan(Date.now() / 1000 - 3600);
    expect(mine).toBeLessThanOrEqual(Date.now() / 1000 + 2);
    expect(processStart(process.pid)).toBe(mine);
    expect(processStart(999_999)).toBeNull();
  });

  it("a live owner keeps the directory until it is gone", async () => {
    const dir = tempDir();
    const owner = await liveProcess(`const { takeDbLock } = await import(${LOCK_MODULE}); takeDbLock(${JSON.stringify(dir)}); setInterval(() => {}, 1000)`, inOwnProcess);
    expect(pidIn(dir)).toBe(owner.pid);
    expect(() => takeDbLock(dir)).toThrow(DatabaseInUseError);
    // A kill -9 leaves the file; its pid no longer runs, so it is stale.
    owner.kill("SIGKILL");
    await exited(owner);
    expect(pidIn(dir)).toBe(owner.pid);
    expect(() => takeDbLock(dir)).not.toThrow();
    expect(pidIn(dir)).toBe(process.pid);
  });

  it("a real reused pid is told apart by its start time", async ({ skip }) => {
    const dir = tempDir();
    const stranger = await liveProcess();
    const started = processStart(stranger.pid);
    if (started === null) skip();
    writeFileSync(lockFile(dir), `${stranger.pid} ${started}`);
    expect(() => takeDbLock(dir)).toThrow(DatabaseInUseError);
    writeFileSync(lockFile(dir), `${stranger.pid} ${started! - 3600}`);
    expect(() => takeDbLock(dir)).not.toThrow();
    expect(pidIn(dir)).toBe(process.pid);
  });

  it("processes that claim one directory at the same moment: exactly one gets it", async () => {
    const dir = tempDir();
    // One moment for all of them, after every process has loaded the module.
    const go = Date.now() + 4000;
    const script = `const { takeDbLock } = await import(${LOCK_MODULE}); while (Date.now() < ${go}); try { takeDbLock(${JSON.stringify(dir)}); console.log("got"); } catch (e) { console.log(e.name); } setTimeout(() => {}, 4000)`;
    const runs = Array.from({ length: 8 }, () => {
      const child = spawn(process.execPath, [...inOwnProcess, "-e", script], { stdio: ["ignore", "pipe", "inherit"], cwd: process.cwd() });
      children.push(child);
      return new Promise<string>((resolve) => child.stdout!.once("data", (d: Buffer) => resolve(d.toString().trim())));
    });
    const answers = await Promise.all(runs);
    expect(answers.filter((a) => a === "got")).toHaveLength(1);
    expect(answers.filter((a) => a === "DatabaseInUseError")).toHaveLength(7);
  });

  it("a process that exits without closing gives the directory back on its way out", () => {
    const dir = tempDir();
    const script = `const { takeDbLock } = await import(${LOCK_MODULE}); takeDbLock(${JSON.stringify(dir)}); console.log((await import("node:fs")).existsSync(${JSON.stringify(lockFile(dir))})); process.exit(0)`;
    const run = spawnSync(process.execPath, [...inOwnProcess, "-e", script], { encoding: "utf8", cwd: process.cwd() });
    expect(run.stderr).toBe("");
    expect(run.stdout.trim()).toBe("true");
    expect(existsSync(lockFile(dir))).toBe(false);
  });
});
