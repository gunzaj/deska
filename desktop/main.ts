// Electron main process (SPEC §2). Starts the local Next.js server in a
// utilityProcess on 127.0.0.1 and a random free port, sets the per-launch
// secret cookie on the window session, and opens the window on that origin.
// Navigation is locked to the app; https://github.com/ opens in the default
// browser; every other URL and request is blocked (§2.2).
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants as fsConstants, createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import net from "node:net";
import originalFs from "original-fs";
import path from "node:path";
import { app, BrowserWindow, dialog, globalShortcut, Menu, nativeImage, nativeTheme, Notification, powerMonitor, screen, session, shell, systemPreferences, Tray, type IpcMainInvokeEvent, type WebContents } from "electron";
import { CHANNELS, DEFAULT_DESKTOP_PREFS, type DesktopPrefs, type HistoryStepSource, type DesktopState, type GithubAuthStatus, type ReminderAction, type ReminderItem, type TodaySummary } from "./bridge";
import { CalendarHelper } from "./calendar";
import { fallbackPath, readGhLogin, readGhToken, resolveLoginPath, type GhRead } from "./gh";
import { aboutPanelOptions, parseBuildInfo, RELEASES_URL, type BuildInfo } from "./about";
import { crashLogLine, crashSheet, isCrash, RESTART, type Stopped } from "./crash";
import { dockMenuTemplate } from "./dock-menu";
import { centreOn, quickAddOptions } from "./quick-add-panel";
import { appPath } from "./app-path";
import { parseTodaySummary, trayGlyph, trayMenuTemplate, trayTitle } from "./tray";
import { readJsonOrQuarantine, writeAtomic } from "./atomic";
import { textContextMenu } from "./context-menu";
import { menuTemplate } from "./menu";
import { DEFAULT_MENU_STATE, isMenuCommand, parseCommandArg, type Appearance, type MenuCommand, type MenuState } from "./menu-state";
import { rowMenuTemplate, type RowMenuItem, type RowMenuPick } from "./row-menus";
import { classifyUrl, historyStepOf, opensExternally, requestAllowed } from "./navigation";
import { parseDesktopPrefs } from "./prefs";
import { actionRequest, reminderOptions, todayInFront } from "./reminder-notification";
import { secretStore } from "./secrets";
import { installPermissions } from "./permissions";
import { accentWatcher, checkUntilSettled, type AccentWatcher } from "./accent";
import { iconFile, iconVariant } from "./app-icon";
import { LINK_SCHEME, linkInArgv, parseDeepLink, type DeepLink } from "./deep-link";
import { autoCheck, checkForUpdate, downloadingSheet, EMPTY_UPDATE_STATE, failedSheet, MOVE_SHEET, parseUpdateState, readySheet, sheetInstalls, sheetLink, shouldOfferMove, updateSheet, type FetchJson, type Release, type Sheet, type UpdateAnswer, type UpdateState } from "./update";
import { bundleOf, clearStaging, installBlocker, installFailure, makeStaging, stageUpdate, swapCommand, swapOutcome, trustedDownload, UpdateError, type Run } from "./update-install";
import { registerIpc as installIpc } from "./ipc";
import { reminderBanner } from "./reminders";
import { localApi, offerRecovery } from "./recovery";
import { startServerProcess, waitForServer, type Server } from "./server-process";
import { parseAppearance, windowChrome } from "./window-chrome";
import { MIN_WINDOW_SIZE, nextWindowState, parseWindowState, placeWindow } from "./window-state";

const LAUNCH_COOKIE = "deska_launch"; // lib/desktop/guard.ts
const DEV = process.env.DESKA_DESKTOP_DEV === "1";
/** After a wake the network may need a moment before the sync can reach GitHub. */
const WAKE_SYNC_DELAY_MS = 3_000;

app.setName("Deska");
// Tests run the app against a throwaway profile.
if (process.env.DESKA_USER_DATA_DIR) app.setPath("userData", path.resolve(process.env.DESKA_USER_DATA_DIR));

// One app per profile: two servers on one database directory would corrupt it.
// `quit()` is not immediate, so the second instance must also skip the startup
// below; otherwise it could still fork a server on the same database.
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

let server: Server | null = null;
/** The calendar helper (CALENDAR-SPEC §2.2); created once the app is ready. */
let calendar: CalendarHelper | null = null;
/** Set once boot has finished (token sent, server listening, recovery answered): until then no window may open. */
let booted = false;
/** A Dock click (activate) that came before `booted`: boot opens the one window. */
let earlyActivation = false;
let launchSecret = "";
let mainWindow: BrowserWindow | null = null;
let quitting = false;
/** Quit was asked for (⌘Q, the Dock, a shutdown): from here a window's close really closes it. */
let appQuitting = false;

function log(msg: string) {
  console.log(`deska: ${msg}`);
}

/**
 * Quit without the graceful handshake. The dev server is a forked Node process
 * that would otherwise outlive the window and keep the database open, so it is
 * killed first (a production utilityProcess dies with the app, and a server
 * that already exited makes this a no-op).
 */
function quitNow(code: number): void {
  quitting = true;
  server?.kill();
  app.exit(code);
}

/** A free port on 127.0.0.1, chosen by the OS. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      s.close(() => (addr && typeof addr === "object" ? resolve(addr.port) : reject(new Error("no port"))));
    });
  });
}

/** Where the server code lives: the packaged resources, a staged build, or the repo in dev. */
/** What the build was stamped with (desktop.mjs writes build-info.json next to main.js); anything unreadable means writes off. */
let stamped: BuildInfo | null = null;
function buildInfo(): BuildInfo {
  if (!stamped) {
    let raw: unknown = null;
    try {
      raw = JSON.parse(readFileSync(path.join(__dirname, "build-info.json"), "utf8"));
    } catch {
      // Unstamped (dev, tests): writes stay off.
    }
    stamped = parseBuildInfo(raw);
  }
  return stamped;
}

/** The native About panel (§7.5). Its text is set once at launch; Releases are under Help › Release Notes. */
function showAbout() {
  app.showAboutPanel();
}

// --- "Deska stopped unexpectedly" (DESIGN-PASS-2 §7.6) ---------------------------

let crashSheetOpen = false;
/** Tests answer the sheet without macOS showing it; only with a throwaway profile. */
const testCrashAnswer = () => (process.env.DESKA_USER_DATA_DIR ? process.env.DESKA_TEST_CRASH_ANSWER : undefined);

/** The window when a sheet can go on it: a hidden one (closed with the red button) would hide the sheet too. */
const onScreen = (win: BrowserWindow | null | undefined) => (win && !win.isDestroyed() && win.isVisible() ? win : null);

/**
 * One sheet for the local server stopping and for a window's page crashing.
 * Restart reloads the window whose page stopped; a stopped server needs a new
 * port, secret and cookie, so the whole app starts again (its tabs come back).
 */
