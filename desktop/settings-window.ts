// Settings is its own window (DESIGN-PASS-2 §7.9, D-09): ⌘, opens it or brings
// it forward. Fixed width, as tall as the tab it shows, not resizable. Pure:
// main creates the window from this.
import type { BrowserWindowConstructorOptions } from "electron";

export const SETTINGS_WIDTH = 720;
export const SETTINGS_MIN_HEIGHT = 320;
const SETTINGS_START_HEIGHT = 560;
/** Added to the window's user agent, so the app's server and page know which frame to draw. */
export const SETTINGS_UA_TAG = "DeskaWindow/settings";
export const isSettingsWindow = (userAgent: string | null | undefined): boolean => !!userAgent && userAgent.includes(SETTINGS_UA_TAG);

export function settingsWindowOptions(): BrowserWindowConstructorOptions {
  return {
    width: SETTINGS_WIDTH,
    height: SETTINGS_START_HEIGHT,
    useContentSize: true,
    title: "Settings",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
  };
}

/** The settings page to open: a path under /settings, else Settings itself (which opens the tab last used). */
export function settingsPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 300) return "/settings";
  return /^\/settings(\/[a-z-]+)?(\?[A-Za-z0-9=&_.%-]*)?(#[A-Za-z0-9_.%-]*)?$/.test(raw) ? raw : "/settings";
}

/** As tall as the tab, within what the display has room for. */
export function settingsHeight(content: number, workAreaHeight: number): number {
  const max = Math.max(SETTINGS_MIN_HEIGHT, workAreaHeight - 80);
  return Math.round(Math.min(Math.max(Number.isFinite(content) ? content : SETTINGS_START_HEIGHT, SETTINGS_MIN_HEIGHT), max));
}

/** A path in the app that is not Settings: the Settings window hands those to the main window. */
export function appPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2000 || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/settings") || raw.startsWith("/api/") || raw.startsWith("/quick-add")) return null;
  return raw;
}
