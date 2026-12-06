// Electron main process (SPEC §2). Starts the local Next.js server in a
// utilityProcess on 127.0.0.1 and a random free port, sets the per-launch
// secret cookie on the window session, and opens the window on that origin.
// Navigation is locked to the app; https://github.com/ opens in the default
// browser; every other URL and request is blocked (§2.2).
import { randomBytes } from "node:crypto";
import { accessSync, constants as fsConstants, existsSync, readFileSync, statSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { app, BrowserWindow, dialog, globalShortcut, Menu, nativeImage, nativeTheme, Notification, powerMonitor, screen, session, shell, type IpcMainInvokeEvent, type WebContents } from "electron";
import { CHANNELS, DEFAULT_DESKTOP_PREFS, type DesktopPrefs, type HistoryStepSource, type DesktopState, type GithubAuthStatus, type ReminderAction, type ReminderItem } from "./bridge";
import { CalendarHelper } from "./calendar";
import { fallbackPath, readGhLogin, readGhToken, resolveLoginPath, type GhRead } from "./gh";
import { aboutDetails, parseBuildInfo, RELEASES_URL, type BuildInfo } from "./about";
import { readJsonOrQuarantine, writeAtomic } from "./atomic";
import { textContextMenu } from "./context-menu";
import { menuTemplate } from "./menu";
import { DEFAULT_MENU_STATE, isMenuCommand, parseCommandArg, type Appearance, type MenuCommand, type MenuState } from "./menu-state";
import { rowMenuTemplate, type RowMenuItem, type RowMenuPick } from "./row-menus";
import { classifyUrl, historyStepOf, opensExternally, requestAllowed } from "./navigation";
import { parseDesktopPrefs } from "./prefs";
import { actionRequest } from "./reminder-notification";
import { secretStore } from "./secrets";
import { installPermissions } from "./permissions";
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

function showAbout() {
  const d = aboutDetails(app.getVersion(), buildInfo());
  const opts = { type: "info" as const, title: d.title, message: d.message, detail: d.detail, buttons: [d.releasesButton, "OK"], defaultId: 1, cancelId: 1, noLink: true };
  void (mainWindow ? dialog.showMessageBox(mainWindow, opts) : dialog.showMessageBox(opts)).then((r) => {
    if (r.response === 0) void shell.openExternal(RELEASES_URL);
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
        showAbout,
        historyStep: (dir) => historyStep(dir, "menu"),
        run: runInPage,
        quickAdd: openQuickAdd,
        showWindow: () => showMainWindow(),
        showBackups: () => void shell.openPath(path.join(app.getPath("userData"), DEV ? "backups-dev" : "backups")),
        openHelp: (page) => void shell.openExternal(HELP_URLS[page]),
      }),
    ),
  );
}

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
      // The quick-add window must not turn into the whole app.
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
  return { prefs, shortcutActive, notificationsSupported: Notification.isSupported(), canLaunchAtLogin: canLaunchAtLogin() };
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
 * Dock after quitting keep the packaged icon (Coral): changing the bundle
 * would break a future signature. A missing file is skipped, never fatal.
 */
function applyAppIcon() {
  if (process.platform !== "darwin" || !app.dock) return;
  // Packaged: Contents/Resources/app-icons. Dev (desktop/dist) and staged
  // (desktop/build/app) runs read the source folder.
  const dirs = app.isPackaged
    ? [path.join(process.resourcesPath, "app-icons")]
    : [path.resolve(__dirname, "..", "assets", "app-icons"), path.resolve(__dirname, "..", "..", "assets", "app-icons")];
  const file = dirs.map((d) => path.join(d, `${prefs.appIcon}.png`)).find((f) => existsSync(f));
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
}

function applyLoginItem() {
  if (canLaunchAtLogin()) app.setLoginItemSettings({ openAtLogin: prefs.launchAtLogin });
}

// --- quick add window (SPEC §4.6) ------------------------------------------------

let quickWindow: BrowserWindow | null = null;

/** A small floating window over whatever app is in front; Enter saves and closes, Esc closes. */
function openQuickAdd() {
  if (!server || !booted) return;
  if (quickWindow && !quickWindow.isDestroyed()) {
    quickWindow.show();
    quickWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 600,
    height: 170,
    useContentSize: true,
    title: "Quick add",
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    webPreferences: webPreferences(),
  });
  lockDown(win.webContents, server.origin);
  win.setAlwaysOnTop(true, "floating");
  // `visibleOnFullScreen` makes macOS briefly turn Deska into a background app, which hides
  // an open main window. Only use it when there is no main window on screen to hide.
  const mainOnScreen = !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized();
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: !mainOnScreen });
  win.once("ready-to-show", () => {
    win.show();
    win.focus();
    app.focus({ steal: true });
  });
  win.on("closed", () => {
    if (quickWindow === win) quickWindow = null;
  });
  void win.loadURL(`${server.origin}/quick-add`);
  quickWindow = win;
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
  const req = actionRequest(action, item.taskId);
  try {
    await localApi(s.origin, secret, req.method, req.path, req.body);
    await localApi(s.origin, secret, "POST", "/api/notifications/read", { ids: [item.notificationId] });
  } catch (e) {
    log(`reminder action failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The native banner for a reminder; the in-app bell already has the list. */
const showReminders = reminderBanner({
  enabled: () => prefs.notifications,
  showTask: showMainWindow,
  onAction: (item, action) => app.emit("deska:reminder-action" as never, item, action),
  log,
});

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
    backupFolderProblem,
    quickWindow: () => quickWindow,
    mainWindow: () => mainWindow,
    setMenuState,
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
    dialog.showErrorBox("Deska", `The local server stopped unexpectedly (exit code ${code ?? "unknown"}).`);
    quitNow(1);
  });
  s.onReply((m) => {
    if (m?.type === "reminders") return showReminders(m.items);
    if (m?.type === "badge") {
      badgeCount = m.count;
      return applyBadge();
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
  // Opened by "launch at login": stay in the background; the Dock icon opens a window.
  if (earlyActivation || !app.getLoginItemSettings().wasOpenedAtLogin) createWindow(s.origin);
  registerShortcut();
  installMenu();
  applyBadge();
  applyLoginItem();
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

app.on("second-instance", () => {
  // Launching Deska again while it runs: bring up a window, also when the
  // last one was closed (the app keeps running without one, SPEC §4.6).
  if (!booted) {
    earlyActivation = true;
    return;
  }
  showMainWindow();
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

app.on("deska:quick-add" as never, openQuickAdd);
app.on("deska:reminder-action" as never, ((item: ReminderItem, action: ReminderAction) => void runReminderAction(item, action)) as never);
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  calendar?.stop();
});

void app.whenReady().then(async () => {
  if (!primaryInstance) return;
  prefs = loadPrefs();
  // Before any window or menu: they open in the appearance last chosen in the app.
  applyAppearance(parseAppearance(readJsonOrQuarantine(appearanceFile())), false);
  applyAppIcon();
  installMenu();
  registerIpc();
  calendar = startCalendar();
  powerMonitor.on("resume", onResume);
  try {
    await boot();
  } catch (e) {
    dialog.showErrorBox("Deska", `Deska could not start: ${e instanceof Error ? e.message : String(e)}`);
    quitNow(1);
  }
});