function showCrash(what: Stopped, detail: { code?: number | null; reason?: string }, win?: BrowserWindow) {
  log(crashLogLine(what, detail));
  if (crashSheetOpen || quitting) return;
  crashSheetOpen = true;
  log(`crash sheet shown: ${what}`);
  const answer = (restart: boolean) => {
    crashSheetOpen = false;
    if (restart && what === "window") {
      if (win && !win.isDestroyed()) win.webContents.reload();
      return;
    }
    if (restart) app.relaunch();
    // A stopped server has nothing left to close; a stopped page leaves the server to shut down cleanly.
    if (what === "server") quitNow(restart ? 0 : 1);
    else app.quit();
  };
  const test = testCrashAnswer();
  if (test) return answer(test === "restart");
  const owner = onScreen(win) ?? onScreen(mainWindow);
  const opts = crashSheet(what);
  void (owner ? dialog.showMessageBox(owner, opts) : dialog.showMessageBox(opts)).then((r) => answer(r.response === RESTART));
}

function watchForCrash(win: BrowserWindow) {
  win.webContents.on("render-process-gone", (_e, d) => {
    if (isCrash(d.reason)) showCrash("window", { reason: d.reason, code: d.exitCode }, win);
  });
}

/** Back or Forward in the main window's active tab; the page owns the history (SPEC §4.2 [Tabs]). */
function historyStep(dir: 1 | -1, from: HistoryStepSource) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.historyStep, dir, from);
}

// --- the menu bar (DESIGN-PASS-2 §5.2) ----------------------------------------

/** What the main window's page last said applies: the menu's enabled, checked and named items. */
let menuState: MenuState = DEFAULT_MENU_STATE;
/** A command chosen while there was no window: it runs once the new window's page is listening. */
let pendingCommand: { command: MenuCommand; arg?: string } | null = null;
const HELP_URLS = { guide: "https://github.com/gunzaj/deska#readme", releases: RELEASES_URL, report: "https://github.com/gunzaj/deska/issues/new" } as const;

/** Ask the main window's page to run a command, bringing the window up first. */
function runInPage(command: MenuCommand, arg?: string) {
  if (!server || !booted || !isMenuCommand(command)) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingCommand = { command, arg: parseCommandArg(arg) };
    createWindow(server.origin);
    return;
  }
  showMainWindow();
  mainWindow.webContents.send(CHANNELS.menuCommand, command, parseCommandArg(arg));
}

function installMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate({
        appName: app.name,
        isPackaged: app.isPackaged,
        state: menuState,
        quickAddShortcut: shortcutActive ? prefs.shortcut : "",
        panel: quickAddHasKeyboard(),
        showAbout,
        checkForUpdates: () => void checkForUpdates(BrowserWindow.getFocusedWindow()),
        historyStep: (dir) => historyStep(dir, "menu"),
        run: runInPage,
        quickAdd: openQuickAdd,
        showWindow: () => showMainWindow(),
        showBackups: () => void shell.openPath(backupsDir()),
        openHelp: (page) => void shell.openExternal(HELP_URLS[page]),
      }),
    ),
  );
  applyDockMenu();
}

/** Sync Now, from the Dock menu and the menu bar icon. */
function syncNow() {
  server?.send({ type: "sync", reason: "manual" });
}

/** The Dock icon's menu (§7.2): follows tasks-only mode and the write gate, as the menu bar does. */
function applyDockMenu() {
  if (process.platform !== "darwin" || !app.dock) return;
  app.dock.setMenu(Menu.buildFromTemplate(dockMenuTemplate({ tasksOnly: menuState.tasksOnly, writes: menuState.writes, quickAdd: openQuickAdd, run: runInPage, sync: syncNow })));
}

const backupsDir = () => path.join(app.getPath("userData"), DEV ? "backups-dev" : "backups");

/** Focus moves from row to row many times a second: the menu is rebuilt once things settle. */
let menuTimer: NodeJS.Timeout | null = null;
function scheduleMenu() {
  if (menuTimer) return;
  menuTimer = setTimeout(() => {
    menuTimer = null;
    installMenu();
  }, 40);
}

// The appearance chosen in the app (View › Appearance), kept in its own small
// file so the next launch opens in it: main has no database to read it from.
const appearanceFile = () => path.join(app.getPath("userData"), "appearance.json");
let appearance: Appearance = "system";

