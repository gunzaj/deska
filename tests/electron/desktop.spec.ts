// The desktop-only behaviour (D12, SPEC §2.3): the global shortcut and the
// floating quick add, the second instance, links from the small window, the
// preferences that outlive a relaunch, the Dock badge, native reminders and
// keeping Deska running when its window closes. The harness is shared with
// smoke.spec.ts.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { chooseProject, connect, launch, mockGitHub, TOKEN, type MockGitHub } from "./harness";

test.describe("desktop app", () => {
  let userData: string;
  let github: MockGitHub;

  test.beforeEach(async () => {
    userData = mkdtempSync(path.join(os.tmpdir(), "deska-smoke-"));
    github = await mockGitHub();
  });
  test.afterEach(async () => {
    await github.close();
    rmSync(userData, { recursive: true, force: true });
  });

  /** A call to the local API from the app window. */
  const api = (page: Page, method: string, url: string, body?: unknown) =>
    page.evaluate(
      async ([m, u, b]) => {
        const r = await fetch(u as string, { method: m as string, headers: { "content-type": "application/json" }, body: b === undefined ? undefined : JSON.stringify(b) });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [method, url, body] as const,
    );

  /**
   * Closes the main window as the red button does. It is hidden, not destroyed
   * (design pass 2, §5.1), so the app keeps a window and Playwright's driver
   * keeps the process: tabs, scroll and panels are there when it comes back.
   */
  const closeMainWindow = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isAlwaysOnTop()).forEach((w) => w.close()));
  /** The main window: its page's id and whether it is on screen. */
  const mainWindows = (app: ElectronApplication) =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isAlwaysOnTop()).map((w) => ({ contents: w.webContents.id, visible: w.isVisible() })));

  test("D12: the global shortcut opens the floating quick add; Enter saves and closes, Esc closes", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      expect(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("Control+Alt+Space"))).toBe(true);
      // The shortcut's own callback, without the keyboard.
      const quick = app.waitForEvent("window");
      await app.evaluate(({ app: a }) => a.emit("deska:quick-add"));
      const q = await quick;
      await q.waitForURL(/\/quick-add$/, { timeout: 60_000 });
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop()).length)).toBe(1);
      await q.getByRole("combobox", { name: "Task" }).fill("Water the plants tomorrow high");
      await q.keyboard.press("Enter");
      await q.waitForEvent("close", { timeout: 30_000 });

      const tasks = (await api(win, "GET", "/api/tasks")).body.tasks as { title: string; dueDate: string | null; priority: number }[];
      const saved = tasks.find((t) => t.title === "Water the plants");
      expect(saved, "the task is saved with its parsed properties").toBeTruthy();
      expect(saved!.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(saved!.priority).toBe(2);

      // Esc closes without saving; nothing was written.
      const again = app.waitForEvent("window");
      await app.evaluate(({ app: a }) => a.emit("deska:quick-add"));
      const q2 = await again;
      await q2.waitForURL(/\/quick-add$/, { timeout: 60_000 });
      await q2.getByRole("combobox", { name: "Task" }).fill("Never saved");
      // Escape closes the window under the key press itself, so the press may report a closed page.
      await Promise.all([q2.waitForEvent("close", { timeout: 30_000 }), q2.keyboard.press("Escape").catch(() => undefined)]);
      const after = (await api(win, "GET", "/api/tasks")).body.tasks as { title: string }[];
      expect(after.some((t) => t.title === "Never saved")).toBe(false);
      // It opened over the app and never gave the window a second origin.
      expect(win.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
    } finally {
      await app.close();
    }
  });

  test("D12: launching Deska again with the window closed brings it back (second-instance)", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const [before] = await mainWindows(app);
      await closeMainWindow(app);
      await expect.poll(() => mainWindows(app), { timeout: 15_000 }).toEqual([{ contents: before!.contents, visible: false }]);
      // What macOS sends when the app is launched a second time.
      await app.evaluate(({ app: a }) => a.emit("second-instance"));
      await expect.poll(() => mainWindows(app), { timeout: 15_000 }).toEqual([{ contents: before!.contents, visible: true }]);
      expect((await api(win, "GET", "/api/tasks")).status).toBe(200);
    } finally {
      await app.close();
    }
  });

  test("D12: an app link opened from the quick add goes to the main window, not the small one", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const quick = app.waitForEvent("window");
      await app.evaluate(({ app: a }) => a.emit("deska:quick-add"));
      const q = await quick;
      await q.waitForURL(/\/quick-add$/, { timeout: 60_000 });
      // The quick add is a small floating window; the whole app must not load into it.
      await q.evaluate(() => window.open("/tasks"));
      await expect.poll(() => win.url(), { timeout: 30_000 }).toContain("/tasks");
      expect(q.url()).toMatch(/\/quick-add$/);
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop()).length)).toBe(1);
    } finally {
      await app.close();
    }
  });

  test("D12: Settings → Desktop changes the shortcut (and keeps the old one when the new is refused), the badge and survives a relaunch", async () => {
    const first = await launch(userData, github);
    try {
      await connect(first.win, first.origin);
      await first.win.goto(`${first.origin}/settings/desktop`);
      await expect(first.win.getByRole("heading", { name: "Desktop" })).toBeVisible({ timeout: 60_000 });
      await expect(first.win.getByTestId("shortcut-capture")).toHaveText("⌃⌥Space");
      // Capture a new one with the keyboard.
      await first.win.getByTestId("shortcut-capture").click();
      await first.win.keyboard.press("Control+Alt+K");
      await expect(first.win.getByTestId("shortcut-capture")).toHaveText("⌃⌥K", { timeout: 15_000 });
      const registered = (acc: string) => first.app.evaluate(({ globalShortcut }, a) => globalShortcut.isRegistered(a), acc);
      expect(await registered("Control+Alt+K")).toBe(true);
      expect(await registered("Control+Alt+Space")).toBe(false);

      // A refused shortcut is reported and the working one stays.
      const refused = await first.win.evaluate(() => window.deska!.desktop.set({ shortcut: "A" }));
      expect(refused.error).toMatch(/shortcut/);
      expect(refused.state.prefs.shortcut).toBe("Control+Alt+K");
      expect(await registered("Control+Alt+K")).toBe(true);

      await first.win.evaluate(() => window.deska!.desktop.set({ dockBadge: false }));

      // App icon (1.1.2): Settings shows all eight, Coral selected; a pick sets the Dock icon at once.
      // The ⌃⌥K keystrokes above also open the ⌘K palette (⌃K): close it by its backdrop.
      if (await first.win.locator(".bg-underlay").count()) await first.win.locator(".bg-underlay").click({ position: { x: 5, y: 5 } });
      await expect(first.win.locator(".bg-underlay")).toHaveCount(0);
      await expect(first.win.locator("[data-app-icon]")).toHaveCount(8);
      await expect(first.win.locator('[data-app-icon="coral"]')).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => first.win.locator('[data-app-icon="violet"] img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(128);
      await first.win.locator('[data-app-icon="violet"]').click();
      await expect(first.win.locator('[data-app-icon="violet"]')).toHaveAttribute("aria-pressed", "true");
     
      const refusedIcon = await first.win.evaluate(() => window.deska!.desktop.set({ appIcon: "../icon" as never }));
      expect(refusedIcon.error).toMatch(/app icon/);
      expect(refusedIcon.state.prefs.appIcon).toBe("violet");
    } finally {
      await first.app.close();
    }
    // The prefs file keeps no secret and is read again on the next launch.
    expect(JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8"))).toEqual({ shortcut: "Control+Alt+K", notifications: true, launchAtLogin: false, dockBadge: false, backupFolder: "", githubAuthSource: "token", appIcon: "violet" });
    const second = await launch(userData, github);
    try {
      expect(await second.app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("Control+Alt+K"))).toBe(true);
      expect(await second.win.evaluate(() => window.deska!.desktop.get().then((s) => s.prefs.dockBadge))).toBe(false);
      expect(await second.win.evaluate(() => window.deska!.desktop.get().then((s) => s.prefs.appIcon))).toBe("violet");
    } finally {
      await second.app.close();
    }
  });

  test("D12: the Dock badge matches Today (overdue + due today) and clears when tasks are done", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const badge = () => app.evaluate(({ app: a }) => a.dock?.getBadge() ?? "");
      const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
      await api(win, "POST", "/api/tasks", { title: "Overdue", dueDate: day(-3) });
      const today = await api(win, "POST", "/api/tasks", { title: "Due today", dueDate: day(0) });
      await api(win, "POST", "/api/tasks", { title: "Next week", dueDate: day(7) });
      await expect.poll(badge, { timeout: 30_000 }).toBe("2");
      await api(win, "PATCH", `/api/tasks/${today.body.task.id}`, { completed: true });
      await expect.poll(badge, { timeout: 30_000 }).toBe("1");
      // Off: no badge, whatever the count.
      await win.evaluate(() => window.deska!.desktop.set({ dockBadge: false }));
      await expect.poll(badge, { timeout: 15_000 }).toBe("");
    } finally {
      await app.close();
    }
  });

  test("D12: a reminder becomes a native notification from the server's own timer; Complete and Snooze work; with notifications off the bell still has it", async () => {
    const { app, win, origin, logs } = await launch(userData, github);
    try {
      await connect(win, origin);
      const soon = () => new Date(Date.now() + 3_000).toISOString();
      const a = await api(win, "POST", "/api/tasks", { title: "Reminder A", reminders: [{ kind: "absolute", at: soon() }] });
      const b = await api(win, "POST", "/api/tasks", { title: "Reminder B", reminders: [{ kind: "absolute", at: soon() }] });
      // Whoever fires it first (the page's poll or the server's 30 s timer), main shows it once; the
      // timer alone is covered in tests/tasks/desktop-reminders.test.ts (no page polling at all).
      const started = Date.now();
      for (const t of [a, b]) {
        await expect.poll(() => logs().includes(`reminder notification shown for task ${t.body.task.id}`), { timeout: 60_000, intervals: [1_000] }).toBe(true);
      }
      expect(Date.now() - started).toBeLessThan(60_000);
      expect(logs()).not.toContain("Reminder A"); // titles never reach the log

      const page = win;
      const notes = (await api(page, "GET", "/api/notifications")).body as { list: { id: string; taskId: string }[]; unread: number };
      const forA = notes.list.find((n) => n.taskId === a.body.task.id)!;
      const forB = notes.list.find((n) => n.taskId === b.body.task.id)!;
      expect(forA && forB).toBeTruthy();

      // The buttons: Complete finishes A and marks its notification read; Snooze 1 h and Tomorrow add a reminder to B.
      await app.evaluate(({ app: x }, args) => x.emit("deska:reminder-action", args.item, "complete"), { item: { notificationId: forA.id, taskId: a.body.task.id, title: "Reminder A" } });
      await expect
        .poll(async () => ((await api(page, "GET", `/api/tasks/${a.body.task.id}`)).body.task as { completedAt: string | null }).completedAt, { timeout: 15_000 })
        .not.toBeNull();
      await app.evaluate(({ app: x }, args) => x.emit("deska:reminder-action", args.item, "snooze1h"), { item: { notificationId: forB.id, taskId: b.body.task.id, title: "Reminder B" } });
      await expect
        .poll(async () => ((await api(page, "GET", `/api/tasks/${b.body.task.id}`)).body.task as { reminders: { at: string }[] }).reminders.map((r) => Date.parse(r.at) - Date.now()).filter((ms) => ms > 55 * 60_000 && ms <= 61 * 60_000).length, { timeout: 15_000 })
        .toBe(1);
      await expect.poll(async () => ((await api(page, "GET", "/api/notifications")).body as { list: { id: string; readAt: string | null }[] }).list.filter((n) => n.id === forA.id || n.id === forB.id).every((n) => n.readAt), { timeout: 15_000 }).toBe(true);

      // Notifications off: the reminder still reaches the bell, but no banner is shown.
      await page.evaluate(() => window.deska!.desktop.set({ notifications: false }));
      const c = await api(page, "POST", "/api/tasks", { title: "Reminder C", reminders: [{ kind: "absolute", at: soon() }] });
      await expect
        .poll(async () => ((await api(page, "GET", "/api/notifications")).body as { list: { taskId: string }[] }).list.some((n) => n.taskId === c.body.task.id), { timeout: 60_000, intervals: [1_000] })
        .toBe(true);
      expect(logs()).not.toContain(`reminder notification shown for task ${c.body.task.id}`);
    } finally {
      await app.close();
    }
  });

  test("closing the window hides it and keeps Deska running; the Dock click and ⌘0 bring the same window back as it was", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      // Something to find again: a second tab, on Today.
      await win.goto(`${origin}/tasks/today`);
      const [before] = await mainWindows(app);
      await closeMainWindow(app);
      await expect.poll(() => mainWindows(app), { timeout: 15_000 }).toEqual([{ contents: before!.contents, visible: false }]);
      // The server is still answering, and the page was not thrown away.
      expect((await api(win, "GET", "/api/tasks")).status).toBe(200);

      // A Dock click.
      await app.evaluate(({ app: a }) => a.emit("activate"));
      await expect.poll(() => mainWindows(app), { timeout: 15_000 }).toEqual([{ contents: before!.contents, visible: true }]);
      expect(win.url()).toBe(`${origin}/tasks/today`);

      // ⌘W on the last tab is the page's window.close(): hidden again, the same page.
      await win.evaluate(() => window.close());
      await expect.poll(() => mainWindows(app), { timeout: 15_000 }).toEqual([{ contents: before!.contents, visible: false }]);
      // Window › Deska (⌘0).
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("show-window")!.click());
      await expect.poll(() => mainWindows(app), { timeout: 15_000 }).toEqual([{ contents: before!.contents, visible: true }]);
    } finally {
      await app.close();
    }
  });

  test("the window says when it is not the key window, and the page greys its selection", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const emit = (event: "blur" | "focus") => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows().find((w) => !w.isAlwaysOnTop())!.emit(name), event);
      await emit("blur");
      await expect(win.locator("html")).toHaveAttribute("data-window-active", "false");
      await emit("focus");
      await expect(win.locator("html")).toHaveAttribute("data-window-active", "true");
    } finally {
      await app.close();
    }
  });

  test("the menu bar has every menu, follows what is focused, and a menu item runs in the page", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const menu = <T>(read: string) => app.evaluate(({ Menu }, body) => new Function("menu", `return ${body}`)(Menu.getApplicationMenu()) as T, read);
      expect(await menu<string[]>("menu.items.map((i) => i.label)")).toEqual(["Deska", "File", "Edit", "View", "Go", "Issue", "Task", "Window", "Help"]);
      // A packaged build has no Reload; this is a staged dev build, so only the role list is checked in the unit test.
      await win.goto(`${origin}/issues`);
      await expect(win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      // Nothing focused: the Issue menu is greyed.
      await expect.poll(() => menu<boolean>('menu.getMenuItemById("issue.open").enabled')).toBe(false);
      await win.locator("body").press("j");
      await expect.poll(() => menu<boolean>('menu.getMenuItemById("issue.open").enabled')).toBe(true);
      // This build never writes to GitHub: the write items stay greyed.
      expect(await menu<boolean>('menu.getMenuItemById("issue.assign").enabled')).toBe(false);

      // Go › Today runs in the page.
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("go:today")!.click());
      await win.waitForURL(`${origin}/tasks/today`, { timeout: 30_000 });
    } finally {
      await app.close();
    }
  });

  test("tasks only: skipping GitHub opens the tasks app, tasks work with no token, it survives a restart, and connecting later switches it off", async () => {
    // No seed, no env target, no token: a first launch that never connects GitHub.
    let session = await launch(userData, github, { seed: "", envTarget: false });
    try {
      await session.win.waitForURL(`${session.origin}/onboarding`);
      await session.win.locator("[data-skip-github]").click();
      await session.win.waitForURL(`${session.origin}/tasks`, { timeout: 60_000 });
      // No GitHub screens in the way: no issue links, a way back to GitHub, no connection banner.
      await expect(session.win.getByRole("link", { name: "Connect GitHub" })).toBeVisible({ timeout: 60_000 });
      await expect(session.win.getByRole("link", { name: "All issues" })).toHaveCount(0);
      await expect(session.win.locator("[data-connection-state]")).toHaveCount(0);
      // Tasks are saved without a token (no 401).
      const created = await session.win.evaluate(() =>
        fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Buy milk" }) }).then((r) => r.status),
      );
      expect(created).toBeLessThan(300);
      // No GitHub-only controls in tasks-only mode (FIX-SPEC T-13): quick add's
      // `#1234` hint, the panel's Link issue and a project's Pull in from GitHub.
      const { win } = session;
      await win.getByRole("button", { name: "New task" }).first().click();
      const compose = win.getByRole("dialog", { name: "New task" });
      await expect(compose.getByText("+label")).toBeVisible();
      await expect(compose.getByText("#1234")).toHaveCount(0);
      await expect(compose.getByRole("button", { name: "Link issue" })).toHaveCount(0);
      await compose.getByRole("combobox", { name: "Task" }).fill("Call the plumber");
      await compose.getByRole("button", { name: "Add task" }).click();
      const panel = win.getByRole("complementary", { name: "Task" });
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(panel.getByRole("button", { name: "Link issue" })).toHaveCount(0);
      const project = await win.evaluate(() =>
        fetch("/api/task-projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Home" }) }).then((r) => r.json() as Promise<{ id: string }>),
      );
      await win.goto(`${session.origin}/tasks/p/${project.id}`);
      await expect(win.getByRole("button", { name: "Add section" })).toBeVisible({ timeout: 30_000 });
      await expect(win.getByRole("button", { name: "Pull in from GitHub" })).toHaveCount(0);
      // Nothing went to GitHub.
      expect(github.requests).toHaveLength(0);
    } finally {
      await session.app.close();
    }

    // The choice is remembered: the next launch opens the app, not onboarding.
    session = await launch(userData, github, { seed: "", envTarget: false });
    try {
      // "/" opens Home in tasks-only mode too (HOME-SPEC H-A), with only the task parts.
      await session.win.goto(`${session.origin}/`);
      await session.win.waitForURL(`${session.origin}/home`, { timeout: 60_000 });
      // No task yet, and no issues in this mode: the summary line is the date and "Nothing due today".
      await expect(session.win.locator("[data-home-summary-nothing]")).toHaveText("Nothing due today", { timeout: 60_000 });
      await expect(session.win.locator("[data-home-count]")).toHaveCount(0);
      await expect(session.win.locator("[data-home-panel]")).toHaveCount(2);
      await expect(session.win.locator('[data-home-panel="work"]')).toBeVisible();
      // CALENDAR-SPEC §3.6: the Calendar panel works in tasks-only mode too.
      await expect(session.win.locator('[data-home-panel="calendar"]')).toBeVisible();
      await expect(session.win.getByRole("tab")).toHaveText([/^Today/, /^Upcoming/]);
      await expect(session.win.locator("[data-home-create-issue]")).toHaveCount(0);
      // The sidebar: Home and the Tasks section; no issue lists and no GitHub section.
      const nav = session.win.getByRole("navigation", { name: "Main" });
      // (The test also has a task project called "Home": the first link is the page.)
      await expect(nav.getByRole("link", { name: "Home", exact: true }).first()).toHaveAttribute("href", "/home");
      for (const name of ["Triage", "My issues", "Watching"]) await expect(nav.getByRole("link", { name })).toHaveCount(0);
      await expect(nav.locator('[data-sidebar-section="Tasks"]')).toBeVisible();
      await expect(nav.locator('[data-sidebar-section="GitHub"]')).toHaveCount(0);
      const titles = await session.win.evaluate(() => fetch("/api/tasks").then((r) => r.json()).then((b: { tasks: { title: string }[] }) => b.tasks.map((t) => t.title)));
      expect(titles).toContain("Buy milk");

      // Connecting GitHub from the sidebar ends tasks-only mode.
      await session.win.getByRole("link", { name: "Connect GitHub" }).click();
      await expect(session.win.getByRole("heading", { name: "Connect GitHub" })).toBeVisible({ timeout: 60_000 });
      await session.win.getByLabel("Personal access token").fill(TOKEN);
      await session.win.getByRole("button", { name: "Connect" }).click();
      await expect(session.win.getByText("Connected as")).toContainText("@alice", { timeout: 30_000 });
      await session.win.getByRole("button", { name: "Continue" }).click();
      await chooseProject(session.win, session.origin, "Widgets Roadmap");
      await expect(session.win.getByRole("link", { name: "All issues" })).toBeVisible({ timeout: 120_000 });
      expect(await session.win.evaluate(() => fetch("/api/settings/mode").then((r) => r.json()))).toEqual({ tasksOnly: false });
    } finally {
      await session.app.close();
    }
  });
});
