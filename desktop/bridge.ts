// The preload bridge (SPEC §2.2): the only thing the renderer can reach in the
// main process. Token entry, notifications and app info,
// nothing else. Types only; preload.ts and main.ts implement it.
import type { UpdateAnswer } from "./update";
import type { MenuCommand, MenuState } from "./menu-state";
import type { RowMenuItem, RowMenuPick } from "./row-menus";

export type AppInfo = { name: string; version: string; platform: string };

export type TokenStatus = { stored: boolean; encryptionAvailable: boolean };

/** The AI API key (SPEC §2.3, §4.9): whether one is stored, never the key. */
export type AiKeyStatus = { stored: boolean; encryptionAvailable: boolean };

/** Where the GitHub token comes from (SPEC §2.3): a pasted token main stores encrypted, or the GitHub CLI's login. */
export type GithubAuthSource = "token" | "gh";

// --- Calendar (CALENDAR-SPEC §2.2, §6) ---------------------------------------

/** What macOS says about the Calendars permission. */
export type CalendarStatus = "notDetermined" | "denied" | "restricted" | "fullAccess" | "writeOnly";
/** Plus "unavailable": the helper is missing or would not start (a dev build, a broken bundle). */
export type CalendarReadStatus = CalendarStatus | "unavailable";

/** A calendar in Calendar.app. Metadata only; no event data. */
export type CalendarInfo = { id: string; title: string; color: string; source: string; allowsWrite: boolean; subscribed: boolean; birthday: boolean };

/** One event, exactly the fields the helper sends. Never the notes' text or attendee names. */
export type CalendarEvent = {
  id: string;
  calendarId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  timeZone: string | null;
  location: string | null;
  url: string | null;
  /** An allowlisted meeting link the helper found in the event's notes; the notes themselves never leave it. */
  meetingUrl: string | null;
  myStatus: "accepted" | "declined" | "tentative" | "pending" | "delegated" | "unknown" | null;
  organizerIsMe: boolean;
  attendeeCount: number;
  isRecurring: boolean;
  occurrenceDate: string | null;
};

/** The JSON fixture `DESKA_CALENDAR_FIXTURE` names (tests and dev only, never a packaged build). */
export type CalendarFixture = { status: CalendarReadStatus; calendars: CalendarInfo[]; events: CalendarEvent[] };

/** What `gh auth token` said: "not-found" = no `gh` on the login-shell PATH, "logged-out" = it gave no token. */
export type GithubCliState = "ok" | "not-found" | "logged-out";

/** What the page may know about the sign-in: the source and the CLI's state and account. Never a token. */
export type GithubAuthStatus = { source: GithubAuthSource; cli: GithubCliState; cliLogin: string | null };

/**
 * Desktop-only settings (SPEC §2.4, §4.6): kept by the main process in a small
 * file in the profile, because main is what registers the shortcut, shows the
 * notifications and sets the Dock badge (it has no database access).
 */
export type DesktopPrefs = {
  /** Electron accelerator of the global quick-add shortcut; "" = none. */
  shortcut: string;
  /** Native notifications for reminders (the in-app bell always works). */
  notifications: boolean;
  /** Open Deska when the user logs in. Off until the user opts in. */
  launchAtLogin: boolean;
  /** Dock badge: overdue + due today. */
  dockBadge: boolean;
  /**
   * A second folder every backup is also copied to (iCloud Drive, a sync folder,
   * an external drive); "" = none. Chosen only through the folder dialog
   * (`desktop.chooseBackupFolder`), never through `desktop.set`, so the page
   * cannot name a path itself.
   */
  backupFolder: string;
  /**
   * "gh": no token is stored; main reads it from the GitHub CLI (SPEC §2.3).
   * Changed only by `github.useCli`, `token.set` and `token.clear`, never
   * through `desktop.set`.
   */
  githubAuthSource: GithubAuthSource;
  /** The Dock icon while Deska runs: one of `APP_ICONS`. The packaged icon is always the first, Deska green. */
  appIcon: AppIconId;
  /** An icon in the menu bar with today's count and tasks (DESIGN-PASS-2 D-10). Off until turned on. */
  menuBarIcon: boolean;
  /** Look for a new version by itself, at most once a day (DESIGN-PASS-2 §11). Off until turned on: off means no request at all. */
  autoUpdateCheck: boolean;
};

