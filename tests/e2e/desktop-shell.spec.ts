import { expect, test, type Page } from "@playwright/test";
import { as, fillQuickAdd } from "./helpers";

// DESIGN-PASS-2 §7 (DP4): what the desktop app's windows show, checked in a
// browser with the preload bridge stood in for. The windows themselves (the
// panel, the menu bar icon) are in tests/electron.

type Call = { name: string; arg?: unknown };

/** The bridge's navigation half: main asking this window to go to a page. */
async function fakeBridge(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __navigate?: (to: string) => void };
    w.deska = {
      onNavigate: (listener: (to: string) => void) => {
        w.__navigate = listener;
        return () => {};
      },
    };
  });
  return {
    navigate: (to: string) => page.evaluate((t) => (window as unknown as { __navigate(to: string): void }).__navigate(t), to),
  };
}

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
/** ⌘, and Deska › Settings… reach the page as this command. */
const settingsCommand = (page: Page) => page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "settings.open" } })));

test("Settings… (⌘,) opens the Settings dialog over the page, once", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();

  await settingsCommand(page);
  await expect(settings(page)).toBeVisible();
  // Over the page: the address, the sidebar and the list stay.
  await expect(page).toHaveURL(/\/issues$/);
  await expect(page.locator("[data-app-sidebar]")).toBeVisible();
  // A second ⌘, leaves the one dialog open.
  await settingsCommand(page);
  await expect(settings(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);

  // The sidebar's Settings row opens the same dialog.
  await page.locator("[data-app-sidebar]").getByRole("button", { name: "Settings", exact: true }).click();
  await expect(settings(page)).toBeVisible();
  await expect(page).toHaveURL(/\/issues$/);
  await context.close();
});

test("a page main asks for opens here, and a settings page opens the dialog", async ({ browser }) => {
  const { context, page } = await as(browser);
  const bridge = await fakeBridge(page);
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();

  // A deska:// link to a page of the app.
  await bridge.navigate("/tasks/today");
  await expect(page).toHaveURL(/\/tasks\/today$/);
  // One to a settings page: the dialog, at that page.
  await bridge.navigate("/settings/desktop");
  await expect(settings(page).getByRole("heading", { name: "Desktop" }).first()).toBeVisible();
  await context.close();
});

test("⌘W on the last tab asks the desktop app to hide the window, and does not close it itself", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __hidden: number; __closed: number; close: () => void };
    w.__hidden = 0;
    w.__closed = 0;
    w.deska = { hideWindow: async () => void w.__hidden++ };
    w.close = () => void w.__closed++;
  });
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  const counts = () => page.evaluate(() => { const w = window as unknown as { __hidden: number; __closed: number }; return [w.__hidden, w.__closed]; });
  // Retried: a key pressed before the page is interactive does nothing.
  await expect(async () => {
    if ((await counts())[0] === 0) await page.keyboard.press("ControlOrMeta+w");
    expect((await counts())[0]).toBe(1);
  }).toPass();
  expect(await counts()).toEqual([1, 0]);
  await context.close();
});

test("the Quick Add panel keeps half-typed text for ten minutes, and says Deska stays in the background", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __closed: number };
    w.__closed = 0;
    w.deska = { quickAdd: { close: async () => void w.__closed++, resize: async () => {} } };
  });
  const closed = () => page.evaluate(() => (window as unknown as { __closed: number }).__closed);
  /** The panel is hidden and shown again, `later` milliseconds on. */
  const hideAndShow = (later: number) =>
    page.evaluate((ms) => {
      const set = (state: string) => {
        Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      };
      set("hidden");
      const real = Date.now.bind(Date);
      const skew = ms;
      Date.now = () => real() + skew;
      set("visible");
    }, later);

  await page.goto("/quick-add");
  await expect(page.locator("[data-footer-hint]")).toHaveText("Deska stays in the background");
  const input = await fillQuickAdd(page, "Call the dentist tomorrow");

  // Esc hides the panel (main does the hiding): the text is there when it comes back.
  await input.press("Escape");
  await expect.poll(closed).toBe(1);
  await hideAndShow(9 * 60_000);
  await expect(input).toHaveValue("Call the dentist tomorrow");
  await expect(input).toBeFocused();

  // Ten minutes on it is no longer what the person was about to add.
  await hideAndShow(11 * 60_000);
  await expect(page.getByRole("combobox", { name: "Task" })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Task" })).toBeFocused();
  await context.close();
});

test("the Quick Add panel is empty again after Add", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __closed: number };
    w.__closed = 0;
    w.deska = { quickAdd: { close: async () => void w.__closed++, resize: async () => {} } };
  });
  const title = `Panel task ${Date.now().toString(36)}`;
  await page.goto("/quick-add");
  const input = await fillQuickAdd(page, title);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST");
  await input.press("Enter");
  expect((await saved).status()).toBe(201);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __closed: number }).__closed)).toBe(1);
  // Hidden, not closed: the same page shows next time, with nothing left in it.
  await expect(page.getByRole("combobox", { name: "Task" })).toHaveValue("");
  await expect(page.locator("[data-quick-add]")).toHaveAttribute("data-state", /idle|saved/);
  await context.close();
});

