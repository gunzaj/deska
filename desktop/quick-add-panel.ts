// The Quick Add panel (DESIGN-PASS-2 §7.1). Pure: main creates the window from
// these options and places it with `centreOn`.
import type { BrowserWindowConstructorOptions, Rectangle } from "electron";

export const QUICK_ADD_SIZE = { width: 600, height: 170 } as const;
/** The tallest the panel grows (an open suggestion list or picker): it is placed with room for that. */
export const QUICK_ADD_MAX_HEIGHT = 480;
/** Half-typed text is kept this long after the panel hides. */
export const DRAFT_KEEP_MS = 10 * 60_000;

/**
 * On macOS a panel: it floats over a full-screen app and takes the keyboard
 * without making Deska the front app, so the app being worked in stays where
 * it is. Elsewhere a small always-on-top window.
 */
export function quickAddOptions(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  return {
    ...QUICK_ADD_SIZE,
    useContentSize: true,
    title: "Quick Add",
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    ...(platform === "darwin" ? { type: "panel" as const } : { alwaysOnTop: true }),
  };
}

/** Centred on a display's work area, with room to grow to its full height without leaving the middle. */
export function centreOn(workArea: Rectangle, width: number = QUICK_ADD_SIZE.width): { x: number; y: number } {
  const room = Math.min(QUICK_ADD_MAX_HEIGHT, workArea.height);
  return { x: Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2)), y: Math.round(workArea.y + (workArea.height - room) / 2) };
}

/** Whether text left in the panel is still wanted when it opens again. */
export function keepsDraft(hiddenAt: number | null, now: number): boolean {
  return hiddenAt === null || now - hiddenAt <= DRAFT_KEEP_MS;
}
