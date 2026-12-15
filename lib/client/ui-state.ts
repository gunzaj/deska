// Small pieces of UI state that should outlive a relaunch (DESIGN-PASS-2 §7.8):
// the issues opened recently (⌘K), the last Settings tab, the last Home tab,
// and the sidebar: shown or not, its width, full or icons only. The desktop app's origin changes on every
// launch, which empties `localStorage`, so there the state is kept in the
// app's settings (`ui.state`) and handed to the page when it loads. A browser
// keeps using `localStorage`, so every browser context starts fresh.
import { SETTINGS_LAST_PAGE_KEY } from "./settings-nav";
import { sidebarWidth } from "./sidebar-size";

export type UiState = {
  /** Issue numbers, newest first. */
  recent: number[];
  settingsPage: string | null;
  homeTab: string | null;
  compactTasks?: boolean;
  hideDailyProgress?: boolean;
  /** Only projects explicitly marked for progress have a defined scope. */
  progressProjects?: string[];
  /** Issue fields the panel leaves out (Settings → Project and fields), as `EditField` keys. Status is always shown. */
  hiddenIssueFields?: string[];
  sidebarHidden: boolean;
  /** Icons only (lib/client/sidebar-size.ts). */
  sidebarCollapsed: boolean;
  /** The full sidebar's width in pixels; null is the standard. */
  sidebarWidth: number | null;
};

export const RECENT_MAX = 8;
export const DEFAULT_UI_STATE: UiState = { recent: [], settingsPage: null, homeTab: null, sidebarHidden: false, sidebarCollapsed: false, sidebarWidth: null };

const name = (v: unknown): string | null => (typeof v === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(v) ? v : null);

/** A stored or posted value, checked field by field: anything wrong is the default. */
/** An `EditField` key: a fixed name, or `dim:<project field ID>`. */
export const ISSUE_FIELD = /^[A-Za-z0-9_:.-]{1,100}$/;
export const HIDDEN_FIELDS_MAX = 50;

export function parseUiState(raw: unknown): UiState {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const recent = Array.isArray(o.recent) ? [...new Set(o.recent.filter((n): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 1e9))].slice(0, RECENT_MAX) : [];
  const projects = Array.isArray(o.progressProjects) ? [...new Set(o.progressProjects.filter((id): id is string => typeof id === "string" && /^[a-z0-9-]{1,64}$/i.test(id)))].slice(0, 500) : [];
  const hidden = Array.isArray(o.hiddenIssueFields) ? [...new Set(o.hiddenIssueFields.filter((f): f is string => typeof f === "string" && f !== "status" && ISSUE_FIELD.test(f)))].slice(0, HIDDEN_FIELDS_MAX) : [];
  return {
    recent, settingsPage: name(o.settingsPage), homeTab: name(o.homeTab),
    sidebarHidden: o.sidebarHidden === true, sidebarCollapsed: o.sidebarCollapsed === true, sidebarWidth: sidebarWidth(o.sidebarWidth),
    ...(o.compactTasks === true && { compactTasks: true }),
    ...(o.hideDailyProgress === true && { hideDailyProgress: true }),
    ...(projects.length && { progressProjects: projects }),
    ...(hidden.length && { hiddenIssueFields: hidden }),
  };
}

const STORAGE: Record<keyof UiState, string> = {
  recent: "deska-recent", settingsPage: SETTINGS_LAST_PAGE_KEY, homeTab: "deska.home.tab",
  sidebarHidden: "deska.sidebar.hidden", sidebarCollapsed: "deska.sidebar.collapsed", sidebarWidth: "deska.sidebar.width",
  compactTasks: "deska.tasks.compact", hideDailyProgress: "deska.tasks.hideDailyProgress", progressProjects: "deska.tasks.progressProjects",
  hiddenIssueFields: "deska.issue.hiddenFields",
};
const SAVE_DELAY_MS = 300;

/** Non-null in the desktop app: the state the server handed over, kept in memory and saved back. */
let kept: UiState | null = null;
let pending: Partial<UiState> = {};
let timer: ReturnType<typeof setTimeout> | null = null;

/** The app's frame calls this before its first render. `saved` null = a browser: `localStorage` it is. */
export function initUiState(saved: unknown): void {
  // Never on the server: a module there is shared by every request.
  if (typeof window === "undefined") return;
  if (saved != null && !kept) kept = parseUiState(saved);
}

/** Tests only. */
export function resetUiState(): void {
  kept = null;
  pending = {};
  if (timer) clearTimeout(timer);
  timer = null;
}

function fromStorage(): UiState {
  const raw: Record<string, unknown> = {};
  try {
    raw.recent = JSON.parse(localStorage.getItem(STORAGE.recent) ?? "[]");
    raw.settingsPage = localStorage.getItem(STORAGE.settingsPage);
    raw.homeTab = localStorage.getItem(STORAGE.homeTab);
    raw.sidebarHidden = localStorage.getItem(STORAGE.sidebarHidden) === "1";
    raw.sidebarCollapsed = localStorage.getItem(STORAGE.sidebarCollapsed) === "1";
    const width = localStorage.getItem(STORAGE.sidebarWidth);
    raw.sidebarWidth = width === null ? null : Number(width);
    raw.compactTasks = localStorage.getItem(STORAGE.compactTasks) === "1";
    raw.hideDailyProgress = localStorage.getItem(STORAGE.hideDailyProgress) === "1";
    raw.progressProjects = JSON.parse(localStorage.getItem(STORAGE.progressProjects) ?? "[]");
    raw.hiddenIssueFields = JSON.parse(localStorage.getItem(STORAGE.hiddenIssueFields) ?? "[]");
  } catch {
    // Storage is blocked or holds something else: the defaults.
  }
  return parseUiState(raw);
}

export function uiState(): UiState {
  if (kept) return kept;
  return typeof window === "undefined" ? DEFAULT_UI_STATE : fromStorage();
}

function flush(send: typeof fetch) {
  timer = null;
  const body = pending;
  pending = {};
  // Lost on failure: this is where a tab was, not data.
  void send("/api/settings/ui-state", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
}

export function setUiState(patch: Partial<UiState>, send: typeof fetch = (...a) => fetch(...a)): void {
  if (kept) {
    kept = parseUiState({ ...kept, ...patch });
    pending = { ...pending, ...patch };
    if (!timer) timer = setTimeout(() => flush(send), SAVE_DELAY_MS);
    return;
  }
  try {
    for (const [key, value] of Object.entries(patch) as [keyof UiState, unknown][]) {
      if (value === null) localStorage.removeItem(STORAGE[key]);
      else localStorage.setItem(STORAGE[key], Array.isArray(value) ? JSON.stringify(value) : typeof value === "boolean" ? (value ? "1" : "0") : String(value));
    }
  } catch {
    // Private mode or a full disk: the next visit starts from the defaults.
  }
}

/** Record an issue as opened: newest first, each once. */
export function withRecent(recent: readonly number[], n: number): number[] {
  return [n, ...recent.filter((x) => x !== n)].slice(0, RECENT_MAX);
}