/** Native menus, alerts, the title bar and the sidebar material follow the app's own Light/Dark setting. */
function applyAppearance(next: Appearance, save: boolean) {
  appearance = next;
  nativeTheme.themeSource = next;
  if (!save) return;
  try {
    writeAtomic(appearanceFile(), JSON.stringify({ appearance: next }));
  } catch (e) {
    log(`could not save the appearance: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function setMenuState(next: MenuState) {
  menuState = next;
  if (next.appearance !== appearance) applyAppearance(next.appearance, true);
  scheduleMenu();
  // The page pushes its state once its command listener is in place.
  if (pendingCommand && mainWindow && !mainWindow.isDestroyed()) {
    const { command, arg } = pendingCommand;
    pendingCommand = null;
    mainWindow.webContents.send(CHANNELS.menuCommand, command, arg);
  }
}

/**
 * Right-click on text (desktop/context-menu.ts): spelling suggestions, Look Up
 * and the clipboard items in a field; Copy and Look Up on selected text.
 */
/**
 * A row's right-click menu (§6), at the pointer in the main window. The page
 * runs what was chosen: it knows which rows the menu was for.
 */
function showRowMenu(items: RowMenuItem[]): Promise<RowMenuPick | null> {
  return new Promise((resolve) => {
    const win = mainWindow;
    if (!win || win.isDestroyed()) return resolve(null);
    let picked: RowMenuPick | null = null;
    const menu = Menu.buildFromTemplate(rowMenuTemplate(items, (p) => (picked = p)));
    // An item's click can arrive just after the menu has closed: wait a moment for it.
    menu.popup({ window: win, callback: () => setTimeout(() => resolve(picked), 50) });
  });
}

function installContextMenu(contents: WebContents) {
  contents.on("context-menu", (_e, params) => {
    const template = textContextMenu(params, {
      replaceMisspelling: (word) => contents.replaceMisspelling(word),
      learnSpelling: (word) => contents.session.addWordToSpellCheckerDictionary(word),
      lookUp: () => contents.showDefinitionForSelection(),
    });
    if (!template.length) return;
    Menu.buildFromTemplate(template).popup({ window: BrowserWindow.fromWebContents(contents) ?? undefined });
  });
}

/**
 * Where `deska-calendar` is (CALENDAR-SPEC §2.2): beside the app's resources
 * when packaged; in a dev checkout, a local `swift build` is found too.
 */
function calendarHelperPath(): string | null {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, "deska-calendar")]
    : [
        path.join(path.resolve(__dirname, "..", ".."), "desktop", "build", "calendar", "deska-calendar"),
        path.join(path.resolve(__dirname, "..", ".."), "desktop", "calendar", ".build", "out", "Products", "Release", "deska-calendar"),
        path.join(path.resolve(__dirname, "..", ".."), "desktop", "calendar", ".build", "release", "deska-calendar"),
      ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

/**
 * Starts the calendar helper. A fixture (`DESKA_CALENDAR_FIXTURE`) answers
 * instead of EventKit in tests and dev, and is ignored in a packaged build.
 * A change reported by Calendar.app re-reads every open window; no event data
 * goes over the bridge (CALENDAR-SPEC §6).
 */
function startCalendar(): CalendarHelper {
  const fixture = !app.isPackaged && process.env.DESKA_CALENDAR_FIXTURE ? path.resolve(process.env.DESKA_CALENDAR_FIXTURE) : null;
  const helper = new CalendarHelper(calendarHelperPath(), fixture);
  // A sync reports changes in bursts: tell the windows once it goes quiet.
  let quiet: NodeJS.Timeout | null = null;
  helper.onChanged(() => {
    if (quiet) clearTimeout(quiet);
    quiet = setTimeout(() => {
      quiet = null;
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(CHANNELS.calendarChanged);
    }, 750);
  });
  return helper;
}

// --- token and key stores (SPEC §2.3, §4.9): one implementation --------------

const tokenStore = secretStore({ file: "github-token.bin", type: "token", field: "token", label: "GitHub token" }, log);
const aiKeyStore = secretStore({ file: "ai-key.bin", type: "ai-key", field: "key", label: "AI key" }, log);
const transcribeKeyStore = secretStore({ file: "transcribe-key.bin", type: "transcribe-key", field: "key", label: "transcription key" }, log);

// --- GitHub CLI login (SPEC §2.3, §3.1) ---------------------------------------

/** The login-shell PATH, resolved once per launch: where `gh` (and, for the server, `claude`) live. */
let loginPath = fallbackPath();
/** What the server was last told, so a wake that finds nothing new sends nothing. Memory only. */
let ghSent: { state: GhRead["state"]; token: string | null } | null = null;

async function resolvePath(): Promise<string> {
  // Tests put a fake `gh` on a PATH of their own. Honoured only with a
  // throwaway profile (DESKA_USER_DATA_DIR): the real profile always asks the login shell.
  const test = process.env.DESKA_USER_DATA_DIR ? process.env.DESKA_TEST_PATH : undefined;
  return test || resolveLoginPath();
}

/**
 * Reads the GitHub CLI's token and hands it (or why there is none) to the
 * server. The token is held by this function and the IPC message only.
 */
async function applyGh(s: Server, source: "launch" | "user", opts: { force?: boolean; reread?: boolean } = {}): Promise<GhRead> {
  const read = await readGhToken(loginPath);
  // Disconnect GitHub, or a pasted token, while `gh` was answering: its token is no longer the one to use.
  if (prefs.githubAuthSource !== "gh") return read;
  const token = read.state === "ok" ? read.token : null;
  const same = ghSent?.state === read.state && ghSent.token === token;
  if (!same || opts.force) await tokenStore.send(s, token, { source, auth: { source: "gh", cli: read.state }, reread: opts.reread });
  // Only once the server took it: a timed-out send is tried again by the next wake.
  ghSent = { state: read.state, token };
  return read;
}

const logError = (err: unknown) => log(err instanceof Error ? err.message : String(err));

/** `withLogin` also asks `gh auth status` for the account name (onboarding's button); a re-check doesn't need it. */
async function githubAuthStatus(known?: GhRead, withLogin = true): Promise<GithubAuthStatus> {
  const cli = (known ?? (await readGhToken(loginPath))).state;
  return { source: prefs.githubAuthSource, cli, cliLogin: cli === "ok" && withLogin ? await readGhLogin(loginPath) : null };
}

function setAuthSource(source: DesktopPrefs["githubAuthSource"]) {
  if (source === "token") ghSent = null;
  if (prefs.githubAuthSource === source) return;
  prefs = { ...prefs, githubAuthSource: source };
  savePrefs();
}

// --- window -----------------------------------------------------------------

/** Only the app's own pages may use the bridge. */
function fromApp(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url;
  return !!server && !!url && classifyUrl(url, server.origin) === "app";
}

/** An app-origin `window.open` (or navigation) from a helper window opens the app in the main window, never in that small window. */
function openInMainWindow(from: WebContents, url: string, origin: string, opts: { newWindow?: boolean } = {}): void {
  const mainContents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (mainContents && mainContents !== from) {
    if (mainWindow!.isMinimized()) mainWindow!.restore();
    mainWindow!.show();
    mainWindow!.focus();
    void mainContents.loadURL(url);
    return;
  }
  if (mainContents && !opts.newWindow) {
    // The main window's own window.open keeps the old behaviour: load it here.
    void mainContents.loadURL(url);
    return;
  }
  const parsed = new URL(url);
  createWindow(origin, `${parsed.pathname}${parsed.search}${parsed.hash}`);
}

function lockDown(contents: WebContents, origin: string) {
  const guard = (e: { preventDefault(): void }, url: string) => {
    const where = classifyUrl(url, origin);
    if (where === "app") {
      // The Quick Add panel must not turn into the whole app.
      if (contents !== mainWindow?.webContents) {
        e.preventDefault();
        openInMainWindow(contents, url, origin);
      }
      return;
    }
    e.preventDefault();
    if (opensExternally(url, origin)) void shell.openExternal(url);
    else log(`blocked navigation to ${URL.canParse(url) ? new URL(url).protocol : "an unparsable"}//…`);
  };
  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-frame-navigate", (e) => {
    if (!e.isMainFrame) guard(e, e.url);
  });
  contents.on("will-attach-webview", (e) => e.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const where = classifyUrl(url, origin);
    if (opensExternally(url, origin)) void shell.openExternal(url);
    else if (where === "app") openInMainWindow(contents, url, origin, { newWindow: true });
    else log("blocked a new window");
    return { action: "deny" };
  });
}

const webPreferences = () => ({
  preload: path.join(__dirname, "preload.js"),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  spellcheck: true,
});

// Where the main window was last time (desktop/window-state.ts). Its own file:
// it changes on every move, and the prefs file is what Settings writes.
const windowStateFile = () => path.join(app.getPath("userData"), "window-state.json");
const WINDOW_STATE_DEBOUNCE_MS = 500;

