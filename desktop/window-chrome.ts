// How the main window is dressed (DESIGN-PASS-2 §5.1). Pure: main.ts reads the
// saved appearance and the system's scheme and passes them in.
import type { BrowserWindowConstructorOptions } from "electron";
import { APPEARANCES, type Appearance } from "./menu-state";

/** The strip at the top of the window that drags it (the page marks the same height). */
export const TITLE_BAR_HEIGHT = 52;
/** The traffic lights sit inside the sidebar, centred in that strip. */
export const TRAFFIC_LIGHTS = { x: 18, y: 19 } as const;

/** The page background, `--bg` in app/styles/tokens.css: what the window shows before the page has painted. */
export const WINDOW_BACKGROUND = { light: "#f4f5f7", dark: "#151719" } as const;

const CLEAR = "#00000000";

/** The appearance last chosen in the app (View › Appearance), kept so the next launch opens in it. */
export function parseAppearance(raw: unknown): Appearance {
  const v = raw && typeof raw === "object" ? (raw as { appearance?: unknown }).appearance : undefined;
  return (APPEARANCES as readonly unknown[]).includes(v) ? (v as Appearance) : "system";
}

/** Light or dark, once "system" is resolved against what the Mac says. */
export function schemeOf(appearance: Appearance, systemDark: boolean): "light" | "dark" {
  return appearance === "system" ? (systemDark ? "dark" : "light") : appearance;
}

/**
 * The window options that make it a Mac window: no title bar of its own, the
 * traffic lights inside the sidebar, and the sidebar material behind the page.
 *
 * The window never flashes white before the page paints. On a Mac what shows
 * first is the material, in the stored appearance (main sets
 * `nativeTheme.themeSource` before it creates the window); the window's own
 * background is clear, because an opaque one would paint over the material.
 * Off macOS there is no material and no inset title bar: the frame stays and
 * the background is the theme's page colour.
 */
export function windowChrome(appearance: Appearance, systemDark: boolean, platform: NodeJS.Platform): Pick<BrowserWindowConstructorOptions, "titleBarStyle" | "trafficLightPosition" | "vibrancy" | "visualEffectState" | "backgroundColor"> {
  if (platform !== "darwin") return { backgroundColor: WINDOW_BACKGROUND[schemeOf(appearance, systemDark)] };
  return {
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { ...TRAFFIC_LIGHTS },
    // The material goes grey with the window when another app is in front, like Finder's sidebar.
    vibrancy: "sidebar",
    visualEffectState: "followWindow",
    backgroundColor: CLEAR,
  };
}