/**
 * The app icons Settings offers, in picker order. Main loads
 * `app-icons/<id>.png` for the Dock; the page shows `/app-icons/<id>-128.png`.
 * The first is the flat icon in Deska's own green, which also has a dark and a
 * tinted drawing (desktop/app-icon.ts); the rest are the earlier icons.
 */
export const APP_ICONS = [
  { id: "deska", name: "Deska green" },
  { id: "coral", name: "Coral" },
  { id: "ocean-blue", name: "Ocean blue" },
  { id: "green", name: "Green" },
  { id: "violet", name: "Violet" },
  { id: "sunny-yellow", name: "Sunny yellow" },
  { id: "charcoal", name: "Charcoal" },
  { id: "coral-pink-gradient", name: "Coral-pink gradient" },
  { id: "orange", name: "Orange" },
] as const;
export type AppIconId = (typeof APP_ICONS)[number]["id"];
export const DEFAULT_APP_ICON: AppIconId = "deska";
export const isAppIconId = (v: unknown): v is AppIconId => APP_ICONS.some((i) => i.id === v);

/** The prefs the page may change through `desktop.set`. */
export type SettablePrefs = Omit<DesktopPrefs, "backupFolder" | "githubAuthSource">;

export const DEFAULT_SHORTCUT = "Control+Alt+Space";

export const DEFAULT_DESKTOP_PREFS: DesktopPrefs = { shortcut: DEFAULT_SHORTCUT, notifications: true, launchAtLogin: false, dockBadge: true, backupFolder: "", githubAuthSource: "token", appIcon: DEFAULT_APP_ICON, menuBarIcon: false, autoUpdateCheck: false };

/** What Settings shows: the prefs plus whether the shortcut is registered right now. */
export type DesktopState = {
  prefs: DesktopPrefs;
  shortcutActive: boolean;
  notificationsSupported: boolean;
  canLaunchAtLogin: boolean;
  /** Open at Login is on but macOS is waiting for the person to allow it in System Settings. */
  loginNeedsApproval?: boolean;
};

/** A native-notification action on a reminder (SPEC §4.6). */
export type ReminderAction = "complete" | "snooze1h" | "tomorrow";

/** A reminder that just fired: the server hands these to main to show. */
export type ReminderItem = {
  notificationId: string;
  taskId: string;
  title: string;
  /** A repeating task's due date when the reminder fired: Complete means that day, not a later one. */
  occurrence?: string;
  /** The notification's body: when it is due, its linked issue, its project. Built by the server. */
  context?: string;
};

/** A task in the menu bar icon's menu: due today or overdue. */
export type TrayTask = { id: string; title: string; time: string | null; overdue: boolean };
/** What the menu bar icon's menu shows besides the count. */
export type TodaySummary = { tasks: TrayTask[]; syncedAt: string | null };