/** Remembers the window's place: saved shortly after it stops moving, and when it closes. */
function rememberWindow(win: BrowserWindow) {
  let timer: NodeJS.Timeout | null = null;
  const save = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (win.isDestroyed()) return;
    try {
      // getNormalBounds: a maximised or full-screen window still reports where it goes back to.
      writeAtomic(windowStateFile(), JSON.stringify(nextWindowState(win.getNormalBounds(), { maximized: win.isMaximized(), fullScreen: win.isFullScreen() })));
    } catch (e) {
      log(`could not save the window's place: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, WINDOW_STATE_DEBOUNCE_MS);
  };
  for (const event of ["resize", "move", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen"] as const) win.on(event as "resize", soon);
  win.on("close", save);
}

function createWindow(origin: string, pathname = "/") {
  const place = placeWindow(
    parseWindowState(readJsonOrQuarantine(windowStateFile())),
    screen.getAllDisplays().map((d) => d.workArea),
    screen.getPrimaryDisplay().workArea,
  );
  const win = new BrowserWindow({
    x: place.x,
    y: place.y,
    width: place.width,
    height: place.height,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    title: "Deska",
    show: false,
    ...windowChrome(appearance, nativeTheme.shouldUseDarkColors, process.platform),
    webPreferences: webPreferences(),
  });
  if (place.maximized) win.maximize();
  if (place.fullScreen) win.setFullScreen(true);
  rememberWindow(win);
  lockDown(win.webContents, origin);
  watchForCrash(win);
  win.once("ready-to-show", () => win.show());
  // The red button and ⌘W on the last tab hide the window instead of destroying
  // it: tabs, scroll positions and open panels are as they were when the Dock
  // icon or ⌘0 brings it back. Quit still quits.
  win.on("close", (e) => {
    if (appQuitting || quitting) return;
    e.preventDefault();
    hideWindow(win);
  });
  // Selections go grey while another app or window is in front (§5.1).
  const sendActive = (active: boolean) => {
    if (!win.isDestroyed()) win.webContents.send(CHANNELS.windowActive, active);
  };
  win.on("focus", () => sendActive(true));
  win.on("blur", () => sendActive(false));
  // A page that loads while another app is in front starts out inactive.
  win.webContents.on("did-finish-load", () => sendActive(win.isFocused()));
  // A mouse's Back/Forward buttons that the page never sees as button presses.
  win.on("swipe", (_e, direction) => {
    const dir = historyStepOf("swipe", direction);
    if (dir) historyStep(dir, "gesture");
  });
  win.on("app-command", (e, command) => {
    const dir = historyStepOf("app-command", command);
    if (!dir) return;
    e.preventDefault();
    historyStep(dir, "gesture");
  });
  win.on("closed", () => {
    if (mainWindow !== win) return;
    mainWindow = null;
    // Nothing is focused in a window that is gone: the menu goes back to its greyed state.
    menuState = { ...DEFAULT_MENU_STATE, appearance };
    scheduleMenu();
  });
  void win.loadURL(`${origin}${pathname}`);
  mainWindow = win;
}

/** Hides a window. A full-screen window leaves full screen first: hidden as it is, it would leave an empty Space behind. */
function hideWindow(win: BrowserWindow) {
  if (!win.isFullScreen()) return win.hide();
  win.once("leave-full-screen", () => win.hide());
  win.setFullScreen(false);
}

// --- desktop settings (SPEC §2.4, §4.6) ----------------------------------------

const prefsFile = () => path.join(app.getPath("userData"), "desktop-prefs.json");
let prefs: DesktopPrefs = DEFAULT_DESKTOP_PREFS;
let shortcutActive = false;
let badgeCount = 0;

function loadPrefs(): DesktopPrefs {
  return parseDesktopPrefs(readJsonOrQuarantine(prefsFile()));
}

function savePrefs() {
  writeAtomic(prefsFile(), JSON.stringify(prefs, null, 2));
}

/** Launch at login only makes sense for the installed app; in dev it would register the Electron binary. */
const canLaunchAtLogin = () => app.isPackaged && process.platform === "darwin";

/**
 * Checks a folder picked for the second backup copy: it exists, is a folder, is
 * writable, and is not Deska's own data (the database or the local backups).
 * Null when fine, otherwise the reason to show.
 */
function backupFolderProblem(dir: string): string | null {
  try {
    if (!statSync(dir).isDirectory()) return "That is not a folder.";
    accessSync(dir, fsConstants.W_OK);
  } catch {
    return "Deska cannot write to that folder. Pick another one.";
  }
  const own = app.getPath("userData");
  const rel = path.relative(own, dir);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return "Pick a folder outside Deska's own data. A copy there would not survive losing it.";
  return null;
}

function desktopState(): DesktopState {
  // macOS 13 and later: a login item the person has not allowed yet in System Settings.
  const loginNeedsApproval = canLaunchAtLogin() && prefs.launchAtLogin && app.getLoginItemSettings().status === "requires-approval";
  return { prefs, shortcutActive, notificationsSupported: Notification.isSupported(), canLaunchAtLogin: canLaunchAtLogin(), loginNeedsApproval };
}

/** (Re)registers the global shortcut. False when another app holds it. */
function registerShortcut(): boolean {
  globalShortcut.unregisterAll();
  shortcutActive = false;
  if (!prefs.shortcut) return true;
  try {
    // Routed through an app event so tests (and nothing else) can trigger it without the keyboard.
    shortcutActive = globalShortcut.register(prefs.shortcut, () => app.emit("deska:quick-add"));
  } catch {
    shortcutActive = false;
  }
  return shortcutActive;
}

/**
 * The chosen app icon in the Dock and ⌘Tab while Deska runs. Finder and the
 * Dock after quitting keep the packaged icon (Deska green): changing the
 * bundle would break a future signature. The Deska icon follows Dark Mode and
 * the system's icon style; a missing file is skipped, never fatal.
 */
function applyAppIcon() {
  if (process.platform !== "darwin" || !app.dock) return;
  // Packaged: Contents/Resources/app-icons. Dev (desktop/dist) and staged
  // (desktop/build/app) runs read the source folder.
  const dirs = app.isPackaged
    ? [path.join(process.resourcesPath, "app-icons")]
    : [path.resolve(__dirname, "..", "assets", "app-icons"), path.resolve(__dirname, "..", "..", "assets", "app-icons")];
  let style: unknown = null;
  try {
    style = systemPreferences.getUserDefault("AppleIconAppearanceTheme", "string");
  } catch {
    // No such setting on this system: light and dark decide.
  }
  const name = iconFile(prefs.appIcon, iconVariant(style, nativeTheme.shouldUseDarkColors));
  const file = name ? dirs.map((d) => path.join(d, name)).find((f) => existsSync(f)) : undefined;
  if (!file) return;
  try {
    const image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) app.dock.setIcon(image);
  } catch {
    // Keep whatever icon the Dock shows now.
  }
}

function applyBadge() {
  app.dock?.setBadge(prefs.dockBadge && badgeCount > 0 ? String(badgeCount) : "");
  tray?.setTitle(trayTitle(badgeCount));
}

// --- the menu bar icon (DESIGN-PASS-2 §7.3, D-10): off until turned on ----------

let tray: Tray | null = null;
/** Today's first tasks and the last sync, as the server last reported them. */
let today: TodaySummary = { tasks: [], syncedAt: null };

function completeFromTray(taskId: string) {
  if (!server) return;
  const req = actionRequest("complete", taskId);
  localApi(server.origin, launchSecret, req.method, req.path, req.body).catch((e: unknown) => log(`completing from the menu bar failed: ${e instanceof Error ? e.message : String(e)}`));
}

function applyTray() {
  if (!prefs.menuBarIcon) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (!tray) {
    const image = nativeImage.createEmpty();
    for (const scaleFactor of [1, 2]) image.addRepresentation({ scaleFactor, width: 16 * scaleFactor, height: 16 * scaleFactor, buffer: trayGlyph(16 * scaleFactor) });
    // A template image: macOS colours it for a light or a dark menu bar.
    image.setTemplateImage(true);
    tray = new Tray(image);
    tray.setToolTip("Deska");
    // Built when it opens, so the tasks and "Synced 2 min ago" are right at that moment.
    const popUp = () =>
      tray?.popUpContextMenu(
        Menu.buildFromTemplate(
          trayMenuTemplate({
            summary: today,
            now: Date.now(),
            tasksOnly: menuState.tasksOnly,
            quickAdd: openQuickAdd,
            complete: completeFromTray,
            open: () => showMainWindow(),
            sync: syncNow,
            settings: () => runInPage("settings.open"),
            quit: () => app.quit(),
          }),
        ),
      );
    tray.on("click", popUp);
    tray.on("right-click", popUp);
    log("menu bar icon shown");
  }
  tray.setTitle(trayTitle(badgeCount));
}

function applyLoginItem() {
  if (canLaunchAtLogin()) app.setLoginItemSettings({ openAtLogin: prefs.launchAtLogin });
}

// --- the Quick Add panel (SPEC §4.6, DESIGN-PASS-2 §7.1) ---------------------------

let quickWindow: BrowserWindow | null = null;

/** The panel is the key window: what is typed goes into it, and the menu bar must leave those keys alone. */
function quickAddHasKeyboard(): boolean {
  return quickWindow != null && !quickWindow.isDestroyed() && quickWindow.isVisible() && quickWindow.isFocused();
}

/** Hide the panel. It stays loaded: the next open is instant, and half-typed text is still there. */
function hideQuickAdd() {
  if (quickWindow && !quickWindow.isDestroyed() && quickWindow.isVisible()) quickWindow.hide();
}

/**
 * A small panel over whatever app is in front, on the display the pointer is
 * on. It takes the keyboard without bringing Deska forward, and hides on Esc,
 * on Add and when another window is clicked.
 */
function openQuickAdd(text?: string) {
  if (!server || !booted) return;
  const place = (win: BrowserWindow) => {
    const { x, y } = centreOn(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);
    win.setPosition(x, y);
  };
  // From a `deska://add` link: the form opens with the text typed in. Nothing is saved until Enter.
  const page = `${server.origin}/quick-add${text ? `?text=${encodeURIComponent(text)}` : ""}`;
  if (quickWindow && !quickWindow.isDestroyed()) {
    if (!quickWindow.isVisible()) place(quickWindow);
    if (text) void quickWindow.loadURL(page);
    quickWindow.show();
    quickWindow.focus();
    return;
  }
  const win = new BrowserWindow({ ...quickAddOptions(process.platform), webPreferences: webPreferences() });
  lockDown(win.webContents, server.origin);
  // A panel is on every desktop and over a full-screen app by itself; this keeps it above other floating windows.
  win.setAlwaysOnTop(true, "floating");
  place(win);
  win.once("ready-to-show", () => {
    win.show();
    win.focus();
  });
  // The menu bar changes before anything can be typed into the panel, and back once it goes.
  win.on("focus", () => installMenu());
  win.on("blur", () => {
    hideQuickAdd();
    installMenu();
  });
  win.on("hide", () => installMenu());
  // Closing it (⌘W) hides it too; it goes for good when Deska quits.
  win.on("close", (e) => {
    if (appQuitting || quitting) return;
    e.preventDefault();
    win.hide();
  });
  win.on("closed", () => {
    if (quickWindow === win) quickWindow = null;
  });
  void win.loadURL(page);
  quickWindow = win;
}

/** A page of the app, asked for from outside it (a `deska://` link): the main window goes there. */
function openInMain(raw: unknown) {
  const target = appPath(raw);
  if (!server || !booted || !target) return;
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow(server.origin, target);
  showMainWindow();
  mainWindow.webContents.send(CHANNELS.navigate, target);
}

/** Settings › Desktop: what macOS keeps in System Settings, and the backups in Finder. */
function reveal(what: unknown) {
  if (what === "notifications") void shell.openExternal("x-apple.systempreferences:com.apple.Notifications-Settings.extension");
  else if (what === "login-items") void shell.openExternal("x-apple.systempreferences:com.apple.LoginItems-Settings.extension");
  else if (what === "backups") void shell.openPath(backupsDir());
}

/** Send Test Notification: a sample reminder, with the same buttons a real one has. */
function testNotification(): boolean {
  if (!Notification.isSupported()) return false;
  new Notification(reminderOptions({ notificationId: "test", taskId: "test", title: "This is a test reminder", context: "Due today · Sample project" })).show();
  return true;
}

// --- updates (DESIGN-PASS-2 §11): Deska tells, and installs when asked to --------

const updateStateFile = () => path.join(app.getPath("userData"), "update-state.json");
let updateState: UpdateState = EMPTY_UPDATE_STATE;

function saveUpdateState(next: UpdateState) {
  updateState = next;
  try {
    writeAtomic(updateStateFile(), JSON.stringify(next));
  } catch (err) {
    logError(err);
  }
}

/** Tests hand in GitHub's answer and the button to press; only with a throwaway profile. */
const testRelease = () => (process.env.DESKA_USER_DATA_DIR ? process.env.DESKA_TEST_RELEASE : undefined);
const testUpdateAnswer = () => (process.env.DESKA_USER_DATA_DIR ? process.env.DESKA_TEST_UPDATE_ANSWER : undefined);

/** One unauthenticated GET to GitHub's public API: no token, no cookies, ten seconds at most. */
const fetchRelease: FetchJson = async (url) => {
  const canned = testRelease();
  if (canned !== undefined) {
    if (canned === "offline") throw new Error("offline");
    return { status: 200, json: JSON.parse(canned) as unknown };
  }
  const res = await fetch(url, { headers: { accept: "application/vnd.github+json", "user-agent": "Deska" }, redirect: "error", signal: AbortSignal.timeout(10_000) });
  return { status: res.status, json: res.status === 200 ? ((await res.json()) as unknown) : null };
};

/** A sheet on `parent` (or alone when it is not on screen); resolves with the button. */
async function askSheet(sheet: Sheet, parent?: BrowserWindow | null): Promise<number> {
  // The version, never the notes.
  log(`deska: update check: ${sheet.message}`);
  const forced = testUpdateAnswer();
  if (forced !== undefined) return Number(forced);
  const options = { type: "info" as const, ...sheet };
  const win = onScreen(parent);
  return (await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))).response;
}