test("Settings › Desktop: the menu bar icon, a test notification, login approval and backups", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __calls: { name: string; arg?: unknown }[] };
    w.__calls = [];
    const state = {
      prefs: { shortcut: "Control+Alt+Space", notifications: true, launchAtLogin: true, dockBadge: true, backupFolder: "", githubAuthSource: "token", appIcon: "coral", menuBarIcon: false },
      shortcutActive: true,
      notificationsSupported: true,
      canLaunchAtLogin: true,
      loginNeedsApproval: true,
    };
    w.deska = {
      desktop: {
        get: async () => state,
        set: async (patch: Record<string, unknown>) => {
          w.__calls.push({ name: "set", arg: patch });
          Object.assign(state.prefs, patch);
          return { state: { ...state, prefs: { ...state.prefs } }, error: null };
        },
        testNotification: async () => {
          w.__calls.push({ name: "testNotification" });
          return true;
        },
        reveal: async (what: string) => void w.__calls.push({ name: "reveal", arg: what }),
      },
    };
  });
  const calls = () => page.evaluate(() => (window as unknown as { __calls: Call[] }).__calls);
  await page.goto("/settings/desktop");

  const menuBar = page.locator('[data-setting="desktop-menu-bar"]').getByRole("checkbox");
  await expect(menuBar).not.toBeChecked();
  await menuBar.check();
  await expect(menuBar).toBeChecked();
  expect(await calls()).toContainEqual({ name: "set", arg: { menuBarIcon: true } });

  await page.getByRole("button", { name: "Send Test Notification" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sent." })).toBeVisible();
  await page.getByRole("button", { name: "Open Notification Settings…" }).click();

  // macOS has not allowed the login item yet: say so, with the way there.
  const approval = page.locator('[data-setting="desktop-login-approval"]');
  await expect(approval).toContainText("Waiting for your approval in System Settings.");
  await approval.getByRole("button", { name: "Open Login Items…" }).click();

  await page.locator('[data-setting="desktop-backups"]').getByRole("button", { name: "Show in Finder" }).click();
  const made = await calls();
  expect(made.filter((c) => c.name === "testNotification")).toHaveLength(1);
  expect(made.filter((c) => c.name === "reveal").map((c) => c.arg)).toEqual(["notifications", "login-items", "backups"]);
  // The reminder buttons are named as macOS shows them.
  await expect(page.locator('[data-setting="desktop-notifications"]')).toContainText("Snooze 1 Hour");
  await context.close();
});

// DESIGN-PASS-2 §11 (Stage A): a notify-only update check. The check itself runs in the desktop app (tests/desktop/update.test.ts).
test("Settings › Desktop: Check for Updates keeps its answer on the page, and the automatic check is off until turned on", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __calls: { name: string; arg?: unknown }[] };
    w.__calls = [];
    const state = {
      prefs: { shortcut: "Control+Alt+Space", notifications: true, launchAtLogin: false, dockBadge: true, backupFolder: "", githubAuthSource: "token", appIcon: "deska", menuBarIcon: false, autoUpdateCheck: false },
      shortcutActive: true,
      notificationsSupported: true,
      canLaunchAtLogin: true,
    };
    const answers = [
      { kind: "available", current: "1.5.5", release: { version: "1.6.0", name: "Deska 1.6.0", notes: "• Links that last", url: "https://example.com/" } },
      { kind: "current", current: "1.6.0" },
      { kind: "error", current: "1.6.0", message: "Deska couldn't reach GitHub. Check your connection, then try again." },
    ];
    w.deska = {
      desktop: {
        get: async () => state,
        set: async (patch: Record<string, unknown>) => {
          w.__calls.push({ name: "set", arg: patch });
          Object.assign(state.prefs, patch);
          return { state: { ...state, prefs: { ...state.prefs } }, error: null };
        },
        checkForUpdates: async () => {
          w.__calls.push({ name: "checkForUpdates" });
          return answers.shift();
        },
      },
    };
  });
  const calls = () => page.evaluate(() => (window as unknown as { __calls: Call[] }).__calls);
  await page.goto("/settings/desktop");
  const updates = page.locator('[data-setting="desktop-updates"]');
  const status = updates.locator("[data-update-status]");
  await expect(status).toHaveText("Deska tells you when a new version is out, and installs it only when you choose Update Now.");

  // Opening the page checked nothing, and the automatic check is off.
  const auto = page.locator('[data-setting="desktop-auto-update"]').getByRole("checkbox");
  await expect(auto).not.toBeChecked();
  expect((await calls()).filter((c) => c.name === "checkForUpdates")).toHaveLength(0);

  const check = updates.getByRole("button", { name: "Check for Updates…" });
  await check.click();
  await expect(status).toHaveText("Deska 1.6.0 is available. You have 1.5.5.");
  await check.click();
  await expect(status).toHaveText("Deska 1.6.0 is the latest version.");
  await check.click();
  await expect(status).toHaveText("Deska couldn't reach GitHub. Check your connection, then try again.");
  await expect(status).toHaveClass(/text-critical/);
  expect((await calls()).filter((c) => c.name === "checkForUpdates")).toHaveLength(3);

  await auto.check();
  await expect(auto).toBeChecked();
  expect(await calls()).toContainEqual({ name: "set", arg: { autoUpdateCheck: true } });
  await expect(page.locator('[data-setting="desktop-auto-update"]')).toContainText("While this is off, Deska never asks.");
  await context.close();
});

test("a hidden sidebar is still hidden after a reload", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  const sidebar = page.locator("[data-app-sidebar]");
  await expect(sidebar).toBeVisible();
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "sidebar.toggle" } })));
  await expect(sidebar).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await expect(sidebar).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "sidebar.toggle" } })));
  await expect(sidebar).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await expect(sidebar).toBeVisible();
  await context.close();
});
