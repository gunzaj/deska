// Every channel the page may call. The handlers decide what the bridge does;
// main decides what the app is, so all of that comes in through `IpcDeps`.
import type { UpdateAnswer } from "./update";
import { BrowserWindow, dialog, ipcMain, Notification, safeStorage, shell, type IpcMainInvokeEvent } from "electron";
import { AI_KEY, CHANNELS, CLASSIC_TOKEN, FINE_GRAINED_TOKEN, type DesktopPrefs, type DesktopState, type GithubAuthStatus } from "./bridge";
import type { CalendarHelper } from "./calendar";
import type { GhRead } from "./gh";
import { parseMenuState, type MenuState } from "./menu-state";
import { parseRowMenu, type RowMenuItem, type RowMenuPick } from "./row-menus";
import { parsePrefsPatch } from "./prefs";
import type { SecretStore } from "./secrets";
import type { Server } from "./server-process";

export type IpcDeps = {
  appInfo: () => { name: string; version: string; platform: NodeJS.Platform };
  /** Only the app's own pages may use the bridge. */
  fromApp: (e: IpcMainInvokeEvent) => boolean;
  server: () => Server | null;
  prefs: () => DesktopPrefs;
  setPrefs: (next: DesktopPrefs) => void;
  savePrefs: () => void;
  desktopState: () => DesktopState;
  registerShortcut: () => boolean;
  applyBadge: () => void;
  applyLoginItem: () => void;
  applyAppIcon: () => void;
  /** The menu bar icon follows its pref. */
  applyTray: () => void;
  backupFolderProblem: (dir: string) => string | null;
  quickWindow: () => BrowserWindow | null;
  hideQuickAdd: () => void;
  mainWindow: () => BrowserWindow | null;
  settingsWindow: () => BrowserWindow | null;
  /** Open the Settings window, at a page under /settings when one is given. Main checks the path. */
  openSettings: (path?: unknown) => void;
  resizeSettings: (height: number) => void;
  /** Show a page of the app in the main window. Main checks the path. */
  openInMain: (path: unknown) => void;
  reveal: (what: unknown) => void;
  testNotification: () => boolean;
  /** Check for Updates…, asked from this window: the sheet opens on it. */
  checkForUpdates: (e: IpcMainInvokeEvent) => Promise<UpdateAnswer>;
  /** The automatic check was just turned on: look now rather than tomorrow. */
  autoUpdateCheck: () => void;
  /** The main window's page said what applies now: the menu bar follows. */
  setMenuState: (state: MenuState) => void;
  /** The Mac's accent colour as `#rrggbb`, or null (D-02). */
  accent: () => string | null;
  /** Show a row's right-click menu in the main window; resolves with the choice, or null. */
  showRowMenu: (items: RowMenuItem[]) => Promise<RowMenuPick | null>;
  calendar: () => CalendarHelper | null;
  tokenStore: SecretStore;
  aiKeyStore: SecretStore;
  transcribeKeyStore: SecretStore;
  loginPath: () => string;
  setAuthSource: (source: DesktopPrefs["githubAuthSource"]) => void;
  setGhSent: (sent: { state: GhRead["state"]; token: string | null } | null) => void;
  applyGh: (s: Server, source: "launch" | "user", opts?: { force?: boolean; reread?: boolean }) => Promise<GhRead>;
  githubAuthStatus: (known?: GhRead, withLogin?: boolean) => Promise<GithubAuthStatus>;
  readGhToken: (path: string) => Promise<GhRead>;
};