function openReleasePage(link: string) {
  log(`deska: update check: opening ${link}`);
  if (testUpdateAnswer() === undefined) void shell.openExternal(link);
}

const appBundle = () => bundleOf(app.getPath("exe"));

/** The answer as a sheet. Update Now goes on in the background; the page opens in the browser. */
async function showUpdateSheet(answer: UpdateAnswer, parent?: BrowserWindow | null) {
  const blocker = answer.kind === "available" ? installBlocker({ platform: process.platform, packaged: app.isPackaged, bundle: appBundle() }) : null;
  const button = await askSheet(updateSheet(answer, blocker), parent);
  if (answer.kind === "available" && sheetInstalls(answer, button, blocker)) return void installUpdate(answer.release);
  const link = sheetLink(answer, button, blocker);
  if (link) openReleasePage(link);
}

/** The update being downloaded, then the one waiting for a restart. */
let updating: { version: string; next: string | null } | null = null;
/** Restart Now was chosen: the swap starts once Deska is about to exit. */
let swapOnQuit = false;

const run: Run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 5 * 60_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));

/** Electron's own `fs` sees the `.asar` in an app as a folder and can't remove it; the original one can. */
const removeFolder = (dir: string) => originalFs.promises.rm(dir, { recursive: true, force: true });

/** The release's .dmg as it arrives. A minute without a byte ends it. Tests hand in a file, only with a throwaway profile. */
async function downloadRelease(url: string): Promise<AsyncIterable<Uint8Array>> {
  const canned = process.env.DESKA_USER_DATA_DIR ? process.env.DESKA_TEST_UPDATE_DMG : undefined;
  if (canned) return createReadStream(canned);
  const lost = () => new UpdateError("The download stopped. Check your connection, then try again.");
  const stalled = new AbortController();
  let timer = setTimeout(() => stalled.abort(), 60_000);
  const res = await fetch(url, { headers: { "user-agent": "Deska" }, signal: stalled.signal }).catch(() => null);
  if (!res?.ok || !res.body || !trustedDownload(res.url)) {
    clearTimeout(timer);
    stalled.abort();
    throw lost();
  }
  const body = res.body as unknown as AsyncIterable<Uint8Array>;
  return (async function* () {
    try {
      for await (const chunk of body) {
        clearTimeout(timer);
        timer = setTimeout(() => stalled.abort(), 60_000);
        yield chunk;
      }
    } catch {
      throw lost();
    } finally {
      clearTimeout(timer);
    }
  })();
}

