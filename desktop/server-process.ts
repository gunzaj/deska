// Starting and watching the local server: the packaged utility process, or the
// forked Node process `next dev` needs (it forks workers of its own). Main
// keeps the lifecycle decisions; this file knows how a child is launched.
import { fork, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { utilityProcess, type UtilityProcess } from "electron";
import type { ServerMessage, ServerReply } from "./bridge";
import { serverEnv } from "./gh";

const LAUNCH_COOKIE = "deska_launch"; // lib/desktop/guard.ts
const LOOPBACK_API = /^http:\/\/127\.0\.0\.1:\d{2,5}$/; // lib/config.ts
/** Sample data for tests and dev only (D5): the app itself fills its cache from GitHub. */
const SAMPLE_SEEDS = ["demo", "fixtures", "alt", "alt-no-sprint", "stress"];

export type Server = {
  origin: string;
  send(msg: ServerMessage): void;
  onReply(fn: (msg: ServerReply) => void): void;
  kill(): void;
  onExit(fn: (code: number | null) => void): void;
};

/** Where the server code lives: the packaged resources, a staged build, or the repo in dev. */
function serverLocation(o: StartOptions): { mode: "production" | "development"; serverDir: string } {
  if (o.dev) return { mode: "development", serverDir: o.repoRoot };
  if (o.packaged) return { mode: "production", serverDir: path.join(o.resourcesPath, "server") };
  return { mode: "production", serverDir: path.join(o.repoRoot, "desktop", "build", "server") };
}

export type StartOptions = {
  port: number;
  secret: string;
  loginPath: string;
  /** A dev checkout: `next dev` needs a real Node, so the server is a fork. */
  dev: boolean;
  /** An installed app: the server ships in the resources. */
  packaged: boolean;
  resourcesPath: string;
  repoRoot: string;
  userData: string;
  /** The build's write switch (SPEC §3.4). */
  writes: "off" | "on";
  /** The environment to read the test-only overrides from; nothing else is passed on. */
  env: NodeJS.ProcessEnv;
  /** Where the server bundle's entry point is (`server-entry.js`). */
  entry: string;
};

export function startServerProcess(o: StartOptions): Server {
  const { mode, serverDir } = serverLocation(o);
  if (mode === "production" && !existsSync(path.join(serverDir, "server.js"))) {
    throw new Error(`no server build in ${serverDir}; run pnpm desktop:build`);
  }
  const dbDir = path.join(o.userData, o.dev ? "db-dev" : "db");
  mkdirSync(dbDir, { recursive: true });
  const start: ServerMessage = {
    type: "start",
    mode,
    serverDir,
    port: o.port,
    secret: o.secret,
    dbDir,
    loginPath: o.loginPath,
    env: {
      // The build's write switch (SPEC §3.4): "off" refuses writes whatever
      // the other two gates say. Never read from the user's environment.
      DESKA_WRITES: o.writes,
      // Daily, pre-migration and pre-reset backups of the local data (D8).
      DESKA_BACKUP_DIR: path.join(o.userData, o.dev ? "backups-dev" : "backups"),
      // Tests and dev may fill an empty database with a fictional sample
      // dataset (under a "Sample data" banner, and never synced). The app
      // itself imports from GitHub after onboarding (D5).
      ...(SAMPLE_SEEDS.includes(o.env.DESKA_DEMO_SEED ?? "") ? { DESKA_DEMO_SEED: o.env.DESKA_DEMO_SEED! } : {}),
      // Automated tests point GitHub at a mock on 127.0.0.1; nothing else is
      // passed on (the server ignores any other value too, lib/config.ts).
      ...(LOOPBACK_API.test(o.env.DESKA_GITHUB_API_URL ?? "") ? { DESKA_GITHUB_API_URL: o.env.DESKA_GITHUB_API_URL! } : {}),
      // Calendar fixtures answer in place of EventKit in tests and dev
      // (CALENDAR-SPEC §2.2); main never passes this from a packaged build.
      ...(!o.packaged && o.env.DESKA_CALENDAR_FIXTURE ? { DESKA_CALENDAR_FIXTURE: path.resolve(o.env.DESKA_CALENDAR_FIXTURE) } : {}),
    },
  };
  // The child's environment carries no secret: those arrive over IPC. A
  // GitHub token exported in the shell that started Deska is dropped too.
  const env = serverEnv(o.env);
  const origin = `http://127.0.0.1:${o.port}`;

  if (mode === "development") {
    // `next dev` forks workers, so it needs a real Node, not Electron's.
    const child: ChildProcess = fork(o.entry, [], { cwd: serverDir, env: env as NodeJS.ProcessEnv, execPath: o.env.DESKA_NODE ?? "node", stdio: "inherit" });
    child.send(start);
    return {
      origin,
      send: (m) => child.connected && child.send(m),
      onReply: (fn) => child.on("message", (m) => fn(m as ServerReply)),
      kill: () => child.kill(),
      onExit: (fn) => child.on("exit", fn),
    };
  }
  const child: UtilityProcess = utilityProcess.fork(o.entry, [], { cwd: serverDir, env, serviceName: "Deska server", stdio: "inherit" });
  child.postMessage(start);
  return {
    origin,
    send: (m) => child.postMessage(m),
    onReply: (fn) => child.on("message", (m) => fn(m as ServerReply)),
    kill: () => child.kill(),
    onExit: (fn) => child.on("exit", fn),
  };
}

/** Waits until the server answers (any status) on its origin. */
export async function waitForServer(origin: string, secret: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const url = new URL("/api/me/prefs", origin);
  for (;;) {
    const ok = await new Promise<boolean>((resolve) => {
      const req = http.get(url, { headers: { cookie: `${LAUNCH_COOKIE}=${secret}` }, timeout: 5_000 }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on("error", () => resolve(false));
      req.on("timeout", () => req.destroy());
    });
    if (ok) return;
    if (Date.now() > deadline) throw new Error("the local server did not start");
    await new Promise((r) => setTimeout(r, 200));
  }
}
