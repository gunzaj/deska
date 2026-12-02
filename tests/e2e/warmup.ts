import { readdirSync } from "node:fs";
import type { FullConfig } from "@playwright/test";

// Playwright global setup.
//
// `next dev` compiles each route on first request, and the app shell pulls in
// several API routes. Compile them once up front so the first test isn't
// measured against a cold compiler. (The database server seeds itself on
// start: instrumentation-node.ts with DESKA_DEMO_SEED=fixtures.)
// Every page the specs open (a dynamic segment takes any id: it compiles the
// route either way). A page left cold compiles inside its first test, which on
// a loaded machine outlasts the 15 s assertion timeout (issue #6).
const PAGES = ["/issues", "/board", "/epics", "/views", "/views/new", "/watching", "/releases", "/tasks/today", "/tasks/upcoming", "/tasks/completed", "/tasks/p/warm", "/tasks/l/warm", "/tasks/views/warm", "/teams/warm", "/quick-add", "/importing", "/releases/e0000022"];
const ROUTES = [...PAGES, "/", "/home", "/my", "/api/ai/status", "/tasks", "/issues/102", "/views/seed-untriaged", "/backlog", "/api/data", "/api/views", "/api/tasks", "/api/tasks/00000000-0000-0000-0000-000000000000", "/api/tasks/00000000-0000-0000-0000-000000000000/restore", "/api/notifications", "/api/me/prefs", "/triage", "/triage/run", "/releases/plan", "/releases/e0000023", "/insights", "/watching", "/api/triage/snoozes", "/api/watches", "/api/releases/e0000023/scope-added?since=2026-10-01", "/settings", "/api/connection", "/api/tasks/completed", "/api/tasks/search?q=warm", "/api/task-projects", "/api/task-labels", "/api/task-sections", "/api/ai/settings", "/api/settings/close", "/api/settings/theme", "/api/settings/writes", "/api/settings/mode", "/api/outbox", "/api/sync-status"];

// When one project runs alone (E2E_PROJECT, as in CI) its server keeps every
// page compiled (next.config.ts), so the warmup compiles every route there is:
// each page and API route under app/, a dynamic segment filled with any id, and
// the not-found page. A GET compiles a route even when it only answers POST.
// A route left cold would compile inside a spec and hold up every request in
// flight while it does.
function everyRoute(): string[] {
  const files = readdirSync("app", { recursive: true, encoding: "utf8" }).filter((f) => /(^|[\\/])(page\.tsx|route\.ts)$/.test(f));
  const routes = files.map((f) => {
    const segments = f.split(/[\\/]/).slice(0, -1);
    const path = segments.filter((s) => !/^\(.*\)$/.test(s)).map((s) => (s === "[number]" ? "102" : /^\[.*\]$/.test(s) ? "warm" : s));
    return `/${path.join("/")}`;
  });
  return [...routes.sort(), "/no-such-page"];
}
const ALL = process.env.E2E_PROJECT ? [...new Set([...ROUTES, ...everyRoute()])] : ROUTES;

async function warm(base: string) {
  for (const r of ALL) {
    try {
      await fetch(`${base}${r}`, { headers: { "x-e2e-login": "alice" }, signal: AbortSignal.timeout(180_000) });
    } catch {
      /* the test itself will report a real failure */
    }
  }
}

async function warmAnonymous(base: string) {
  try {
    await fetch(`${base}/onboarding`, { signal: AbortSignal.timeout(180_000) });
  } catch {
    /* reported by the test */
  }
}

// Only the servers this run started (playwright.config.ts, E2E_PROJECT), on the
// ports it gave them (E2E_PORT_BASE, the same default).
const BASE = Number(process.env.E2E_PORT_BASE ?? 3100);

export default async function warmup(config: FullConfig) {
  const running = (project: string) => config.projects.some((p) => p.name === project);
  if (running("mocks")) {
    await warmAnonymous(`http://localhost:${BASE}`);
    await warm(`http://localhost:${BASE}`);
  }
  if (running("e2e-db")) await warm(`http://localhost:${BASE + 1}`);
  if (running("mocks-settings")) {
    await warmAnonymous(`http://localhost:${BASE + 2}`);
    await warm(`http://localhost:${BASE + 2}`);
  }
}
