// The main process as a whole (desktop/main.ts), with Electron, the local server
// and the macOS update tools stood in for: what goes wrong between two things
// that are each right on their own (an answer that lands late, a hidden window).
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GhRead } from "../../desktop/gh";
import type { ServerMessage, ServerReply } from "../../desktop/bridge";

const h = vi.hoisted(() => ({
  app: null as unknown as InstanceType<typeof import("node:events").EventEmitter> & Record<string, unknown>,
  handlers: new Map<string, (e: unknown, ...args: unknown[]) => unknown>(),
  windows: [] as FakeWindow[],
  dialog: { showMessageBox: vi.fn(), showErrorBox: vi.fn(), showMessageBoxSync: vi.fn(), showOpenDialog: vi.fn() },
  powerMonitor: null as unknown as InstanceType<typeof import("node:events").EventEmitter>,
  sent: [] as ServerMessage[],
  reply: null as null | ((m: ServerReply) => void),
  readGh: vi.fn<() => Promise<GhRead>>(),
  stage: vi.fn<() => Promise<string>>(),
  clear: vi.fn<() => Promise<void>>(),
  staging: vi.fn<() => string>(),
}));

type FakeWindow = EventEmitter & { visible: boolean; webContents: EventEmitter & Record<string, unknown>; show(): void; hide(): void; isVisible(): boolean };

vi.mock("original-fs", () => ({ default: { promises: { rm: vi.fn() } } }));
vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  const ORIGIN = "http://127.0.0.1:";
  class BrowserWindow extends Emitter {
    static getAllWindows = () => h.windows;
    static getFocusedWindow = () => null;
    static fromWebContents = (c: unknown) => h.windows.find((w) => w.webContents === c) ?? null;
    visible = false;
    url = "";
    webContents = Object.assign(new Emitter(), { send: vi.fn(), reload: vi.fn(), setWindowOpenHandler: vi.fn(), getURL: () => this.url });
    constructor() {
      super();
      h.windows.push(this as unknown as FakeWindow);
    }
    loadURL = async (url: string) => {
      if (!url.startsWith(ORIGIN)) throw new Error(`not the app: ${url}`);
      this.url = url;
    };
    show = () => void (this.visible = true);
    hide = () => void (this.visible = false);
    focus = () => {};
    isVisible = () => this.visible;
    isDestroyed = () => false;
    isFocused = () => false;
    isMinimized = () => false;
    isMaximized = () => false;
    isFullScreen = () => false;
    getNormalBounds = () => ({ x: 0, y: 0, width: 1280, height: 840 });
    setPosition = () => {};
    setAlwaysOnTop = () => {};
    setProgressBar = () => {};
  }
  const app = Object.assign(new Emitter(), {
    name: "Deska",
    isPackaged: true,
    setName: () => {},
    setPath: () => {},
    getPath: (what: string) => (what === "exe" ? "/Applications/Deska.app/Contents/MacOS/Deska" : process.env.DESKA_USER_DATA_DIR!),
    getName: () => "Deska",
    getVersion: () => "1.6.2",
    requestSingleInstanceLock: () => true,
    whenReady: async () => {},
    quit: vi.fn(),
    exit: vi.fn(),
    relaunch: vi.fn(),
    setAsDefaultProtocolClient: () => {},
    setAboutPanelOptions: () => {},
    setLoginItemSettings: () => {},
    getLoginItemSettings: () => ({ wasOpenedAtLogin: false }),
    dock: undefined,
  });
  h.app = app as never;
  h.powerMonitor = new Emitter();
  const area = { x: 0, y: 0, width: 1440, height: 875 };
  return {
    app,
    BrowserWindow,
    dialog: h.dialog,
    globalShortcut: { register: () => true, unregisterAll: () => {} },
    ipcMain: { handle: (channel: string, fn: (e: unknown, ...args: unknown[]) => unknown) => h.handlers.set(channel, fn) },
    Menu: { buildFromTemplate: (t: unknown) => ({ t, popup: () => {} }), setApplicationMenu: () => {} },
    nativeImage: {},
    nativeTheme: Object.assign(new Emitter(), { themeSource: "system", shouldUseDarkColors: false }),
    Notification: { isSupported: () => false },
    powerMonitor: h.powerMonitor,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
    screen: { getAllDisplays: () => [{ workArea: area }], getPrimaryDisplay: () => ({ workArea: area }), getDisplayNearestPoint: () => ({ workArea: area }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    session: { defaultSession: { webRequest: { onBeforeRequest: () => {} }, setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, cookies: { set: async () => {} } } },
    shell: { openExternal: vi.fn(async () => {}), openPath: vi.fn(async () => "") },
    systemPreferences: { getAccentColor: () => "007affff", getUserDefault: () => null, subscribeNotification: () => {} },
    Tray: class {},
  };
});
vi.mock("../../desktop/server-process", () => ({
  waitForServer: async () => {},
  startServerProcess: ({ port }: { port: number }) => ({
    origin: `http://127.0.0.1:${port}`,
    send: (m: ServerMessage) => {
      h.sent.push(m);
      if (m.type === "token") queueMicrotask(() => h.reply?.({ type: "token-ack", id: m.id }));
    },
    onReply: (fn: (m: ServerReply) => void) => void (h.reply = fn),
    kill: () => {},
    onExit: () => {},
  }),
}));
vi.mock("../../desktop/recovery", () => ({ localApi: vi.fn(async () => ({})), offerRecovery: async () => {} }));
vi.mock("../../desktop/gh", async (original) => ({ ...(await original<object>()), resolveLoginPath: async () => "/usr/bin", readGhToken: h.readGh, readGhLogin: async () => null }));
vi.mock("../../desktop/update-install", async (original) => ({ ...(await original<object>()), installBlocker: () => null, makeStaging: h.staging, stageUpdate: h.stage, clearStaging: h.clear }));

