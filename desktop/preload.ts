// The renderer's only door into the main process (SPEC §2.2). Runs sandboxed:
// it may require nothing but "electron", so the channel names are literals
// checked against bridge.ts at compile time.
import { contextBridge, ipcRenderer } from "electron";
import type { CHANNELS, DeskaBridge } from "./bridge";

type Channel = (typeof CHANNELS)[keyof typeof CHANNELS];
const invoke = <T>(channel: Channel, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<T>;

const bridge: DeskaBridge = {
  appInfo: () => invoke("deska:app-info"),
  notify: (n) => invoke("deska:notify", { title: String(n?.title ?? ""), body: n?.body === undefined ? undefined : String(n.body) }),
  desktop: {
    get: () => invoke("deska:desktop-get"),
    set: (patch) => invoke("deska:desktop-set", patch && typeof patch === "object" ? { ...patch } : {}),
    chooseBackupFolder: () => invoke("deska:backup-folder-choose"),
    clearBackupFolder: () => invoke("deska:backup-folder-clear"),
    testNotification: () => invoke("deska:desktop-test-notification"),
    reveal: (what) => invoke("deska:desktop-reveal", String(what)),
    checkForUpdates: () => invoke("deska:desktop-check-updates"),
  },
  settings: {
    open: (path) => invoke("deska:settings-open", path === undefined ? undefined : String(path)),
    resize: (height) => invoke("deska:settings-resize", Number(height)),
    openInMain: (path) => invoke("deska:settings-open-in-main", String(path)),
  },
  onNavigate: (listener) => {
    const handler = (_e: unknown, path: unknown) => typeof path === "string" && path.startsWith("/") && listener(path);
    ipcRenderer.on("deska:navigate", handler);
    return () => void ipcRenderer.removeListener("deska:navigate", handler);
  },
  quickAdd: { close: () => invoke("deska:quick-add-close"), resize: (height) => invoke("deska:quick-add-resize", Number(height)) },
  onOpenTask: (listener) => {
    const handler = (_e: unknown, id: unknown) => typeof id === "string" && listener(id);
    ipcRenderer.on("deska:open-task", handler);
    return () => void ipcRenderer.removeListener("deska:open-task", handler);
  },
  onOpenIssue: (listener) => {
    const handler = (_e: unknown, n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && listener(n);
    ipcRenderer.on("deska:open-issue", handler);
    return () => void ipcRenderer.removeListener("deska:open-issue", handler);
  },
  onHistoryStep: (listener) => {
    const handler = (_e: unknown, dir: unknown, from: unknown) => {
      if ((dir === 1 || dir === -1) && (from === "menu" || from === "gesture")) listener(dir, from);
    };
    ipcRenderer.on("deska:history-step", handler);
    return () => void ipcRenderer.removeListener("deska:history-step", handler);
  },
  menu: {
    setState: (state) => invoke("deska:menu-state", state && typeof state === "object" ? { ...state } : {}),
    onCommand: (listener) => {
      // Main sends only listed commands; the page's own runner ignores anything else.
      const handler = (_e: unknown, command: unknown, arg: unknown) => {
        if (typeof command === "string") listener(command as Parameters<typeof listener>[0], typeof arg === "string" ? arg : undefined);
      };
      ipcRenderer.on("deska:menu-command", handler);
      return () => void ipcRenderer.removeListener("deska:menu-command", handler);
    },
  },
  onWindowActive: (listener) => {
    const handler = (_e: unknown, active: unknown) => listener(active !== false);
    ipcRenderer.on("deska:window-active", handler);
    return () => void ipcRenderer.removeListener("deska:window-active", handler);
  },
  accent: {
    get: () => invoke("deska:accent-get"),
    onChange: (listener) => {
      const handler = (_e: unknown, accent: unknown) => listener(typeof accent === "string" ? accent : null);
      ipcRenderer.on("deska:accent-changed", handler);
      return () => void ipcRenderer.removeListener("deska:accent-changed", handler);
    },
  },
  token: {
    set: (token) => invoke("deska:token-set", String(token)),
    clear: () => invoke("deska:token-clear"),
    status: () => invoke("deska:token-status"),
  },
  aiKey: {
    set: (key) => invoke("deska:ai-key-set", String(key)),
    clear: () => invoke("deska:ai-key-clear"),
    status: () => invoke("deska:ai-key-status"),
  },
  transcribeKey: {
    set: (key) => invoke("deska:transcribe-key-set", String(key)),
    clear: () => invoke("deska:transcribe-key-clear"),
    status: () => invoke("deska:transcribe-key-status"),
  },
  contextMenu: { show: (items) => invoke("deska:context-menu", Array.isArray(items) ? items : []) },
  github: {
    status: () => invoke("deska:github-status"),
    useCli: () => invoke("deska:github-use-cli"),
    recheck: () => invoke("deska:github-recheck"),
  },
  calendar: {
    status: () => invoke("deska:calendar-status"),
    connect: () => invoke("deska:calendar-connect"),
    openEvent: (id) => invoke("deska:calendar-open-event", String(id)),
    openSettings: () => invoke("deska:calendar-open-settings"),
    onChanged: (listener) => {
      const handler = () => listener();
      ipcRenderer.on("deska:calendar-changed", handler);
      return () => void ipcRenderer.removeListener("deska:calendar-changed", handler);
    },
  },
};

contextBridge.exposeInMainWorld(
  "deska",
  Object.freeze({ ...bridge, menu: Object.freeze(bridge.menu), contextMenu: Object.freeze(bridge.contextMenu), token: Object.freeze(bridge.token), desktop: Object.freeze(bridge.desktop), settings: Object.freeze(bridge.settings), quickAdd: Object.freeze(bridge.quickAdd), github: Object.freeze(bridge.github), calendar: Object.freeze(bridge.calendar), aiKey: Object.freeze(bridge.aiKey), transcribeKey: Object.freeze(bridge.transcribeKey) }),
);
