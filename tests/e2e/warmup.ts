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
const ROUTES = [...PAGES, "/settings/general", "/settings/appearance", "/settings/github", "/settings/project", "/settings/calendar", "/settings/ai", "/settings/desktop", "/settings/data", "/api/settings/ui-state", "/", "/home", "/my", "/api/ai/status", "/tasks", "/issues/102", "/views/seed-untriaged", "/backlog", "/api/data", "/api/views", "/api/tasks", "/api/tasks/00000000-0000-0000-0000-000000000000", "/api/tasks/00000000-0000-0000-0000-000000000000/restore", "/api/notifications", "/api/me/prefs", "/triage", "/triage/run", "/releases/plan", "/releases/e0000023", "/insights", "/watching", "/api/triage/snoozes", "/api/watches", "/api/releases/e0000023/scope-added?since=2026-10-01", "/settings", "/api/connection", "/api/tasks/completed", "/api/tasks/search?q=warm", "/api/task-projects", "/api/task-labels", "/api/task-sections", "/api/ai/settings", "/api/settings/close", "/api/settings/theme", "/api/settings/writes", "/api/settings/mode", "/api/outbox", "/api/sync-status",
  // What the issue panel, the watchlist and a task's panel ask for when they open. A request with the wrong method compiles the route all the same.
  "/api/issues/102", "/api/issues/102/relationships", "/api/issues/102/duplicates", "/api/issues/102/sub-issues", "/api/issues/102/ai", "/api/issues/102/ask", "/api/issues/102/comments",
  "/api/watches/changes", "/api/watches/seen", "/api/tasks/00000000-0000-0000-0000-000000000000/comments", "/api/me/list-prefs", "/api/settings/tabs",
  // Routes a page calls in the middle of a test (the `@` meeting suggestions, a
  // task's own routes). Cold, one compiles while the test waits, and holds up
  // the requests beside it: a task's save then outlasts the assertion (DP6).
  // A GET to a route with no GET answers 405; the route is compiled all the same.
  "/api/calendar", "/api/calendar/events?from=2026-01-01T00:00:00.000Z&to=2026-01-02T00:00:00.000Z", "/api/me/frequent", "/api/issues", "/api/issues/102/lookup", "/api/notifications/read",
  "/api/task-labels/warm", "/api/task-projects/warm", "/api/task-sections/warm", "/api/tasks/00000000-0000-0000-0000-000000000000/snooze", "/api/tasks/batch",
];

async function warm(base: string) {
  for (const r of ROUTES) {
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
