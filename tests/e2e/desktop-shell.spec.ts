import { expect, test, type Page } from "@playwright/test";
import { as, fillQuickAdd } from "./helpers";

// DESIGN-PASS-2 §7 (DP4): what the desktop app's windows show, checked in a
// browser with the preload bridge stood in for. The windows themselves (the
// panel, the Settings window, the menu bar icon) are in tests/electron.

const SETTINGS_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Deska/1.0 DeskaWindow/settings";

type Call = { name: string; arg?: unknown };

/** The bridge's Settings half: what the page asks the main process for is recorded. */
async function fakeBridge(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { deska: unknown; __calls: { name: string; arg?: unknown }[]; __navigate?: (to: string) => void };
    w.__calls = [];
    const record = (name: string) => async (arg?: unknown) => void w.__calls.push({ name, arg });
    w.deska = {
      settings: { open: record("open"), resize: record("resize"), openInMain: record("openInMain") },
      onNavigate: (listener: (to: string) => void) => {
        w.__navigate = listener;
        return () => {};
      },
    };
  });
  return {
    calls: (name: string) => page.evaluate((n) => (window as unknown as { __calls: Call[] }).__calls.filter((c) => c.name === n).map((c) => c.arg), name),
    navigate: (to: string) => page.evaluate((t) => (window as unknown as { __navigate(to: string): void }).__navigate(t), to),
  };
}

/** A link as a page of the app would have it, clicked. */
const clickLink = (page: Page, href: string) =>
  page.evaluate((h) => {
    const a = document.createElement("a");
    a.href = h;
    a.textContent = "link";
    document.body.append(a);
    a.click();
    a.remove();
  }, href);

test("the Settings window: tabs along the top, no sidebar, as tall as its tab", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { userAgent: SETTINGS_UA });
  const bridge = await fakeBridge(page);
  await page.goto("/settings/general");
  await expect(page.locator("[data-settings-window]")).toBeVisible();
  // Settings and nothing else: no sidebar, no tab strip, no page title bar.
  await expect(page.locator("[data-app-sidebar]")).toHaveCount(0);
  await expect(page.locator("[data-app-shell]")).toHaveCount(0);
  const tabs = page.locator("[data-settings-tabs]").getByRole("link");
  await expect(tabs.first()).toHaveText("General");
  await expect(page.locator("[data-settings-tabs]").getByRole("link", { name: "Desktop" })).toBeVisible();
  await expect(page.locator('[data-settings-tabs] [aria-current="page"]')).toHaveText("General");
  // The tabs are one row above the page.
  const strip = await page.locator("[data-settings-tabs]").boundingBox();
  const heading = await page.getByRole("heading").first().boundingBox();
  expect(strip!.y).toBeLessThan(10);
  expect(heading!.y).toBeGreaterThan(strip!.y + strip!.height - 1);

  // It asks for the height of what it shows.
  await expect.poll(async () => (await bridge.calls("resize")).length).toBeGreaterThan(0);
  const first = (await bridge.calls("resize")).at(-1) as number;
  expect(first).toBeGreaterThan(100);

  // Another tab is another page here, and the window asks for that tab's height.
  await page.locator("[data-settings-tabs]").getByRole("link", { name: "Desktop" }).click();
  await expect(page).toHaveURL(/\/settings\/desktop$/);
  await expect(page.locator('[data-settings-tabs] [aria-current="page"]')).toHaveText("Desktop");
  await expect.poll(async () => (await bridge.calls("resize")).at(-1)).not.toBe(first);
  // The settings search is in the window too.
  await page.getByRole("searchbox", { name: "Search settings" }).fill("time zone");
  await expect(page.getByRole("link", { name: /^Time zone/ })).toBeVisible();
  await context.close();
});

test("the Settings window shows Settings only: any other page opens in the main window", async ({ browser }) => {
  const { context, page } = await as(browser, "alice", { userAgent: SETTINGS_UA });
  const bridge = await fakeBridge(page);
  await page.goto("/settings/desktop");
  await expect(page.locator("[data-settings-window]")).toBeVisible();

  await clickLink(page, "/tasks/today");
  await expect.poll(() => bridge.calls("openInMain")).toEqual(["/tasks/today"]);
  await expect(page).toHaveURL(/\/settings\/desktop$/);
  // A link to another settings page stays here.
  await clickLink(page, "/settings/data");
  await expect(page).toHaveURL(/\/settings\/data$/);
  await expect(page.locator("[data-settings-window]")).toBeVisible();
  expect(await bridge.calls("openInMain")).not.toContain("/settings/data");

  // The main window asks for a page (a "Connect GitHub" link there): it is shown here.
  await bridge.navigate("/settings/github");
  await expect(page).toHaveURL(/\/settings\/github$/);
  // Asked for a page that is not Settings, the window stays where it is.
  await bridge.navigate("/issues");
  await expect(page).toHaveURL(/\/settings\/github$/);

  // ⌘W closes the window: its one tab is the last one.
  await page.evaluate(() => {
    const w = window as unknown as { __closed: number; close: () => void };
    w.__closed = 0;
    w.close = () => void w.__closed++;
  });
  await page.keyboard.press("ControlOrMeta+w");
  expect(await page.evaluate(() => (window as unknown as { __closed: number }).__closed)).toBe(1);

  // An address that is not Settings, loaded here some other way, goes to the main window too.
  await page.goto("/backlog");
  await expect.poll(() => bridge.calls("openInMain")).toContain("/backlog");
  await expect(page).toHaveURL(/\/settings(\/|$)/);
  await expect(page.locator("[data-settings-window]")).toBeVisible();
  await context.close();
});

test("the main window opens Settings in its own window, and shows the page that window sends back", async ({ browser }) => {
  const { context, page } = await as(browser);
  const bridge = await fakeBridge(page);
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();

  // The sidebar's Settings link. Retried: a click before the page hydrated would follow the link instead.
  const settings = page.locator("[data-app-sidebar]").getByRole("link", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await expect(async () => {
    if (!/\/issues$/.test(page.url())) await page.goto("/issues");
    await settings.click();
    expect((await bridge.calls("open")).length).toBeGreaterThan(0);
  }).toPass();
  expect(String((await bridge.calls("open"))[0])).toMatch(/^\/settings/);
  await expect(page).toHaveURL(/\/issues$/);

  // Any link to a settings page, and ⌘, (the Deska menu's Settings…).
  await clickLink(page, "/settings/project");
  await expect.poll(() => bridge.calls("open")).toContain("/settings/project");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "settings.open" } })));
  await expect.poll(async () => (await bridge.calls("open")).at(-1)).toBe("/settings");
  await expect(page).toHaveURL(/\/issues$/);
  await expect(page.locator("[data-app-sidebar]")).toBeVisible();

  // A page the Settings window hands over opens here.
  await bridge.navigate("/tasks/today");
  await expect(page).toHaveURL(/\/tasks\/today$/);
  await context.close();
});

test("in a browser Settings stays a page", async ({ browser }) => {
  const { context, page } = await as(browser);
  await page.goto("/issues");
  await expect(page.locator('[data-issue="101"]')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("deska:command", { detail: { command: "settings.open" } })));
  await expect(page).toHaveURL(/\/settings\/[a-z-]+$/);
  await expect(page.locator("[data-app-sidebar]")).toBeVisible();
  await expect(page.locator("[data-settings-window]")).toHaveCount(0);
  await expect(page.locator("[data-settings-tabs]")).toHaveCount(0);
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
  await expect(status).toHaveText("Deska tells you when a new version is out. Nothing is downloaded or installed for you.");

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
