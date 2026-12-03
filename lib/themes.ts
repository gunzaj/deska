// The colour themes (ADR-001, `ui.colorTheme`). The colours themselves live in
// app/styles/themes.css; this is the list the server validates against and the
// picker draws. "default" is the palette of tokens.css and is stored as the
// attribute being absent, like the "system" appearance.

export const COLOR_THEMES = [
  { id: "default", label: "Deska" },
  { id: "vault", label: "Vault" },
  { id: "bitcoin", label: "Bitcoin" },
  { id: "lakers", label: "Lakers" },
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