export interface DeskaBridge {
  appInfo(): Promise<AppInfo>;
  /** A native notification. */
  notify(notification: { title: string; body?: string }): Promise<void>;
  /** Desktop-only settings; `set` reports a shortcut that could not be registered. */
  desktop: {
    get(): Promise<DesktopState>;
    set(patch: Partial<SettablePrefs>): Promise<{ state: DesktopState; error: string | null }>;
    /** Opens the folder dialog; resolves with the new state (`error` when the folder was refused, none when the dialog was cancelled). */
    chooseBackupFolder(): Promise<{ state: DesktopState; error: string | null }>;
    /** Stops copying backups to the second folder (the copies already there stay). */
    clearBackupFolder(): Promise<{ state: DesktopState; error: string | null }>;
    /** Shows a sample reminder notification. Resolves false when macOS has no notifications here. Absent before design pass 2. */
    testNotification?(): Promise<boolean>;
    /** Opens System Settings at Notifications, Login Items, or the backups folder in Finder. */
    reveal?(what: "notifications" | "login-items" | "backups"): Promise<void>;
    /**
     * Check for Updates… (DESIGN-PASS-2 §11): asks GitHub for the latest release, shows the
     * answer in a sheet (Download opens the release page; nothing is installed) and resolves with it.
     */
    checkForUpdates?(): Promise<UpdateAnswer>;
  };
  /**
   * Hides the main window (⌘W on its last tab, §5.1). The page asks main
   * instead of calling `window.close()`: Electron destroys a window its page
   * closes, without the `close` event that main turns into a hide.
   */
  hideWindow?(): Promise<void>;
  /** The floating quick-add window (§4.6). */
  quickAdd: {
    /** Hides the Quick Add panel (Esc, or after saving). It stays loaded, so the next open is instant. */
    close(): Promise<void>;
    /** Sets the window's content height (px), so an open suggestion list is not clipped. */
    resize(height: number): Promise<void>;
  };
  /** A native notification, or a `deska://task/…` link, asked to open this task. Returns an unsubscribe. */
  onOpenTask(listener: (taskId: string) => void): () => void;
  /** A `deska://issue/…` link asked to show this issue in the side panel (DESIGN-PASS-2 §10). Returns an unsubscribe. */
  onOpenIssue?(listener: (number: number) => void): () => void;
  /** Main asks this window to go to a page of the app (a `deska://` link that names one). Returns an unsubscribe. */
  onNavigate?(listener: (path: string) => void): () => void;
  /**
   * Back (-1) or Forward (1) asked for outside the page: the Go menu, or a
   * mouse whose buttons arrive as a gesture. Returns an unsubscribe.
   */
  onHistoryStep(listener: (dir: 1 | -1, from: HistoryStepSource) => void): () => void;
  token: {
    /**
     * Encrypts the GitHub token with the OS keychain and hands it to the local
     * server. Never over HTTP. Resolves once the server holds it; rejects for
     * anything but a fine-grained (`github_pat_…`) or classic (`ghp_…`) token.
     */
    set(token: string): Promise<TokenStatus>;
    /** "Disconnect GitHub": deletes the stored token. */
    clear(): Promise<TokenStatus>;
    /**
     * GitHub refused the token just set: main goes back to what the app used
     * before it (the stored token, the GitHub CLI's login, or nothing). The
     * page never sees a token.
     */
    restore(): Promise<TokenStatus>;
    status(): Promise<TokenStatus>;
  };
  /**
   * The API key of an OpenAI-compatible AI endpoint (SPEC §2.3, §4.9). Same rules
   * as the GitHub token: encrypted by main, held in memory by the server, never
   * returned to the page. Absent in builds before AI0.
   */
  aiKey?: {
    /** Encrypts the key with the OS keychain and hands it to the local server. Resolves once the server holds it. */
    set(key: string): Promise<AiKeyStatus>;
    /** "Remove key". */
    clear(): Promise<AiKeyStatus>;
    status(): Promise<AiKeyStatus>;
  };
  /** Ramble's optional transcription key (item 13). Same rules as `aiKey`. */
  transcribeKey?: {
    set(key: string): Promise<AiKeyStatus>;
    clear(): Promise<AiKeyStatus>;
    status(): Promise<AiKeyStatus>;
  };
  /** The GitHub CLI login as a token source (SPEC §3.1). Absent in builds before D15. */
  github?: {
    /** The current source, and whether `gh` is installed and logged in (and as whom). */
    status(): Promise<GithubAuthStatus>;
    /**
     * "Use my GitHub CLI login": reads the token with `gh auth token`, deletes
     * any stored token and hands the CLI's to the local server. Nothing is
     * written to disk but the choice. Changes nothing when `gh` gives no token.
     */
    useCli(): Promise<GithubAuthStatus>;
    /** "Check again": with the CLI source, reads its token again. */
    recheck(): Promise<GithubAuthStatus>;
  };
  /**
   * The menu bar (DESIGN-PASS-2 §5.2). The page says what applies right now
   * (focus, selection, the write gate) and the menu follows; a menu item asks
   * the page to run a command. Absent in builds before design pass 2.
   */
  menu?: {
    /** Push the state the menu's enabled, checked and named items depend on. Main checks every field. */
    setState(state: MenuState): Promise<void>;
    /** A menu item was chosen. Returns an unsubscribe. */
    onCommand(listener: (command: MenuCommand, arg?: string) => void): () => void;
  };
  /**
   * A right-click menu for a row (DESIGN-PASS-2 §6), shown as a native menu at
   * the pointer. Resolves with the item chosen, or null when it was dismissed.
   * Main checks every item. Absent in builds before design pass 2.
   */
  contextMenu?: { show(items: RowMenuItem[]): Promise<RowMenuPick | null> };
  /**
   * Whether this window is the key window (§5.1): false while another app or
   * window is in front, so selections go grey as they do in every Mac app.
   * Returns an unsubscribe. Absent in builds before design pass 2.
   */
  onWindowActive?(listener: (active: boolean) => void): () => void;
  /**
   * The Mac's accent colour (System Settings › Appearance; DESIGN-PASS-2 D-02),
   * as `#rrggbb`, or null where the system has none to give. The "mac" colour
   * theme is drawn from it. Absent in builds before design pass 2, DP6.
   */
  accent?: {
    get(): Promise<string | null>;
    /** The accent, or light and dark, changed. Returns an unsubscribe. */
    onChange(listener: (accent: string | null) => void): () => void;
  };
  /**
   * Calendar access (CALENDAR-SPEC §6). Only the permission and one macOS
   * hand-over cross the bridge: no event, calendar name or meeting link. The
   * page reads events from the server route. Absent in builds before C1.
   */
  calendar?: {
    /** macOS's answer for Calendars. Never triggers a prompt. */
    status(): Promise<CalendarReadStatus>;
    /**
     * "Connect calendars": asks macOS for full access. Only a click may call
     * this (§2.2); the page then saves its prefs through the server.
     */
    connect(): Promise<CalendarReadStatus>;
    /** "Open in Calendar": hands the event's identifier to Calendar.app. */
    openEvent(eventId: string): Promise<boolean>;
    /** Opens System Settings → Privacy & Security → Calendars. */
    openSettings(): Promise<void>;
    /** Calendar.app (or a sync) reported a change: re-read the panel. Carries no data. */
    onChanged(listener: () => void): () => void;
  };
}

