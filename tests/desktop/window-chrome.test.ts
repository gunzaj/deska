import { describe, expect, it } from "vitest";
import { parseAppearance, schemeOf, TITLE_BAR_HEIGHT, WINDOW_BACKGROUND, windowChrome } from "@/desktop/window-chrome";
import { baseTokens } from "../client/css-tokens";

describe("the window's chrome", () => {
  it("on a Mac: no title bar of its own, the lights inside a 52 px strip, the sidebar material", () => {
    const chrome = windowChrome("system", false, "darwin");
    expect(chrome).toMatchObject({ titleBarStyle: "hiddenInset", vibrancy: "sidebar", visualEffectState: "followWindow" });
    expect(TITLE_BAR_HEIGHT).toBe(52);
    // A traffic light is 12 px tall: centred in the strip, give or take a pixel.
    expect(Math.abs(chrome.trafficLightPosition!.y + 6 - TITLE_BAR_HEIGHT / 2)).toBeLessThanOrEqual(2);
  });

  it("elsewhere the frame stays", () => {
    const chrome = windowChrome("dark", false, "linux");
    expect(chrome).toEqual({ backgroundColor: WINDOW_BACKGROUND.dark });
  });

  it("never a white flash: clear over the material on a Mac, the theme's page colour elsewhere", () => {
    // An opaque background would paint over the sidebar material.
    for (const a of ["system", "light", "dark"] as const) expect(windowChrome(a, true, "darwin").backgroundColor).toBe("#00000000");
    expect(windowChrome("dark", false, "win32").backgroundColor).toBe(WINDOW_BACKGROUND.dark);
    expect(windowChrome("light", true, "win32").backgroundColor).toBe(WINDOW_BACKGROUND.light);
    expect(windowChrome("system", true, "linux").backgroundColor).toBe(WINDOW_BACKGROUND.dark);
    expect(windowChrome("system", false, "linux").backgroundColor).toBe(WINDOW_BACKGROUND.light);
  });

  it("the background is the page's own --bg token", () => {
    expect(baseTokens().bg).toEqual({ light: WINDOW_BACKGROUND.light, dark: WINDOW_BACKGROUND.dark });
  });

  it("reads the saved appearance, and anything else is System", () => {
    expect(parseAppearance({ appearance: "dark" })).toBe("dark");
    expect(parseAppearance({ appearance: "sepia" })).toBe("system");
    expect(parseAppearance(null)).toBe("system");
    expect(schemeOf("system", true)).toBe("dark");
    expect(schemeOf("light", true)).toBe("light");
  });
});
