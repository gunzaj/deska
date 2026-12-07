// The Mac's accent colour as Deska's accent (DESIGN-PASS-2 D-02; SPEC §4.12).
//
// macOS gives one colour (System Settings › Appearance › Accent colour). The
// app needs seven accent tokens, each in light and in dark, and every text
// pair made from them has to keep 4.5:1 (tests/client/themes.test.ts lists the
// pairs). This derives them: the accent itself is the fill, and the text made
// from it is moved toward black (light) or white (dark) until it can be read.
// Pure functions, no DOM: the server renders the result on <html>, the page
// applies a change, and the tests measure it.

type Rgb = [number, number, number];
type Mode = "light" | "dark";

/** The base palette's grounds an accent is drawn on (app/styles/tokens.css; the test keeps these in step). */
export const ACCENT_GROUNDS: Record<Mode, { bg: string; surface: string; popover: string }> = {
  light: { bg: "#f4f5f7", surface: "#ffffff", popover: "#ffffff" },
  dark: { bg: "#151719", surface: "#1c1e20", popover: "#232527" },
};

/** How strong the soft accent fill is (selection, a chip's tint), as an alpha byte. */
const SOFT_ALPHA = { light: 0x33, dark: 0x30 } as const;

/**
 * A stored or reported accent as `#rrggbb`, or null for anything else. Electron
 * reports `RRGGBBAA`; the alpha is dropped.
 */
export function parseAccent(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(v.trim());
  return m ? `#${m[1]!.toLowerCase()}` : null;
}

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const toHex = (c: Rgb) => `#${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function luminance([r, g, b]: Rgb): number {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [1, 1, 1];
/** A little over AA, so rounding to 8 bits per channel cannot drop a pair under it. */
const READABLE = 4.6;

export const ACCENT_TOKENS = ["--brand", "--brand-hover", "--brand-on", "--brand-text", "--brand-soft", "--brand-border", "--brand-dark"] as const;
export type AccentToken = (typeof ACCENT_TOKENS)[number];

function derive(accent: Rgb, mode: Mode): Record<AccentToken, string> {
  const g = ACCENT_GROUNDS[mode];
  const toward = mode === "light" ? BLACK : WHITE;
  // Text on the fill: dark ink or white, whichever reads better. One of them always passes AA.
  const ink: Rgb = mode === "light" ? [0.03, 0.05, 0.07] : [0.05, 0.07, 0.09];
  const on = contrast(ink, accent) >= contrast(WHITE, accent) ? ink : WHITE;
  // Hover moves away from the text on it, so the pair only gets stronger.
  const hover = mix(accent, on === WHITE ? BLACK : WHITE, 0.14);
  const alpha = SOFT_ALPHA[mode] / 255;
  const grounds = [g.bg, g.surface, g.popover].map(rgb);
  const tinted = [g.bg, g.surface].map((x) => mix(rgb(x), accent, alpha));
  // Accent-coloured text (a link, a selected tab): the accent, moved until it reads on every ground.
  let text = accent;
  for (let t = 0; t <= 1 && [...grounds, ...tinted].some((ground) => contrast(text, ground) < READABLE); t += 0.02) text = mix(accent, toward, t);
  return {
    "--brand": toHex(accent),
    "--brand-hover": toHex(hover),
    "--brand-on": toHex(on),
    "--brand-text": toHex(text),
    "--brand-soft": `${toHex(accent)}${SOFT_ALPHA[mode].toString(16).padStart(2, "0")}`,
    "--brand-border": toHex(mix(accent, toward, 0.18)),
    "--brand-dark": toHex(mix(accent, mode === "light" ? BLACK : rgb(g.bg), 0.82)),
  };
}

/**
 * The accent tokens for one system accent, each as a `light-dark()` pair, as
 * the stylesheets write them. Null when the accent is not a colour.
 */
export function accentTokens(accent: unknown): Record<AccentToken, string> | null {
  const hex = parseAccent(accent);
  if (!hex) return null;
  const [light, dark] = [derive(rgb(hex), "light"), derive(rgb(hex), "dark")];
  return Object.fromEntries(ACCENT_TOKENS.map((t) => [t, `light-dark(${light[t]}, ${dark[t]})`])) as Record<AccentToken, string>;
}

/** The same as an inline style for `<html>` (React's `style` takes custom properties as they are). */
export function accentStyle(accent: unknown): Record<string, string> | undefined {
  return accentTokens(accent) ?? undefined;
}
