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

  test("D12: the global shortcut opens the Quick Add panel; Enter saves and hides it, Esc hides it and keeps the text", async () => {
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
      // While the panel has the keyboard the menu bar leaves its keys alone: on a
      // Mac an "a" typed in it ran Assign… and brought the main window up.
      const menuKeys = () => app.evaluate(({ Menu }) => ["issue.assign", "help.shortcuts", "undo", "back"].map((id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.accelerator ?? null));
      await expect.poll(menuKeys, { timeout: 30_000 }).toEqual([null, null, null, null]);
      await q.getByRole("combobox", { name: "Task" }).fill("Water the plants tomorrow high");
      await q.keyboard.press("Enter");
      // Hidden, not closed (design pass 2, §7.1): the next open is instant.
      const quickShown = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop()).map((w) => w.isVisible()));
      await expect.poll(quickShown, { timeout: 30_000 }).toEqual([false]);
      // Once it goes, the menu bar has its keys again.
      await expect.poll(menuKeys, { timeout: 30_000 }).toEqual(["A", "Shift+/", "CmdOrCtrl+Z", "CmdOrCtrl+["]);

      const tasks = (await api(win, "GET", "/api/tasks")).body.tasks as { title: string; dueDate: string | null; priority: number }[];
      const saved = tasks.find((t) => t.title === "Water the plants");
      expect(saved, "the task is saved with its parsed properties").toBeTruthy();
      expect(saved!.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(saved!.priority).toBe(2);

      // The same panel comes back, empty after an Add. Esc hides it without saving; nothing was written.
      await app.evaluate(({ app: a }) => a.emit("deska:quick-add"));
      await expect.poll(quickShown, { timeout: 30_000 }).toEqual([true]);
      await expect(q.getByRole("combobox", { name: "Task" })).toHaveValue("");
      await q.getByRole("combobox", { name: "Task" }).fill("Never saved");
      await q.keyboard.press("Escape");
      await expect.poll(quickShown, { timeout: 30_000 }).toEqual([false]);
      const after = (await api(win, "GET", "/api/tasks")).body.tasks as { title: string }[];
      expect(after.some((t) => t.title === "Never saved")).toBe(false);
      // Opened again within ten minutes, the text typed and not added is still there.
      await app.evaluate(({ app: a }) => a.emit("deska:quick-add"));
      await expect.poll(quickShown, { timeout: 30_000 }).toEqual([true]);
      await expect(q.getByRole("combobox", { name: "Task" })).toHaveValue("Never saved");
      await expect(q.locator("[data-footer-hint]")).toHaveText("Deska stays in the background");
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
      await app.evaluate(({ app: a }) => a.emit("second-instance", {}, [], ""));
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

  test("deska:// links: each form goes to its place, add only fills in Quick Add, and anything else is ignored", async () => {
    const { app, win, origin, logs } = await launch(userData, github);
    try {
      await connect(win, origin);
      const open = (url: string) => app.evaluate(({ app: a }, u) => void a.emit("open-url", { preventDefault() {} }, u), url);
      const taskCount = async () => ((await (await win.request.get(`${origin}/api/tasks`)).json()).tasks as unknown[]).length;
      const before = await taskCount();

      await open("deska://page/triage");
      await expect.poll(() => win.url(), { timeout: 30_000 }).toMatch(/\/triage$/);
      await open("deska://issue/101");
      await expect(win.getByRole("complementary", { name: "Issue #101" })).toBeVisible({ timeout: 30_000 });
      expect(win.url()).toMatch(/\/triage\?issue=101$/);

      // A task made here, then opened by its link.
      const id: string = (await (await win.request.post(`${origin}/api/tasks`, { data: { title: "Linked from a note" } })).json()).task.id;
      await open(`deska://task/${id}`);
      await expect.poll(() => win.url(), { timeout: 30_000 }).toContain(`task=${id}`);

      // Quick Add opens with the text typed in; the task list is as it was.
      const quick = app.waitForEvent("window");
      await open("deska://add?text=Call%20the%20bank%20tomorrow");
      const q = await quick;
      await q.waitForURL(/\/quick-add\?text=/, { timeout: 60_000 });
      await expect(q.getByRole("combobox", { name: "Task" })).toHaveValue("Call the bank tomorrow");
      expect(await taskCount()).toBe(before + 1);

      // Not one of the forms: nothing moves, and the log says a link was ignored (never the link itself).
      const at = win.url();
      for (const bad of ["deska://delete/101", "deska://page/api/tasks", "deska://issue/101/close", "https://example.com/"]) await open(bad);
      await expect.poll(() => logs().includes("ignored a link that is not a Deska link")).toBe(true);
      expect(logs()).not.toContain("deska://delete");
      expect(win.url()).toBe(at);
      expect(await taskCount()).toBe(before + 1);
    } finally {
      await app.close();
    }
  });

  test("Check for Updates… tells about a newer release and installs nothing; the automatic check is off", async () => {
    // GitHub's answer and the button pressed are handed in: the test makes no request and opens no browser.
    const release = { tag_name: "v99.0.0", name: "Deska 99.0.0", html_url: "https://github.com/gunzaj/deska/releases/tag/v99.0.0", body: "## New\n\n- A thing", draft: false, prerelease: false };
    const { app, win, origin, logs } = await launch(userData, github, { env: { DESKA_TEST_RELEASE: JSON.stringify(release), DESKA_TEST_UPDATE_ANSWER: "0" } });
    try {
      await connect(win, origin);
      // Off until turned on, and nothing was asked at launch.
      expect(await win.evaluate(() => window.deska!.desktop.get().then((s) => s.prefs.autoUpdateCheck))).toBe(false);
      expect(logs()).not.toContain("update check:");

      // The app menu's item is there, under About.
      expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("updates.check")?.label)).toBe("Check for Updates…");
      const answer = await win.evaluate(() => window.deska!.desktop.checkForUpdates!());
      expect(answer).toMatchObject({ kind: "available", release: { version: "99.0.0", notes: "New\n\n• A thing" } });
      // The sheet said so, and Download went to the release page: the log has the version, never the notes.
      await expect.poll(() => logs().includes("update check: Deska 99.0.0 is available")).toBe(true);
      expect(logs()).toContain("update check: opening https://github.com/gunzaj/deska/releases/tag/v99.0.0");
      expect(logs()).not.toContain("A thing");
      // Settings › Desktop keeps the answer on the page.
      await win.goto(`${origin}/settings/desktop`);
      await win.locator('[data-setting="desktop-updates"]').getByRole("button", { name: "Check for Updates…" }).click();
      await expect(win.locator("[data-update-status]")).toHaveText(/^Deska 99\.0\.0 is available\. You have /, { timeout: 30_000 });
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

      // App icon (1.1.2, DESIGN-PASS-2 §9): Settings shows all nine, Deska green selected; a pick sets the Dock icon at once.
      // The ⌃⌥K keystrokes above also open the ⌘K palette (⌃K), over the Settings dialog: Escape closes the palette and leaves Settings.
      const palette = first.win.getByLabel("Search commands and issues");
      if (await palette.count()) await palette.press("Escape");
      await expect(palette).toHaveCount(0);
      await expect(first.win.getByRole("dialog", { name: "Settings" })).toBeVisible();
      await expect(first.win.locator("[data-app-icon]")).toHaveCount(9);
      await expect(first.win.locator('[data-app-icon="deska"]')).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => first.win.locator('[data-app-icon="violet"] img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(128);
      await first.win.locator('[data-app-icon="violet"]').click();
      await expect(first.win.locator('[data-app-icon="violet"]')).toHaveAttribute("aria-pressed", "true");
     
      const refusedIcon = await first.win.evaluate(() => window.deska!.desktop.set({ appIcon: "../icon" as never }));
      expect(refusedIcon.error).toMatch(/app icon/);
      expect(refusedIcon.state.prefs.appIcon).toBe("violet");
      // The Mac's accent (D-02): the bridge hands it over as #rrggbb, and a new install follows it.
      expect(await first.win.evaluate(() => window.deska!.accent!.get())).toMatch(/^#[0-9a-f]{6}$/);
      await expect(first.win.locator("html")).toHaveAttribute("data-color-theme", "mac");
    } finally {
      await first.app.close();
    }
    // The prefs file keeps no secret and is read again on the next launch.
    expect(JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8"))).toEqual({ shortcut: "Control+Alt+K", notifications: true, launchAtLogin: false, dockBadge: false, backupFolder: "", githubAuthSource: "token", appIcon: "violet", menuBarIcon: false, autoUpdateCheck: false });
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

      // The buttons: Complete finishes A and marks its notification read; Snooze 1 Hour and Tomorrow add a reminder to B.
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

      // ⌘W on the last tab: the page asks main to hide the window. Hidden again, the same page.
      await win.evaluate(() => window.deska!.hideWindow!());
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

  test("⌘, opens Settings as a dialog in the main window; chosen again it is the same dialog", async () => {
    const { app, win, origin } = await launch(userData, github);
    try {
      await connect(win, origin);
      const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);
      const before = await windows();
      const dialog = win.getByRole("dialog", { name: "Settings" });
      await expect(dialog).toHaveCount(0);
      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("settings.open")!.click());
      await expect(dialog).toBeVisible({ timeout: 60_000 });
      await expect(dialog.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Desktop" })).toBeVisible();
      // No window of its own, and the main window stayed on its page.
      expect(await windows()).toBe(before);
      expect(new URL(win.url()).pathname).not.toMatch(/^\/settings/);
      await expect(win.locator("[data-app-sidebar]")).toBeVisible();

      await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("settings.open")!.click());
      await expect(dialog).toHaveCount(1);

      // Escape closes it.
      await win.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    } finally {
      await app.close();
    }
  });

  test("the menu bar icon is off until it is turned on in Settings", async () => {
    const { app, win, origin, logs } = await launch(userData, github);
    try {
      await connect(win, origin);
      expect(logs()).not.toContain("menu bar icon shown");
      const r = await win.evaluate(() => window.deska!.desktop.set({ menuBarIcon: true }));
      expect(r.state.prefs.menuBarIcon).toBe(true);
      await expect.poll(logs, { timeout: 15_000 }).toContain("menu bar icon shown");
      expect(JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8")).menuBarIcon).toBe(true);
      await win.evaluate(() => window.deska!.desktop.set({ menuBarIcon: false }));
      expect(JSON.parse(readFileSync(path.join(userData, "desktop-prefs.json"), "utf8")).menuBarIcon).toBe(false);
    } finally {
      await app.close();
    }
  });

  test("a window whose page crashed says Deska stopped unexpectedly; Restart Deska reloads it", async () => {
    // The sheet is answered for the test: macOS would wait for a click.
    const { app, win, origin, logs } = await launch(userData, github, { env: { DESKA_TEST_CRASH_ANSWER: "restart" } });
    try {
      await connect(win, origin);
      await win.goto(`${origin}/tasks/today`);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isAlwaysOnTop())!.webContents.forcefullyCrashRenderer());
      await expect.poll(logs, { timeout: 30_000 }).toContain("crash sheet shown: window");
      expect(logs()).toContain("the window's page stopped (");
      // Reloaded: the same page, working again. Asked through main: Playwright's handle on a page that crashed stays dead.
      const inPage = (js: string) => app.evaluate(({ BrowserWindow }, code) => BrowserWindow.getAllWindows().find((w) => !w.isAlwaysOnTop())!.webContents.executeJavaScript(code), js);
      await expect.poll(() => inPage(`!!document.querySelector('nav[aria-label="Main"]')`).catch(() => false), { timeout: 60_000 }).toBe(true);
      expect(await inPage("location.href")).toBe(`${origin}/tasks/today`);
      expect(await inPage(`fetch("/api/tasks").then((r) => r.status)`)).toBe(200);
    } finally {
      await app.close();
    }
  });

  test("the local server stopping shows the same sheet, with the exit code in the log only", async () => {
    const { app, win, origin, logs } = await launch(userData, github, { env: { DESKA_TEST_CRASH_ANSWER: "quit" } });
    await connect(win, origin);
    const closed = app.waitForEvent("close", { timeout: 60_000 });
    // The server is the app's one utility process.
    await app.evaluate(({ app: a }) => {
      const server = a.getAppMetrics().find((m) => m.type === "Utility" && (m.serviceName === "Deska server" || m.name === "Deska server"));
      if (!server) throw new Error("no server process");
      process.kill(server.pid, "SIGKILL");
    });
    await closed;
    expect(logs()).toContain("the local server stopped unexpectedly (exit code");
    expect(logs()).toContain("crash sheet shown: server");
  });

  test("recent issues, the last Home tab and a hidden sidebar survive a relaunch", async () => {
    const first = await launch(userData, github);
    try {
      await connect(first.win, first.origin);
      const saved = first.win.waitForResponse((r) => r.url().endsWith("/api/settings/ui-state") && r.request().method() === "POST", { timeout: 30_000 });
      await first.win.getByText("Bug: crash on start").click();
      expect((await saved).status()).toBe(200);
      const hidden = first.win.waitForResponse((r) => r.url().endsWith("/api/settings/ui-state") && r.request().postData()?.includes("sidebarHidden") === true, { timeout: 30_000 });
      await first.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("sidebar.toggle")!.click());
      expect((await hidden).status()).toBe(200);
    } finally {
      await first.app.close();
    }

    const second = await launch(userData, github);
    try {
      // A new origin: localStorage is empty, the settings are not.
      expect(second.origin).not.toBe(first.origin);
      await second.win.goto(`${second.origin}/issues`);
      await expect(second.win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      await expect(second.win.locator("[data-app-sidebar]")).toBeHidden();
      // ⌘K with nothing typed lists what was opened last.
      await second.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("palette.open")!.click());
      const palette = second.win.getByRole("dialog", { name: "Command Palette" });
      await expect(palette).toBeVisible();
      await expect(palette.getByText("Recent issues")).toBeVisible();
      await expect(palette.getByRole("option", { name: /Bug: crash on start/ }).first()).toBeVisible();
    } finally {
      await second.app.close();
    }
  });

  test("the sidebar as a rail: the menu says Expand Sidebar, the traffic lights fit inside it, and a relaunch draws it so", async () => {
    const first = await launch(userData, github);
    try {
      await connect(first.win, first.origin);
      const saved = first.win.waitForResponse((r) => r.url().endsWith("/api/settings/ui-state") && r.request().postData()?.includes("sidebarCollapsed") === true, { timeout: 30_000 });
      await first.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("sidebar.collapse")!.click());
      expect((await saved).status()).toBe(200);
      const sidebar = first.win.locator("[data-app-sidebar]");
      await expect(sidebar).toHaveAttribute("data-sidebar-size", "rail");
      // The traffic lights start 18 px in and are 52 px wide (desktop/window-chrome.ts).
      expect((await sidebar.boundingBox())!.width).toBeGreaterThanOrEqual(18 + 52);
      await expect.poll(() => first.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("sidebar.collapse")!.label)).toBe("Expand Sidebar");
    } finally {
      await first.app.close();
    }

    const second = await launch(userData, github);
    try {
      await second.win.goto(`${second.origin}/issues`);
      await expect(second.win.getByText("Bug: crash on start")).toBeVisible({ timeout: 60_000 });
      await expect(second.win.locator("[data-app-sidebar]")).toHaveAttribute("data-sidebar-size", "rail");
    } finally {
      await second.app.close();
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
      await expect(session.win.getByRole("link", { name: "All Issues" })).toHaveCount(0);
      await expect(session.win.locator("[data-connection-state]")).toHaveCount(0);
      // Tasks are saved without a token (no 401).
      const created = await session.win.evaluate(() =>
        fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Buy milk" }) }).then((r) => r.status),
      );
      expect(created).toBeLessThan(300);
      // No GitHub-only controls in tasks-only mode (FIX-SPEC T-13): quick add's
      // `#1234` hint, the panel's Link issue and a project's Pull in from GitHub.
      const { win } = session;
      await win.getByRole("button", { name: "New Task" }).first().click();
      const compose = win.getByRole("dialog", { name: "New Task" });
      await expect(compose.getByText("+label")).toBeVisible();
      await expect(compose.getByText("#1234")).toHaveCount(0);
      await expect(compose.getByRole("button", { name: "Link Issue" })).toHaveCount(0);
      await compose.getByRole("combobox", { name: "Task" }).fill("Call the plumber");
      await compose.getByRole("button", { name: "Create Task" }).click();
      const panel = win.getByRole("complementary", { name: "Task" });
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(panel.getByRole("button", { name: "Link Issue" })).toHaveCount(0);
      const project = await win.evaluate(() =>
        fetch("/api/task-projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Home" }) }).then((r) => r.json() as Promise<{ id: string }>),
      );
      await win.goto(`${session.origin}/tasks/p/${project.id}`);
      await expect(win.getByRole("button", { name: "Add Section" })).toBeVisible({ timeout: 30_000 });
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
      // The New menu makes no issue here.
      await session.win.locator("[data-new-menu-button]").click();
      await expect(session.win.locator('[data-new-item="task"]')).toBeVisible();
      await expect(session.win.locator('[data-new-item="issue"]')).toHaveCount(0);
      await session.win.keyboard.press("Escape");
      // The sidebar: Home and the Tasks section; no issue lists and no GitHub section.
      const nav = session.win.getByRole("navigation", { name: "Main" });
      // (The test also has a task project called "Home": the first link is the page.)
      await expect(nav.getByRole("link", { name: "Home", exact: true }).first()).toHaveAttribute("href", "/home");
      for (const name of ["Triage", "My Issues", "Watching"]) await expect(nav.getByRole("link", { name })).toHaveCount(0);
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
      await expect(session.win.getByRole("link", { name: "All Issues" })).toBeVisible({ timeout: 120_000 });
      expect(await session.win.evaluate(() => fetch("/api/settings/mode").then((r) => r.json()))).toEqual({ tasksOnly: false });
    } finally {
      await session.app.close();
    }
  });
});