export function registerIpc(d: IpcDeps): void {
  ipcMain.handle(CHANNELS.appInfo, (e) => (d.fromApp(e) ? d.appInfo() : null));
  ipcMain.handle(CHANNELS.notify, (e, n: { title?: unknown; body?: unknown }) => {
    if (!d.fromApp(e) || !Notification.isSupported()) return;
    const title = String(n?.title ?? "").slice(0, 200);
    const body = typeof n?.body === "string" ? n.body.slice(0, 1000) : undefined;
    if (title) new Notification({ title, body }).show();
  });
  // Errors thrown here reach the page as the rejection message: they never
  // include the token.
  ipcMain.handle(CHANNELS.tokenSet, async (e, token: unknown) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return d.tokenStore.status();
    const value = typeof token === "string" ? token.trim() : "";
    if (!FINE_GRAINED_TOKEN.test(value) && !CLASSIC_TOKEN.test(value)) throw new Error("Deska needs a GitHub personal access token. It starts with github_pat_ (fine-grained) or ghp_ (classic).");
    if (!safeStorage.isEncryptionAvailable()) throw new Error("The system keychain is not available.");
    d.tokenStore.write(value);
    d.setAuthSource("token");
    await d.tokenStore.send(server, value, { source: "user", auth: { source: "token" } });
    return d.tokenStore.status();
  });
  ipcMain.handle(CHANNELS.tokenClear, async (e) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return d.tokenStore.status();
    // "Disconnect GitHub": the stored token goes, and the GitHub CLI source is
    // turned off (the CLI itself stays logged in).
    d.tokenStore.clear();
    d.setAuthSource("token");
    await d.tokenStore.send(server, null, { source: "user", auth: { source: "token" } });
    return d.tokenStore.status();
  });
  // Errors thrown here reach the page as the rejection message: never the key.
  ipcMain.handle(CHANNELS.aiKeySet, async (e, key: unknown) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return d.aiKeyStore.status();
    const value = typeof key === "string" ? key.trim() : "";
    if (!AI_KEY.test(value)) throw new Error("That does not look like an API key (8–512 characters, no spaces).");
    if (!safeStorage.isEncryptionAvailable()) throw new Error("The system keychain is not available.");
    d.aiKeyStore.write(value);
    await d.aiKeyStore.send(server, value);
    return d.aiKeyStore.status();
  });
  ipcMain.handle(CHANNELS.aiKeyClear, async (e) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return d.aiKeyStore.status();
    d.aiKeyStore.clear();
    await d.aiKeyStore.send(server, null);
    return d.aiKeyStore.status();
  });
  ipcMain.handle(CHANNELS.aiKeyStatus, (e) => (d.fromApp(e) ? d.aiKeyStore.status() : null));
  ipcMain.handle(CHANNELS.transcribeKeySet, async (e, key: unknown) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return d.transcribeKeyStore.status();
    const value = typeof key === "string" ? key.trim() : "";
    if (!AI_KEY.test(value)) throw new Error("That does not look like an API key (8–512 characters, no spaces).");
    if (!safeStorage.isEncryptionAvailable()) throw new Error("The system keychain is not available.");
    d.transcribeKeyStore.write(value);
    await d.transcribeKeyStore.send(server, value);
    return d.transcribeKeyStore.status();
  });
  ipcMain.handle(CHANNELS.transcribeKeyClear, async (e) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return d.transcribeKeyStore.status();
    d.transcribeKeyStore.clear();
    await d.transcribeKeyStore.send(server, null);
    return d.transcribeKeyStore.status();
  });
  ipcMain.handle(CHANNELS.transcribeKeyStatus, (e) => (d.fromApp(e) ? d.transcribeKeyStore.status() : null));
  ipcMain.handle(CHANNELS.githubStatus, (e) => (d.fromApp(e) ? d.githubAuthStatus() : null));
  ipcMain.handle(CHANNELS.githubUseCli, async (e) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return null;
    const read = await d.readGhToken(d.loginPath());
    // Nothing to switch to: the page shows what is wrong with the CLI.
    if (read.state !== "ok") return d.githubAuthStatus(read);
    // The stored token goes first: with this source nothing of the token is on disk.
    d.tokenStore.clear();
    d.setAuthSource("gh");
    await d.tokenStore.send(server, read.token, { source: "user", auth: { source: "gh", cli: "ok" } });
    d.setGhSent({ state: "ok", token: read.token });
    return d.githubAuthStatus(read);
  });
  ipcMain.handle(CHANNELS.githubRecheck, async (e) => {
    const server = d.server();
    if (!d.fromApp(e) || !server) return null;
    return d.githubAuthStatus(d.prefs().githubAuthSource === "gh" ? await d.applyGh(server, "launch", { force: true }) : undefined, false);
  });
  ipcMain.handle(CHANNELS.tokenStatus, (e) => (d.fromApp(e) ? d.tokenStore.status() : null));
  ipcMain.handle(CHANNELS.desktopGet, (e) => (d.fromApp(e) ? d.desktopState() : null));
  ipcMain.handle(CHANNELS.desktopSet, (e, raw: unknown) => {
    if (!d.fromApp(e)) return null;
    const { patch, error: refused } = parsePrefsPatch(raw);
    const before = d.prefs();
    d.setPrefs({ ...before, ...patch });
    let error = refused;
    if (patch.shortcut !== undefined && !d.registerShortcut()) {
      // Keep what worked: an unusable shortcut must not leave the person with none.
      d.setPrefs({ ...d.prefs(), shortcut: before.shortcut });
      d.registerShortcut();
      error = "That shortcut is taken by another app or not allowed by macOS. Pick another.";
    }
    d.savePrefs();
    d.applyBadge();
    d.applyLoginItem();
    if (d.prefs().appIcon !== before.appIcon) d.applyAppIcon();
    if (d.prefs().menuBarIcon !== before.menuBarIcon) d.applyTray();
    if (d.prefs().autoUpdateCheck && !before.autoUpdateCheck) d.autoUpdateCheck();
    return { state: d.desktopState(), error };
  });
  /** Applies a new second backup folder ("" = none): stored, then handed to the server, which copies to it. */
  const setBackupFolder = (dir: string, error: string | null = null) => {
    d.setPrefs({ ...d.prefs(), backupFolder: dir });
    d.savePrefs();
    d.server()?.send({ type: "backup-mirror", dir: dir || null });
    return { state: d.desktopState(), error };
  };
  ipcMain.handle(CHANNELS.backupFolderChoose, async (e) => {
    if (!d.fromApp(e)) return null;
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const options = { title: "Choose a second folder for backups", buttonLabel: "Use this folder", properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const dir = picked.filePaths[0];
    if (picked.canceled || !dir) return { state: d.desktopState(), error: null };
    const problem = d.backupFolderProblem(dir);
    return problem ? { state: d.desktopState(), error: problem } : setBackupFolder(dir);
  });
  ipcMain.handle(CHANNELS.backupFolderClear, (e) => (d.fromApp(e) ? setBackupFolder("") : null));
  ipcMain.handle(CHANNELS.quickAddClose, (e) => {
    const quick = d.quickWindow();
    // Hidden, not closed: the next open is instant and the text typed so far is kept (§7.1).
    if (d.fromApp(e) && quick && !quick.isDestroyed() && e.sender === quick.webContents) d.hideQuickAdd();
  });
  ipcMain.handle(CHANNELS.desktopTestNotification, (e) => (d.fromApp(e) ? d.testNotification() : false));
  ipcMain.handle(CHANNELS.desktopCheckUpdates, (e) => (d.fromApp(e) ? d.checkForUpdates(e) : null));
  ipcMain.handle(CHANNELS.desktopReveal, (e, what: unknown) => {
    if (d.fromApp(e)) d.reveal(what);
  });
  // Settings is its own window (D-09). Any page of the app may ask for it.
  ipcMain.handle(CHANNELS.settingsOpen, (e, path: unknown) => {
    if (d.fromApp(e)) d.openSettings(path);
  });
  const fromSettings = (e: IpcMainInvokeEvent) => {
    const win = d.settingsWindow();
    return d.fromApp(e) && !!win && !win.isDestroyed() && e.sender === win.webContents;
  };
  ipcMain.handle(CHANNELS.settingsResize, (e, height: unknown) => {
    if (fromSettings(e) && typeof height === "number" && Number.isFinite(height)) d.resizeSettings(height);
  });
  ipcMain.handle(CHANNELS.settingsOpenInMain, (e, path: unknown) => {
    if (fromSettings(e)) d.openInMain(path);
  });
  // The menu bar follows the main window only: the quick-add window has no say in it.
  ipcMain.handle(CHANNELS.menuState, (e, raw: unknown) => {
    const main = d.mainWindow();
    if (!d.fromApp(e) || !main || main.isDestroyed() || e.sender !== main.webContents) return;
    d.setMenuState(parseMenuState(raw));
  });
  ipcMain.handle(CHANNELS.accentGet, (e) => (d.fromApp(e) ? d.accent() : null));
  ipcMain.handle(CHANNELS.contextMenu, (e, raw: unknown) => {
    const main = d.mainWindow();
    if (!d.fromApp(e) || !main || main.isDestroyed() || e.sender !== main.webContents) return null;
    const items = parseRowMenu(raw);
    return items.length ? d.showRowMenu(items) : null;
  });
  ipcMain.handle(CHANNELS.quickAddResize, (e, height: unknown) => {
    const quick = d.quickWindow();
    if (!d.fromApp(e) || !quick || quick.isDestroyed() || e.sender !== quick.webContents) return;
    if (typeof height !== "number" || !Number.isFinite(height)) return;
    const [w] = quick.getContentSize();
    quick.setContentSize(w ?? 600, Math.round(Math.min(Math.max(height, 160), 480)));
  });
  // Calendar (CALENDAR-SPEC §6): the permission state, the one prompt, and
  // two macOS hand-overs. No event data crosses the bridge.
  ipcMain.handle(CHANNELS.calendarStatus, (e) => {
    const calendar = d.calendar();
    return d.fromApp(e) ? (calendar ? calendar.status() : Promise.resolve("unavailable")) : null;
  });
  ipcMain.handle(CHANNELS.calendarConnect, (e) => {
    const calendar = d.calendar();
    return d.fromApp(e) && calendar ? calendar.requestAccess() : "unavailable";
  });
  ipcMain.handle(CHANNELS.calendarOpenEvent, async (e, id: unknown) => {
    if (!d.fromApp(e) || typeof id !== "string" || !id || id.length > 500) return false;
    // The documented EventKit hand-over; Calendar.app opens the event.
    await shell.openExternal(`ical://ekevent/${encodeURIComponent(id)}`);
    return true;
  });
  ipcMain.handle(CHANNELS.calendarOpenSettings, async (e) => {
    if (!d.fromApp(e)) return;
    await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars");
  });
}