const showProgress = (part: number) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(part);
};

/** Removes an update's folder, then forgets it: one that is still there (Deska quit first, or it couldn't be removed) is the next launch's to clear. */
async function clearUpdateFolder(staging: string, bundle: string) {
  try {
    await clearStaging(staging, bundle, run, removeFolder);
    // Another update may have started since: its folder stays remembered.
    if (updateState.staging === staging) saveUpdateState({ ...updateState, staging: "" });
  } catch (err) {
    logError(err);
  }
}

/** Update Now: everything up to the restart happens beside the installed app, which stays as it is. */
async function installUpdate(release: Release) {
  const bundle = appBundle();
  if (updating || !release.asset || !bundle) return;
  const mine: { version: string; next: string | null } = (updating = { version: release.version, next: null });
  let staging = "";
  try {
    staging = makeStaging(bundle);
    // Remembered first: whatever ends this run, the next launch clears the folder away.
    saveUpdateState({ ...updateState, staging });
    const url = release.asset.url;
    mine.next = await stageUpdate({
      bundle,
      staging,
      version: release.version,
      asset: release.asset,
      system: process.getSystemVersion(),
      bytes: () => downloadRelease(url),
      run,
      // Above 1 the Dock shows "working", for the checks after the download.
      onProgress: (part) => showProgress(part < 1 ? part : 2),
    });
  } catch (err) {
    log("deska: update: failed");
    logError(err);
    updating = null;
    showProgress(-1);
    if (staging) await clearUpdateFolder(staging, bundle);
    if ((await askSheet(failedSheet(app.getVersion(), installFailure(err)), mainWindow)) === 1) openReleasePage(release.url);
    return;
  }
  showProgress(-1);
  await offerRestart(mine.version, mainWindow);
}

async function offerRestart(version: string, parent?: BrowserWindow | null) {
  if ((await askSheet(readySheet(version), parent)) !== 0) return;
  swapOnQuit = true;
  app.quit();
}

/** Deska is exiting and its database is closed: hand over to the script that waits for the exit and swaps the apps. */
function startSwap() {
  const bundle = appBundle();
  if (!swapOnQuit || !updating?.next || !bundle) return;
  saveUpdateState({ ...updateState, installing: updating.version });
  // A test starts the new app itself, with its throwaway profile.
  const opener = process.env.DESKA_USER_DATA_DIR ? "" : "/usr/bin/open";
  const { cmd, args } = swapCommand({ pid: process.pid, bundle, staging: updateState.staging, next: updating.next, opener });
  spawn(cmd, args, { detached: true, stdio: "ignore", cwd: "/" }).unref();
}

/** After a start that worked: say if the last update didn't, and clear away what it left. */
async function finishUpdate() {
  const bundle = appBundle();
  const { staging } = updateState;
  if (!bundle || (!staging && !updateState.installing)) return;
  const outcome = swapOutcome(updateState, app.getVersion());
  saveUpdateState({ ...updateState, installing: "" });
  if (outcome) log(`deska: update: ${outcome}`);
  await clearUpdateFolder(staging, bundle);
  if (outcome !== "failed") return;
  const reason = "macOS didn't let Deska replace itself. If it asked about managing apps, allow Deska in System Settings › Privacy & Security › App Management, or install the update by hand.";
  if ((await askSheet(failedSheet(app.getVersion(), reason), mainWindow)) === 1) openReleasePage(RELEASES_URL);
}

let checkingForUpdates: Promise<UpdateAnswer> | null = null;

/** Check for Updates…: always answers, in a sheet. Two clicks share one request. */
function checkForUpdates(parent?: BrowserWindow | null): Promise<UpdateAnswer> {
  checkingForUpdates ??= (async () => {
    try {
      const answer = await checkForUpdate(app.getVersion(), fetchRelease);
      // One is on its way or waiting for a restart: that is the news, not a second download.
      if (updating) {
        if (updating.next) await offerRestart(updating.version, parent);
        else await askSheet(downloadingSheet(updating.version), parent);
        return answer;
      }
      if (answer.kind === "available") saveUpdateState({ ...updateState, toldVersion: answer.release.version });
      await showUpdateSheet(answer, parent);
      return answer;
    } finally {
      checkingForUpdates = null;
    }
  })();
  return checkingForUpdates;
}

/**
 * The automatic check: only when it is on, at most once a day, and only while
 * the window is on screen (a sheet must not appear over another app). It
 * speaks up once per new version; a failure and "up to date" are silent.
 */
