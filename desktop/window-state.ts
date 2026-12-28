// Where the main window was (DESIGN-PASS-2 §3 #7): its size, position and
// whether it was maximised or full screen, kept beside the desktop prefs so the
// next launch opens it there. Pure: main.ts reads the file and the displays.

export type Rect = { x: number; y: number; width: number; height: number };

export type WindowState = Rect & { maximized: boolean; fullScreen: boolean };

/** What a first launch, or a launch whose saved place is gone, opens with. */
export const DEFAULT_WINDOW_SIZE = { width: 1280, height: 840 } as const;
/** The window's own minimum (main.ts): a saved size is never below it. */
export const MIN_WINDOW_SIZE = { width: 720, height: 480 } as const;
/** How much of the window must be on a display to count as "still there": enough title bar to grab. */
const MIN_VISIBLE = { width: 120, height: 60 } as const;
const MAX_EDGE = 100_000;

const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_EDGE ? Math.round(v) : null);

/** The saved state, or null when there is none or it is not one (a first launch, a damaged file). */
export function parseWindowState(raw: unknown): WindowState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const [x, y, width, height] = [int(r.x), int(r.y), int(r.width), int(r.height)];
  if (x == null || y == null || width == null || height == null) return null;
  if (width < MIN_WINDOW_SIZE.width || height < MIN_WINDOW_SIZE.height) return null;
  return { x, y, width, height, maximized: r.maximized === true, fullScreen: r.fullScreen === true };
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

function centred(area: Rect): Rect {
  const width = Math.min(DEFAULT_WINDOW_SIZE.width, area.width);
  const height = Math.min(DEFAULT_WINDOW_SIZE.height, area.height);
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
}

/**
 * Where to open the window. The saved place is kept when a display still shows
 * enough of it (and is cut down to that display when it is now too large for
 * it); a display that was unplugged, or no saved state, gives the default size
 * centred on the primary display.
 *
 * `displays` and `primary` are work areas: the screen minus the menu bar and Dock.
 */
export function placeWindow(saved: WindowState | null, displays: readonly Rect[], primary: Rect): WindowState {
  if (saved) {
    // The window's top strip is what must be reachable: that is where it is dragged from.
    const grip: Rect = { x: saved.x, y: saved.y, width: saved.width, height: MIN_VISIBLE.height };
    const home = displays.find((d) => {
      const o = overlap(grip, d);
      return o.width >= MIN_VISIBLE.width && o.height >= MIN_VISIBLE.height;
    });
    if (home) {
      const width = Math.min(saved.width, home.width);
      const height = Math.min(saved.height, home.height);
      // A side that was cut is as long as the display: only at the display's edge does all of it show.
      return { ...saved, x: width < saved.width ? home.x : saved.x, y: height < saved.height ? home.y : saved.y, width, height };
    }
  }
  return { ...centred(primary), maximized: false, fullScreen: false };
}

/**
 * What to save. A maximised or full-screen window reports the screen's size,
 * so its last normal bounds are kept instead: leaving full screen later opens
 * the window the size it was before.
 */
export function nextWindowState(normalBounds: Rect, flags: { maximized: boolean; fullScreen: boolean }): WindowState {
  return { x: Math.round(normalBounds.x), y: Math.round(normalBounds.y), width: Math.round(normalBounds.width), height: Math.round(normalBounds.height), maximized: flags.maximized, fullScreen: flags.fullScreen };
}
