// Which image the Dock shows while Deska runs (DESIGN-PASS-2 §9). The flat
// Deska icon has a light, a dark and a tinted drawing (scripts/app-icon.mjs);
// the older icons have one. Kept free of Electron so it can be tested.
import { isAppIconId, type AppIconId } from "./bridge";

export type IconVariant = "light" | "dark" | "tinted";

/** The icons that come in three drawings. */
const WITH_VARIANTS: readonly AppIconId[] = ["deska"];

/**
 * `style` is the system's icon style where it has one (macOS's
 * `AppleIconAppearanceTheme`, e.g. "RegularDark", "TintedLight"); anything
 * else, or none, follows light and dark.
 */
export function iconVariant(style: unknown, dark: boolean): IconVariant {
  const s = typeof style === "string" ? style : "";
  if (/tinted/i.test(s)) return "tinted";
  if (/dark/i.test(s)) return "dark";
  if (/light/i.test(s)) return "light";
  return dark ? "dark" : "light";
}

/** The file under `app-icons/`. An id the app does not offer has no file. */
export function iconFile(id: unknown, variant: IconVariant): string | null {
  if (!isAppIconId(id)) return null;
  return WITH_VARIANTS.includes(id) && variant !== "light" ? `${id}-${variant}.png` : `${id}.png`;
}
