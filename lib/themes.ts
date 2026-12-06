// The colour themes (ADR-001, `ui.colorTheme`). The colours themselves live in
// app/styles/themes.css; this is the list the server validates against and the
// picker draws. "default" is the palette of tokens.css and is stored as the
// attribute being absent, like the "system" appearance.

export const COLOR_THEMES = [
  { id: "default", label: "Deska" },
  { id: "vault", label: "Vault" },
  { id: "amber", label: "Amber" },
  { id: "royal", label: "Royal" },
  { id: "czech", label: "Czech" },
  { id: "nord", label: "Nord" },
  { id: "dracula", label: "Dracula" },
  { id: "graphite", label: "Graphite" },
  { id: "sakura", label: "Sakura" },
  { id: "solarized", label: "Solarized" },
] as const;

export type ColorTheme = (typeof COLOR_THEMES)[number]["id"];

export const COLOR_THEME_IDS = COLOR_THEMES.map((t) => t.id) as [ColorTheme, ...ColorTheme[]];

export function isColorTheme(v: unknown): v is ColorTheme {
  return typeof v === "string" && (COLOR_THEME_IDS as string[]).includes(v);
}

/**
 * Two themes shipped in 1.5.4 under ids this public repo should not carry
 * (SPEC §0.2); they were renamed in 1.5.6. A stored old id still loads its
 * theme: this map is the only place the old ids remain.
 */
const RENAMED_COLOR_THEMES: Record<string, ColorTheme> = { bitcoin: "amber", lakers: "royal" };

/** The theme a stored value names: a current id, a renamed one, or "default" for anything else. */
export function storedColorTheme(v: unknown): ColorTheme {
  if (isColorTheme(v)) return v;
  return (typeof v === "string" && Object.hasOwn(RENAMED_COLOR_THEMES, v) && RENAMED_COLOR_THEMES[v]) || "default";
}