/** IPC channels the bridge uses. */
export const CHANNELS = {
  appInfo: "deska:app-info",
  notify: "deska:notify",
  tokenSet: "deska:token-set",
  tokenClear: "deska:token-clear",
  tokenRestore: "deska:token-restore",
  tokenStatus: "deska:token-status",
  aiKeySet: "deska:ai-key-set",
  aiKeyClear: "deska:ai-key-clear",
  aiKeyStatus: "deska:ai-key-status",
  transcribeKeySet: "deska:transcribe-key-set",
  transcribeKeyClear: "deska:transcribe-key-clear",
  transcribeKeyStatus: "deska:transcribe-key-status",
  githubStatus: "deska:github-status",
  githubUseCli: "deska:github-use-cli",
  githubRecheck: "deska:github-recheck",
  desktopGet: "deska:desktop-get",
  desktopSet: "deska:desktop-set",
  backupFolderChoose: "deska:backup-folder-choose",
  backupFolderClear: "deska:backup-folder-clear",
  calendarStatus: "deska:calendar-status",
  calendarConnect: "deska:calendar-connect",
  calendarOpenEvent: "deska:calendar-open-event",
  calendarOpenSettings: "deska:calendar-open-settings",
  windowHide: "deska:window-hide",
  quickAddClose: "deska:quick-add-close",
  quickAddResize: "deska:quick-add-resize",
  desktopTestNotification: "deska:desktop-test-notification",
  desktopReveal: "deska:desktop-reveal",
  desktopCheckUpdates: "deska:desktop-check-updates",
  menuState: "deska:menu-state",
  contextMenu: "deska:context-menu",
  accentGet: "deska:accent-get",
  /** main → renderer */
  openTask: "deska:open-task",
  openIssue: "deska:open-issue",
  navigate: "deska:navigate",
  calendarChanged: "deska:calendar-changed",
  historyStep: "deska:history-step",
  menuCommand: "deska:menu-command",
  windowActive: "deska:window-active",
  accentChanged: "deska:accent-changed",
} as const;

