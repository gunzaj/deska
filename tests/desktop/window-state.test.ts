// The main window's remembered place (desktop/window-state.ts).
import { describe, expect, it } from "vitest";
import { DEFAULT_WINDOW_SIZE, nextWindowState, parseWindowState, placeWindow, type Rect } from "@/desktop/window-state";

const PRIMARY: Rect = { x: 0, y: 25, width: 1440, height: 875 };
const SECOND: Rect = { x: 1440, y: 0, width: 2560, height: 1440 };

describe("the window's place", () => {
  it("round-trips through the file", () => {
    const saved = nextWindowState({ x: 1500.4, y: 80, width: 1600, height: 1000 }, { maximized: false, fullScreen: true });
    expect(parseWindowState(JSON.parse(JSON.stringify(saved)))).toEqual({ x: 1500, y: 80, width: 1600, height: 1000, maximized: false, fullScreen: true });
  });

  it("reads nothing from a missing, damaged or absurd file", () => {
    expect(parseWindowState(null)).toBeNull();
    expect(parseWindowState("1280x840")).toBeNull();
    expect(parseWindowState({ x: 0, y: 0, width: 1280 })).toBeNull();
    expect(parseWindowState({ x: 0, y: 0, width: 10, height: 10 })).toBeNull();
    expect(parseWindowState({ x: Number.NaN, y: 0, width: 1280, height: 840 })).toBeNull();
    expect(parseWindowState({ x: 1e9, y: 0, width: 1280, height: 840 })).toBeNull();
  });

  it("a first launch opens the default size, centred on the primary display", () => {
    expect(placeWindow(null, [PRIMARY], PRIMARY)).toEqual({ x: 80, y: 43, ...DEFAULT_WINDOW_SIZE, maximized: false, fullScreen: false });
  });

  it("reopens where it was, on the display it was on", () => {
    const saved = { x: 1600, y: 100, width: 1700, height: 1100, maximized: true, fullScreen: false };
    expect(placeWindow(saved, [PRIMARY, SECOND], PRIMARY)).toEqual(saved);
  });

  it("a saved place on a display that is gone falls back to the primary display", () => {
    const saved = { x: 1600, y: 100, width: 1700, height: 1100, maximized: true, fullScreen: true };
    expect(placeWindow(saved, [PRIMARY], PRIMARY)).toEqual({ x: 80, y: 43, ...DEFAULT_WINDOW_SIZE, maximized: false, fullScreen: false });
  });

  it("a window larger than the display it is on now is cut down to it", () => {
    const saved = { x: 0, y: 25, width: 2000, height: 1300, maximized: false, fullScreen: false };
    expect(placeWindow(saved, [PRIMARY], PRIMARY)).toMatchObject({ x: 0, y: 25, width: 1440, height: 875 });
  });

  it("and moved so that all of it shows: cut to the display's size, it only fits at its edge", () => {
    const saved = { x: 400, y: 200, width: 2000, height: 1300, maximized: false, fullScreen: false };
    expect(placeWindow(saved, [PRIMARY], PRIMARY)).toMatchObject(PRIMARY);
    // A side that was not cut stays where it was left, also partly off the display.
    expect(placeWindow({ ...saved, width: 1200 }, [PRIMARY], PRIMARY)).toMatchObject({ x: 400, y: 25, width: 1200, height: 875 });
  });

  it("the default never exceeds a small display", () => {
    const small: Rect = { x: 0, y: 25, width: 1024, height: 700 };
    expect(placeWindow(null, [small], small)).toMatchObject({ x: 0, y: 25, width: 1024, height: 700 });
  });
});
