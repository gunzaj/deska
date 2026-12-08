// Reads the colour tokens out of the stylesheets, for the tests that check
// contrast (themes.test.ts, colors.test.ts). No browser: the values are parsed
// from the CSS text, so a token edited in the stylesheet is the one measured.
import { readFileSync } from "node:fs";
import path from "node:path";

export type Rgba = [number, number, number, number];
export type Mode = "light" | "dark";
export type Tokens = Record<string, Record<Mode, string>>;

export const MODES: Mode[] = ["light", "dark"];

export const readCss = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

/** `--name: light-dark(a, b);` declarations of one block. A plain value counts for both sides. */
export function declarations(block: string): Tokens {
  const out: Tokens = {};
  for (const [, name = "", raw = ""] of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const value = raw.trim();
    const [, light, dark] = /^light-dark\(\s*(#[0-9a-fA-F]+)\s*,\s*(#[0-9a-fA-F]+)\s*\)$/.exec(value) ?? [];
    if (light && dark) out[name] = { light, dark };
    else if (/^#[0-9a-fA-F]+$/.test(value)) out[name] = { light: value, dark: value };
  }
  return out;
}

/** The base palette (tokens.css), which is also the "default" colour theme. */
export function baseTokens(): Tokens {
  return declarations(/:root,\s*\[data-color-theme="default"\],\s*\[data-color-theme="mac"\]\s*\{([^}]+)\}/.exec(readCss("app/styles/tokens.css"))?.[1] ?? "");
}

/** Each colour theme's overrides (themes.css), by id. */
export function themeBlocks(): Map<string, Tokens> {
  const out = new Map<string, Tokens>();
  for (const [, id = "", block = ""] of readCss("app/styles/themes.css").matchAll(/\[data-color-theme="([a-z]+)"\]\s*\{([^}]+)\}/g)) out.set(id, declarations(block));
  return out;
}

export function hex(v: string): Rgba {
  const h = v.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
  return [n(0), n(2), n(4), full.length === 8 ? n(6) : 1];
}

/** `top` drawn over an opaque `under`. */
export function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
}

export function luminance([r, g, b]: Rgba | [number, number, number]): number {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

export function contrast(a: Rgba, b: Rgba): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