/** What asked for a Back/Forward step from the main process. */
export type HistoryStepSource = "menu" | "gesture";

/** Where a token message's token came from. */
export type TokenAuth = { source: "token" } | { source: "gh"; cli: GithubCliState };

/** Messages from main to the server process. The secret and token travel only this way. */
export type ServerMessage =
  | {
      type: "start";
      mode: "production" | "development";
      /** The Next.js standalone build (production) or the repo root (development). */
      serverDir: string;
      port: number;
      secret: string;
      dbDir: string;
      env: Record<string, string>;
      /** The login-shell PATH (§2.1): where the server finds `claude` (§4.9). Not a secret. */
      loginPath: string;
    }
  /**
   * `id` is echoed in a `token-ack` once the server holds the token. `auth`
   * says where it came from (absent = a stored token); with the GitHub CLI
   * source a null token carries why (`cli`). `reread` marks the answer to a
   * `gh-reread`.
   */
  | { type: "token"; token: string | null; source: "launch" | "user"; id: number; auth?: TokenAuth; reread?: boolean }
  /** The AI API key (null = none). `id` is echoed in an `ai-key-ack` once the server holds it. */
  | { type: "ai-key"; key: string | null; id: number }
  /** Ramble's transcription key (null = none). `id` is echoed in a `transcribe-key-ack`. */
  | { type: "transcribe-key"; key: string | null; id: number }
  /** The second backup folder (null = none), set by main from its prefs at start and on every change. */
  | { type: "backup-mirror"; dir: string | null }
  /** An answer to a `calendar-request`: the helper's result, or why it failed. */
  | { type: "calendar-result"; id: number; ok: true; result: unknown }
  | { type: "calendar-result"; id: number; ok: false; error: string }
  /** Run a sync now: the Mac woke from sleep (powerMonitor "resume"), or Sync Now in the Dock or menu bar menu. */
  | { type: "sync"; reason: "wake" | "manual" }
  | { type: "stop" };

/** Messages from the server process to main. */
export type ServerReply =
  | { type: "token-ack"; id: number }
  | { type: "ai-key-ack"; id: number }
  | { type: "transcribe-key-ack"; id: number }
  /** GitHub answered 401 to the GitHub CLI's token: read it again, once (SPEC §2.3). */
  | { type: "gh-reread" }
  /** Reminders that just fired, to show as native notifications (D12). */
  | { type: "reminders"; items: ReminderItem[] }
  /** The Dock badge: open tasks overdue or due today (D12). */
  | { type: "badge"; count: number }
  /** The menu bar icon's menu: today's first tasks and when the last sync finished. */
  | { type: "today"; summary: TodaySummary }
  /**
   * The server needs calendar data for `GET /api/calendar/events`
   * (CALENDAR-SPEC §2.2). Main answers with `calendar-result`; the permission
   * request is never on this path, only the page's "Connect calendars" is.
   */
  | { type: "calendar-request"; id: number; cmd: "status" | "calendars" | "events" | "event"; from?: string; to?: string; calendarIds?: string[]; eventId?: string };

/** An API key for an AI endpoint: one printable token, no spaces, no quotes. */
export const AI_KEY = /^[\x21\x23-\x7e]{8,512}$/;

/** A fine-grained PAT (SPEC §3.1). */
export const FINE_GRAINED_TOKEN = /^github_pat_[A-Za-z0-9_]{20,250}$/;
/** A classic PAT (`ghp_…`), accepted for read-only use when an org hasn't approved a fine-grained one (SPEC §3.1). */
export const CLASSIC_TOKEN = /^ghp_[A-Za-z0-9]{20,250}$/;

declare global {
  interface Window {
    /** Present only inside the desktop app. */
    deska?: DeskaBridge;
  }
}