async function autoUpdateCheck() {
  if (updating || !prefs.autoUpdateCheck || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
  const before = updateState;
  const out = await autoCheck({ on: prefs.autoUpdateCheck, current: app.getVersion(), state: before, now: Date.now(), fetchJson: fetchRelease });
  if (out.state === before) return;
  // While GitHub was answering, Check for Updates… may have told already, or an update started: then nothing is said, and what they stored stays.
  const tell = updating || checkingForUpdates || out.tell?.release.version === updateState.toldVersion || !onScreen(mainWindow) ? null : out.tell;
  saveUpdateState({ ...updateState, checkedAt: out.state.checkedAt, ...(tell && { toldVersion: tell.release.version }) });
  if (tell) await showUpdateSheet(tell, mainWindow);
}

/**
 * First launch from a disk image or Downloads: offer to move to Applications,
 * once. True when the app is moving (it starts again from there).
 */
async function offerMoveToApplications(): Promise<boolean> {
  // A throwaway profile (DESKA_USER_DATA_DIR, the desktop tests) is never asked: nothing would answer, and the build under test must stay where it is.
  if (process.env.DESKA_USER_DATA_DIR) return false;
  const inApplications = process.platform === "darwin" && app.isPackaged ? app.isInApplicationsFolder() : true;
  if (!shouldOfferMove({ platform: process.platform, packaged: app.isPackaged, inApplications, state: updateState })) return false;
  // Remembered before asking: whatever happens next, the question is not asked twice.
  saveUpdateState({ ...updateState, moveOffered: true });
  const { response } = await dialog.showMessageBox({ type: "question", message: MOVE_SHEET.message, detail: MOVE_SHEET.detail, buttons: [...MOVE_SHEET.buttons], defaultId: MOVE_SHEET.defaultId, cancelId: MOVE_SHEET.cancelId });
  if (response !== 0) return false;
  try {
    return app.moveToApplicationsFolder({
      conflictHandler: (conflict) =>
        conflict === "exists" &&
        dialog.showMessageBoxSync({ type: "question", message: "Deska is already in the Applications folder", detail: "Replace that copy with this one?", buttons: ["Replace", "Cancel"], defaultId: 0, cancelId: 1 }) === 0,
    });
  } catch (err) {
    logError(err);
    dialog.showMessageBoxSync({ type: "warning", message: "Deska couldn't be moved", detail: "Quit Deska, then drag it into the Applications folder in Finder.", buttons: ["OK"] });
    return false;
  }
}

// --- deska:// links (DESIGN-PASS-2 §10) ----------------------------------------

/** A link that arrived before the app could show anything: followed once it can. */
let pendingLink: DeepLink | null = null;

/** Show an issue: in the side panel of the window that is open, or on its own page in a new one. */
function showIssue(number: number) {
  if (!server || !booted) return;
  if (!mainWindow || mainWindow.isDestroyed()) return createWindow(server.origin, `/issues/${number}`);
  showMainWindow();
  mainWindow.webContents.send(CHANNELS.openIssue, number);
}

/** Go where a link points. Every case shows something; none of them changes anything. */
function followLink(link: DeepLink) {
  if (!server || !booted) {
    pendingLink = link;
    return;
  }
  if (link.kind === "add") return openQuickAdd(link.text);
  if (link.kind === "task") return showMainWindow(link.id);
  if (link.kind === "issue") return showIssue(link.number);
  openInMain(link.path);
}

/** A link from macOS (`open-url`) or from a second launch. Anything that is not one of the forms is ignored and logged. */
function openLink(raw: unknown) {
  const link = parseDeepLink(raw);
  if (link) return followLink(link);
  // Not the link itself: it may carry someone's text.
  log(`deska: ignored a link that is not a Deska link (${typeof raw === "string" ? raw.length : 0} characters)`);
}

// --- reminders as native notifications (SPEC §4.6) ----------------------------

/** Kept until closed: a Notification that is garbage-collected never reports its click. */
function showMainWindow(taskId?: string) {
  if (!server || !booted) return;
  if (!mainWindow) {
    createWindow(server.origin, taskId ? `/tasks?task=${encodeURIComponent(taskId)}` : "/");
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (taskId) mainWindow.webContents.send(CHANNELS.openTask, taskId);
}

async function runReminderAction(item: ReminderItem, action: ReminderAction) {
  if (!server) return;
  const s = server;
  const secret = launchSecret;
  const req = actionRequest(action, item.taskId, item.occurrence);
  try {
    await localApi(s.origin, secret, req.method, req.path, req.body);
    await localApi(s.origin, secret, "POST", "/api/notifications/read", { ids: [item.notificationId] });
  } catch (e) {
    log(`reminder action failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The native banner for a reminder; the in-app bell already has the list. */
const showReminders = reminderBanner({
  // Not while Deska is in front with Today open: the task is on screen, and the bell has the reminder.
  enabled: () => prefs.notifications && !todayInFront(!!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused(), mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : null),
  showTask: showMainWindow,
  onAction: (item, action) => app.emit("deska:reminder-action" as never, item, action),
  log,
});

// The Mac's accent colour (D-02): every window of the app hears a change. Read once the app is ready.
let accent: AccentWatcher | null = null;

/** macOS posts this when the accent or highlight colour changes in System Settings; light and dark shift it too. */
function watchAccent() {
  const watcher = accentWatcher(
    () => systemPreferences.getAccentColor(),
    (next) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(CHANNELS.accentChanged, next);
    },
  );
  accent = watcher;
  if (process.platform === "darwin") systemPreferences.subscribeNotification("AppleColorPreferencesChangedNotification", () => checkUntilSettled(watcher));
  // The accent is changed in another app (System Settings): coming back to Deska reads it again, whatever was missed.
  app.on("browser-window-focus", () => watcher.check());
  nativeTheme.on("updated", () => {
    checkUntilSettled(watcher);
    // The Deska icon has a dark drawing.
    applyAppIcon();
  });
}

function registerIpc() {
  installIpc({
    appInfo: () => ({ name: app.getName(), version: app.getVersion(), platform: process.platform }),
    fromApp,
    server: () => server,
    prefs: () => prefs,
    setPrefs: (next) => {
      prefs = next;
    },
    savePrefs,
    desktopState,
    // File › Quick Add Task… shows the shortcut: the menu follows a change of it.
    registerShortcut: () => {
      const ok = registerShortcut();
      scheduleMenu();
      return ok;
    },
    applyBadge,
    applyLoginItem,
    applyAppIcon,
    applyTray,
    backupFolderProblem,
    quickWindow: () => quickWindow,
    hideQuickAdd,
    hideMainWindow: () => {
      if (mainWindow && !mainWindow.isDestroyed()) hideWindow(mainWindow);
    },
    mainWindow: () => mainWindow,
    reveal,
    testNotification,
    checkForUpdates: (e) => checkForUpdates(BrowserWindow.fromWebContents(e.sender)),
    autoUpdateCheck: () => void autoUpdateCheck(),
    setMenuState,
    accent: () => accent?.current() ?? null,
    showRowMenu,
    calendar: () => calendar,
    tokenStore,
    aiKeyStore,
    transcribeKeyStore,
    loginPath: () => loginPath,
    setAuthSource,
    setGhSent: (sent) => {
      ghSent = sent;
    },
    applyGh,
    githubAuthStatus,
    readGhToken,
  });
}

async function boot() {
  const [port, resolvedPath] = await Promise.all([freePort(), resolvePath()]);
  loginPath = resolvedPath;
  // 256 bits per launch, never written anywhere (SPEC §2.2).
  const secret = randomBytes(32).toString("hex");
  launchSecret = secret;
  const s = startServerProcess({
    port,
    secret,
    loginPath,
    dev: DEV,
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    repoRoot: path.resolve(__dirname, "..", ".."),
    userData: app.getPath("userData"),
    writes: buildInfo().writes,
    env: process.env,
    entry: path.join(__dirname, "server-entry.js"),
  });
  server = s;
  s.onExit((code) => {
    if (quitting) return;
    showCrash("server", { code });
  });
  s.onReply((m) => {
    if (m?.type === "reminders") return showReminders(m.items);
    if (m?.type === "badge") {
      badgeCount = m.count;
      return applyBadge();
    }
    if (m?.type === "today") {
      today = parseTodaySummary(m.summary);
      return;
    }
    // GitHub refused the GitHub CLI's token: read it again, once (the server asks only once per token).
    if (m?.type === "gh-reread") {
      if (prefs.githubAuthSource === "gh") void applyGh(s, "launch", { force: true, reread: true }).catch(logError);
      return;
    }
    if (m?.type === "ai-key-ack") return aiKeyStore.ack(m.id);
    if (m?.type === "transcribe-key-ack") return transcribeKeyStore.ack(m.id);
    // The server reads calendar data through this one door (CALENDAR-SPEC
    // §2.2). Only reads: the permission request is the page's click.
    if (m?.type === "calendar-request") {
      const id = m.id;
      const cmd = m.cmd;
      const args = { from: m.from, to: m.to, calendarIds: m.calendarIds, eventId: m.eventId };
      void (async () => {
        if (!calendar) throw new Error("calendar helper is not available");
        if (cmd === "status") return calendar.status();
        if (cmd === "calendars") return calendar.calendars();
        if (cmd === "event") return calendar.event(typeof args.eventId === "string" ? args.eventId : "");
        const ids = Array.isArray(args.calendarIds) ? args.calendarIds.filter((x): x is string => typeof x === "string") : [];
        return calendar.events(args.from ?? "", args.to ?? "", ids);
      })().then(
        (result) => s.send({ type: "calendar-result", id, ok: true, result }),
        (error: unknown) => s.send({ type: "calendar-result", id, ok: false, error: error instanceof Error ? error.message.slice(0, 300) : "calendar error" }),
      );
      return;
    }
    if (m?.type === "token-ack") tokenStore.ack(m.id);
  });
  // The second backup folder (D8 follow-up), so the first daily check can copy to it.
  if (prefs.backupFolder) s.send({ type: "backup-mirror", dir: prefs.backupFolder });
  // The token, before the window opens: the first page knows its user. With
  // the GitHub CLI source it is read from `gh` now and never stored.
  const tokenReady = (
    prefs.githubAuthSource === "gh"
      ? applyGh(s, "launch", { force: true }).then(() => undefined)
      : Promise.resolve(tokenStore.read()).then((stored) => (stored ? tokenStore.send(s, stored, { source: "launch", auth: { source: "token" } }) : undefined))
  ).catch(logError);

  // The AI key, if one is stored (SPEC §2.3): memory only in the server.
  const aiKeyReady = Promise.resolve(aiKeyStore.read())
    .then((stored) => (stored ? aiKeyStore.send(s, stored) : undefined))
    .catch(logError);

  // Ramble's transcription key (item 13), if one is stored.
  const transcribeKeyReady = Promise.resolve(transcribeKeyStore.read())
    .then((stored) => (stored ? transcribeKeyStore.send(s, stored) : undefined))
    .catch(logError);

  const ses = session.defaultSession;
  // Nothing reaches the network from the window but the app and GitHub images.
  ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !requestAllowed(details.url, details.resourceType, s.origin) }));
  // Ramble records audio (item 13): the microphone is the one media permission.
  installPermissions(ses);
  // A session cookie (no expiry): HttpOnly keeps it from page scripts,
  // SameSite=Strict from any other site.
  await ses.cookies.set({ url: s.origin, name: LAUNCH_COOKIE, value: secret, httpOnly: true, sameSite: "strict", secure: false });

  await waitForServer(s.origin, secret, DEV ? 180_000 : 60_000);
  await tokenReady;
  await aiKeyReady;
  await transcribeKeyReady;
  await offerRecovery(s.origin, secret, quitNow);
  booted = true;
  // A link started the app: go straight there (Quick Add still gets the window behind it).
  const first = pendingLink;
  pendingLink = null;
  if (first && first.kind !== "add") followLink(first);
  // Opened by "launch at login": stay in the background; the Dock icon opens a window.
  else if (earlyActivation || first || !app.getLoginItemSettings().wasOpenedAtLogin) createWindow(s.origin);
  if (first?.kind === "add") followLink(first);
  void finishUpdate();
  // With the automatic check on: soon after the window is up, then looked at hourly (it runs at most once a day).
  setTimeout(() => void autoUpdateCheck(), 30_000);
  setInterval(() => void autoUpdateCheck(), 60 * 60 * 1000);
  registerShortcut();
  installMenu();
  applyBadge();
  applyLoginItem();
  applyTray();
}

// Back from sleep: sync now (SPEC D5), once the network had a moment.
function onResume() {
  setTimeout(() => {
    // Before boot finished there is nothing to sync: boot syncs on its own.
    const s = server;
    if (!s || !booted) return;
    // The GitHub CLI may have a new token (or none) since the Mac went to sleep.
    const reread = prefs.githubAuthSource === "gh" ? applyGh(s, "launch").then(() => undefined, logError) : Promise.resolve();
    void reread.then(() => s.send({ type: "sync", reason: "wake" }));
  }, WAKE_SYNC_DELAY_MS);
}

app.on("web-contents-created", (_e, contents) => {
  contents.on("will-attach-webview", (e) => e.preventDefault());
  installContextMenu(contents);
});

app.on("window-all-closed", () => {
  // macOS: the app keeps running with no window; the Dock icon reopens it.
});

app.on("activate", () => {
  if (!booted) {
    earlyActivation = true;
    return;
  }
  // A Dock click: the hidden window comes back as it was; with none, a new one opens.
  showMainWindow();
});

app.on("second-instance", (_e, argv) => {
  // A link handed to a second launch (Windows, Linux) is followed here.
  const link = linkInArgv(argv);
  if (link) return openLink(link);
  // Launching Deska again while it runs: bring up a window, also when the
  // last one was closed (the app keeps running without one, SPEC §4.6).
  if (!booted) {
    earlyActivation = true;
    return;
  }
  showMainWindow();
});

// macOS hands a `deska://` link to the running app, or starts the app with it (before it is ready).
app.on("open-url", (e, url) => {
  e.preventDefault();
  openLink(url);
});

app.on("before-quit", (e) => {
  appQuitting = true;
  if (quitting || !server) return;
  // Let the server close the database cleanly before the app exits.
  quitting = true;
  e.preventDefault();
  const s = server;
  const force = setTimeout(() => {
    s.kill();
    app.quit();
  }, 5_000);
  s.onExit(() => {
    clearTimeout(force);
    app.quit();
  });
  s.send({ type: "stop" });
});

app.on("deska:quick-add" as never, () => openQuickAdd());
app.on("deska:reminder-action" as never, ((item: ReminderItem, action: ReminderAction) => void runReminderAction(item, action)) as never);
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  calendar?.stop();
  startSwap();
});

void app.whenReady().then(async () => {
  if (!primaryInstance) return;
  prefs = loadPrefs();
  // Before any window or menu: they open in the appearance last chosen in the app.
  applyAppearance(parseAppearance(readJsonOrQuarantine(appearanceFile())), false);
  applyAppIcon();
  updateState = parseUpdateState(readJsonOrQuarantine(updateStateFile()));
  // Moving starts Deska again from Applications: nothing else is set up in this copy.
  if (await offerMoveToApplications()) return;
  // The packaged app says in its Info.plist that `deska://` is its own (scripts/desktop.mjs); this covers Windows and Linux.
  if (app.isPackaged) app.setAsDefaultProtocolClient(LINK_SCHEME);
  app.setAboutPanelOptions(aboutPanelOptions(app.getVersion(), buildInfo()));
  installMenu();
  registerIpc();
  watchAccent();
  calendar = startCalendar();
  powerMonitor.on("resume", onResume);
  try {
    await boot();
  } catch (e) {
    dialog.showErrorBox("Deska", `Deska could not start: ${e instanceof Error ? e.message : String(e)}`);
    quitNow(1);
  }
});