const RELEASES = "https://github.com/gunzaj/deska/releases";
const release = JSON.stringify({
  tag_name: "v1.6.3", name: "Deska 1.6.3", html_url: `${RELEASES}/tag/v1.6.3`, body: "", draft: false, prerelease: false,
  assets: [{ name: "Deska-1.6.3-universal.dmg", size: 10, digest: `sha256:${"a".repeat(64)}`, browser_download_url: `${RELEASES}/download/v1.6.3/Deska-1.6.3-universal.dmg` }],
});

let dir: string;
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const updateState = () => JSON.parse(readFileSync(path.join(dir, "update-state.json"), "utf8")) as { staging: string; toldVersion: string; checkedAt: number };
/** Starts the app and waits for its window. */
async function start(files: Record<string, unknown> = {}) {
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), JSON.stringify(body));
  await import("../../desktop/main");
  await vi.waitFor(() => expect(h.windows).toHaveLength(1), { timeout: 4_000 });
  await settle();
  const win = h.windows[0]!;
  win.emit("ready-to-show");
  return win;
}
/** The page calls the bridge. */
const invoke = (win: FakeWindow, channel: string, ...args: unknown[]) => h.handlers.get(channel)!({ sender: win.webContents, senderFrame: { url: (win.webContents.getURL as () => string)() } }, ...args);
const messages = () => h.dialog.showMessageBox.mock.calls.map((c) => (c.at(-1) as { message: string }).message);

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "deska-main-"));
  vi.stubEnv("DESKA_USER_DATA_DIR", dir);
  vi.stubEnv("DESKA_TEST_RELEASE", release);
  vi.spyOn(console, "log").mockImplementation(() => {});
  // What Electron adds to `process`; there is no calendar helper in that folder.
  Object.assign(process, { resourcesPath: dir, getSystemVersion: () => "15.1" });
  vi.resetModules();
  h.windows.length = 0;
  h.sent.length = 0;
  h.handlers.clear();
  for (const f of [h.dialog.showMessageBox, h.readGh, h.stage, h.clear, h.staging]) f.mockReset();
  h.clear.mockResolvedValue(undefined);
  h.staging.mockReturnValue("/Applications/.Deska-update-abc123");
});
afterEach(() => {
  for (const key of ["resourcesPath", "getSystemVersion"]) Reflect.deleteProperty(process, key);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("Update Now, between its steps", () => {
  it("the window closed while it downloads: the question stands alone, not on a hidden window", async () => {
    const win = await start();
    let ready = (_next: string) => {};
    h.stage.mockReturnValue(new Promise((r) => (ready = r)));
    h.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 }).mockResolvedValue({ response: 1 });
    await invoke(win, "deska:desktop-check-updates");
    expect(h.dialog.showMessageBox.mock.calls[0]![0]).toBe(win);
    win.hide();
    ready("/Applications/.Deska-update-abc123/Deska.app");
    await settle();
    expect(messages()).toEqual(["Deska 1.6.3 is available", "Deska 1.6.3 is ready to install"]);
    expect(h.dialog.showMessageBox.mock.calls[1]).toHaveLength(1);
  });

  it("an automatic check that answers late forgets nothing and doesn't ask again", async () => {
    vi.stubEnv("DESKA_TEST_RELEASE", undefined);
    const win = await start();
    const answers: (() => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise((r) => answers.push(() => r({ status: 200, json: async () => JSON.parse(release) as unknown }))));
    try {
      h.stage.mockReturnValue(new Promise(() => {}));
      h.dialog.showMessageBox.mockResolvedValue({ response: 0 });
      // Settings: the automatic check is turned on, and Check for Updates… pressed right after.
      invoke(win, "deska:desktop-set", { autoUpdateCheck: true });
      const asked = invoke(win, "deska:desktop-check-updates");
      await settle();
      answers[1]!();
      await asked;
      expect(updateState().staging).toBe("/Applications/.Deska-update-abc123");
      answers[0]!();
      await settle();
      expect(updateState()).toMatchObject({ staging: "/Applications/.Deska-update-abc123", toldVersion: "1.6.3" });
      expect(updateState().checkedAt).toBeGreaterThan(0);
      expect(messages()).toEqual(["Deska 1.6.3 is available"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an update folder that is not gone yet is still remembered for the next launch", async () => {
    let cleared = () => {};
    h.clear.mockReturnValue(new Promise((r) => (cleared = r)));
    await start({ "update-state.json": { staging: "/Applications/.Deska-update-old123" } });
    expect(updateState().staging).toBe("/Applications/.Deska-update-old123");
    cleared();
    await settle();
    expect(updateState().staging).toBe("");
  });
});

describe("the GitHub CLI's token", () => {
  it("a read that ends after Disconnect GitHub does not sign in again", async () => {
    h.readGh.mockResolvedValueOnce({ state: "ok", token: "first" });
    const win = await start({ "desktop-prefs.json": { githubAuthSource: "gh" } });
    let read = (_r: GhRead) => {};
    h.readGh.mockReturnValue(new Promise((r) => (read = r)));
    // GitHub refused the token: main reads it again, and the person disconnects meanwhile.
    h.reply!({ type: "gh-reread" });
    await invoke(win, "deska:token-clear");
    read({ state: "ok", token: "second" });
    await settle();
    expect(h.sent.filter((m) => m.type === "token").map((m) => m.token)).toEqual(["first", null]);
  });
});

describe("a pasted token GitHub refuses", () => {
  // Obviously fake; assembled so no token-shaped literal is committed.
  const token = (name: string) => ["github", "pat", "TEST", name, "0".repeat(24)].join("_");
  const sent = () => h.sent.filter((m) => m.type === "token").map((m) => [m.token, m.auth?.source]);
  const stored = () => readFileSync(path.join(dir, "github-token.bin"), "utf8");
  const prefs = () => JSON.parse(readFileSync(path.join(dir, "desktop-prefs.json"), "utf8")) as { githubAuthSource: string };

  it("gives way to the token that was there before", async () => {
    const win = await start();
    await invoke(win, "deska:token-set", token("GOOD"));
    await invoke(win, "deska:token-set", token("BAD"));
    const answer = await invoke(win, "deska:token-restore");
    expect(stored()).toBe(token("GOOD"));
    expect(sent()).toEqual([[token("GOOD"), "token"], [token("BAD"), "token"], [token("GOOD"), "token"]]);
    // The page hears that a token is stored, never which.
    expect(answer).toEqual({ stored: true, encryptionAvailable: true });
  });

  it("gives way to the GitHub CLI's login, and the refused token leaves the disk", async () => {
    h.readGh.mockResolvedValue({ state: "ok", token: "cli" });
    const win = await start({ "desktop-prefs.json": { githubAuthSource: "gh" } });
    await invoke(win, "deska:token-set", token("BAD"));
    expect(await invoke(win, "deska:token-restore")).toMatchObject({ stored: false });
    expect(prefs().githubAuthSource).toBe("gh");
    expect(sent()).toEqual([["cli", "gh"], [token("BAD"), "token"], ["cli", "gh"]]);
  });

  it("is deleted when there was none before", async () => {
    const win = await start();
    await invoke(win, "deska:token-set", token("BAD"));
    expect(await invoke(win, "deska:token-restore")).toMatchObject({ stored: false });
    expect(sent().at(-1)).toEqual([null, "token"]);
  });

  it("a disconnected token does not come back", async () => {
    const win = await start();
    await invoke(win, "deska:token-set", token("GOOD"));
    await invoke(win, "deska:token-set", token("NEXT"));
    await invoke(win, "deska:token-clear");
    expect(await invoke(win, "deska:token-restore")).toMatchObject({ stored: false });
    expect(sent().at(-1)).toEqual([null, "token"]);
  });
});

describe("a window that stopped", () => {
  it("while hidden: the sheet is not put on it", async () => {
    const win = await start();
    h.dialog.showMessageBox.mockResolvedValue({ response: 0 });
    win.hide();
    win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 5 });
    await settle();
    expect(messages()).toEqual(["Deska stopped unexpectedly"]);
    expect(h.dialog.showMessageBox.mock.calls[0]).toHaveLength(1);
  });
});
