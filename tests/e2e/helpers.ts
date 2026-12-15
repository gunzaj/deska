// Shared e2e helpers for the write-back specs. The e2e servers run with
// writes off; these turn them on in the payload the browser gets and answer
// the edit route in the test, so nothing is ever sent to GitHub.
import { expect, type APIRequestContext, type Browser, type BrowserContextOptions, type Locator, type Page, type Route } from "@playwright/test";
import { DEFAULT_AI_SETTINGS } from "../../lib/ai/types";

/**
 * A browser context signed in as `login` (the test-only identity).
 *
 * Its `close()` first drops every route handler, ignoring the ones still
 * running (issue #6): a handler busy in `route.fetch` when the context closes
 * would otherwise reject after the test ended, and Playwright reports that
 * error against whichever test runs next.
 */
export async function as(browser: Browser, login = "alice", options: BrowserContextOptions = {}) {
  const context = await browser.newContext({ ...options, extraHTTPHeaders: { ...options.extraHTTPHeaders, "x-e2e-login": login } });
  const close = context.close.bind(context);
  context.close = async (opts) => {
    await Promise.all([context.unrouteAll({ behavior: "ignoreErrors" }), ...context.pages().map((p) => p.unrouteAll({ behavior: "ignoreErrors" }))]).catch(() => {});
    return close(opts);
  };
  return { context, page: await context.newPage() };
}

/** Other specs' overdue tasks can fill all eight Home slots on a reused
 * server. Isolate the browser's list, keeping real task edits and Undo. */
export async function showOnlyTask(page: Page, id: string) {
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const list = await response.json();
    await route.fulfill({ response, json: { ...list, tasks: list.tasks.filter((t: { id: string }) => t.id === id) } });
  });
}

/**
 * Type into the Task field of the quick-add window (/quick-add).
 *
 * The page is server-rendered, and React empties a field that was filled
 * before it hydrated: the form then holds no title, "Create Task" and the AI
 * button stay disabled, and Enter does nothing. The AI button is enabled once
 * the form holds the text, so fill until it is.
 */
export async function fillQuickAdd(page: Page, text: string) {
  const input = page.getByRole("combobox", { name: "Task" });
  await expect(async () => {
    await input.fill(text);
    await expect(page.locator("[data-ai-assist]")).toBeEnabled({ timeout: 1_000 });
  }).toPass();
  return input;
}

/**
 * Choose from the window's New menu (DESIGN-PASS-2 §9): "task", "issue",
 * "ramble", "project", "label", "task-view" or "view". Retried until the menu
 * is open: a click before the page hydrated opens nothing.
 */
export async function newMenu(page: Page, item: "task" | "issue" | "ramble" | "project" | "label" | "task-view" | "view") {
  const entry = page.locator(`[data-new-item="${item}"]`);
  await expect(async () => {
    if (!(await entry.isVisible())) await page.locator("[data-new-menu-button]").click();
    await expect(entry).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await entry.click();
}

/** Open Customize Sidebar…, as View › Customize Sidebar… and the command palette do. */
export async function customizeSidebar(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Customize Sidebar" });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:customize-sidebar")));
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return dialog;
}

/** Writes on in /api/data, optionally with `extraIssues` synthetic open issues. */
export async function writesOn(page: Page, opts: { extraIssues?: number } = {}) {
  await page.route("**/api/data", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const res = await route.fetch({ headers });
    const json = await res.json();
    json.meta.writeMode = true;
    json.meta.closeBlocked = null;
    for (let n = 1; n <= (opts.extraIssues ?? 0); n++) {
      json.issues.push({ id: `I_syn${n}`, n: 1000 + n, t: `Synthetic issue ${n}`, o: 1, au: "alice", c: "2026-09-01T00:00:00Z", u: "2026-09-01T00:00:00Z" });
    }
    await route.fulfill({ response: res, json, headers: { ...res.headers(), etag: "" } });
  });
}

export type Sent = { field: string; base?: unknown; next: unknown };

/** Answer edits with `reply(body, n)`; returns everything sent. */
export async function editRoute(page: Page, reply: (body: Sent, n: number) => { status: number; json: unknown } | Promise<{ status: number; json: unknown }>): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.route("**/api/issues/*/edit", async (route: Route) => {
    const body = route.request().postDataJSON() as Sent;
    sent.push(body);
    const r = await reply(body, sent.length);
    await route.fulfill({ status: r.status, contentType: "application/json", json: r.json });
  });
  return sent;
}

export const done = (body: Sent) => ({ status: 200, json: { entry: { id: "e", status: "done", error: null, next: body.next } } });

/**
 * Put the server-wide settings the specs change back to their defaults: the
 * time zone, "My default", the start page and the Home layout (prefs), AI
 * settings and the theme. The e2e
 * servers are shared by every spec, so a spec that changes one of these runs
 * this before and after each test; a test that fails halfway then can't leave
 * its setting behind for the next spec (issue #6).
 */
export async function resetSharedSettings(request: APIRequestContext) {
  const headers = { "x-e2e-login": "alice" };
  const results = await Promise.all([
    request.patch("/api/me/prefs", { headers, data: { tz: null, defaultTeam: null, startPage: null, home: null } }),
    request.post("/api/ai/settings", { headers, data: DEFAULT_AI_SETTINGS }),
    request.post("/api/settings/theme", { headers, data: { theme: "system", colorTheme: "default", macAccent: null } }),
    // The built-in lists' saved filters and display options (SPEC §4.2).
    request.delete("/api/me/list-prefs", { headers }),
  ]);
  for (const r of results) if (!r.ok()) throw new Error(`resetSharedSettings: ${r.url()} answered ${r.status()}`);
}

/**
 * Set a task's due date the way it is typed: the Date button in `root` (a
 * form or the task panel), the scheduler's "Type a date" box, Enter. The text
 * may carry a time and a repeat rule ("2030-01-15 9:30", "every weekday").
 */
export async function typeDue(page: Page, root: Page | Locator, text: string) {
  await root.getByRole("button", { name: /^(Set Due Date|Due date:)/ }).click();
  const schedule = page.getByRole("dialog", { name: "Schedule" });
  await schedule.getByLabel("Type a date").fill(text);
  await schedule.getByLabel("Type a date").press("Enter");
  await expect(schedule).toHaveCount(0);
}
