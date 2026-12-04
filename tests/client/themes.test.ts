// The colour themes (app/styles/themes.css) re-tint the surfaces and the brand
// accent. This is the gate that keeps a new or edited theme readable: every
// text pair the app draws must hold WCAG AA (4.5:1) in light and in dark, and
// the stylesheet and the list in lib/themes.ts must name the same themes.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COLOR_THEME_IDS, COLOR_THEMES, isColorTheme } from "@/lib/themes";
import { saveTheme } from "@/components/app/use-theme";

type Rgba = [number, number, number, number];
type Mode = "light" | "dark";
type Tokens = Record<string, Record<Mode, string>>;

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

/** `--name: light-dark(a, b);` declarations of one block. A plain value counts for both sides. */
function declarations(block: string): Tokens {
  const out: Tokens = {};
  for (const [, name = "", raw = ""] of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const value = raw.trim();
    const [, light, dark] = /^light-dark\(\s*(#[0-9a-fA-F]+)\s*,\s*(#[0-9a-fA-F]+)\s*\)$/.exec(value) ?? [];
    if (light && dark) out[name] = { light, dark };
    else if (/^#[0-9a-fA-F]+$/.test(value)) out[name] = { light: value, dark: value };
  }
  return out;
}

const BASE = declarations(/:root,\s*\[data-color-theme="default"\]\s*\{([^}]+)\}/.exec(read("app/styles/tokens.css"))?.[1] ?? "");

const THEME_BLOCKS = new Map<string, Tokens>();
for (const [, id = "", block = ""] of read("app/styles/themes.css").matchAll(/\[data-color-theme="([a-z]+)"\]\s*\{([^}]+)\}/g)) THEME_BLOCKS.set(id, declarations(block));

function hex(v: string): Rgba {
  const h = v.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
  return [n(0), n(2), n(4), full.length === 8 ? n(6) : 1];
}

/** `top` drawn over an opaque `under`. */
function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
}

function luminance([r, g, b]: Rgba): number {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** [text, the layers under it from the page up]. Each is a pair the app really draws. */
const PAIRS: [string, string[]][] = [
  ["fg", ["bg"]],
  ["fg-muted", ["bg"]],
  ["fg-muted", ["sunken"]],
  ["fg-muted", ["surface"]],
  ["fg-muted", ["popover"]],
  ["fg-faint", ["bg"]],
  ["fg-faint", ["surface"]],
  ["fg-faint", ["popover"]],
  ["brand-on", ["brand"]],
  ["brand-on", ["brand-hover"]],
  ["brand-text", ["bg"]],
  ["brand-text", ["surface"]],
  ["brand-text", ["popover"]],
  ["brand-text", ["bg", "brand-soft"]],
  ["brand-text", ["surface", "brand-soft"]],
  ["fg", ["surface", "brand-soft"]],
  ["critical", ["bg"]],
  ["critical", ["surface"]],
  ["warning", ["bg"]],
  ["warning", ["surface"]],
  ["info", ["bg"]],
  ["info", ["surface"]],
  ["violet", ["bg"]],
  ["violet", ["surface"]],
];

describe("colour themes", () => {
  it("reads the base palette", () => {
    for (const t of ["bg", "surface", "fg", "fg-faint", "brand", "brand-on", "brand-text", "brand-soft"]) expect(BASE[t], t).toBeDefined();
  });

  it("the stylesheet and lib/themes.ts list the same themes", () => {
    expect([...THEME_BLOCKS.keys()].sort()).toEqual(COLOR_THEME_IDS.filter((id) => id !== "default").sort());
    expect(new Set(COLOR_THEMES.map((t) => t.label)).size).toBe(COLOR_THEMES.length);
    expect(isColorTheme("bitcoin")).toBe(true);
    expect(isColorTheme("neon")).toBe(false);
    expect(isColorTheme(null)).toBe(false);
  });

  it("a theme overrides only tokens the base palette has, each as a light-dark() pair", () => {
    const css = read("app/styles/themes.css");
    for (const [, name = "", raw = ""] of css.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
      expect(BASE[name], `--${name} is not a base token`).toBeDefined();
      expect(raw.trim(), `--${name}`).toMatch(/^light-dark\(#[0-9a-f]{6}([0-9a-f]{2})?, #[0-9a-f]{6}([0-9a-f]{2})?\)$/);
    }
  });

  for (const id of COLOR_THEME_IDS) {
    for (const mode of ["light", "dark"] as const) {
      it(`${id} (${mode}) keeps every text pair at 4.5:1`, () => {
        const tokens = { ...BASE, ...(THEME_BLOCKS.get(id) ?? {}) };
        const color = (name: string) => {
          const token = tokens[name];
          if (!token) throw new Error(`no token --${name}`);
          return hex(token[mode]);
        };
        const failures: string[] = [];
        for (const [text, layers] of PAIRS) {
          const ground = layers.map(color).reduce((under, top) => over(top, under));
          const ratio = contrast(over(color(text), ground), ground);
          if (ratio < 4.5) failures.push(`${text} on ${layers.join(" + ")}: ${ratio.toFixed(2)}`);
        }
        expect(failures).toEqual([]);
      });
    }
  }
});

describe("the theme picker", () => {
  it("leaves the colour scheme to the page: a swatch of the default theme follows Appearance, not the OS", () => {
    // Every block a swatch can carry ([data-color-theme=…]) must not set
    // color-scheme, or light-dark() inside the swatch reads the OS setting.
    const css = (read("app/styles/tokens.css") + read("app/styles/themes.css")).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selector = "", body = ""] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (selector.includes("data-color-theme")) expect(body, selector.trim()).not.toMatch(/color-scheme/);
    }
    expect(read("app/styles/tokens.css")).toMatch(/:root \{\s*color-scheme: light dark;/);
  });

  it("saves the picks in the order they were made, whatever order the requests finish in", async () => {
    const arrived: string[] = [];
    // The first request is slow, the second fast: unordered, the first would land last.
    const send = (async (_url: string, init?: RequestInit) => {
      const body = String(init?.body);
      await new Promise((r) => setTimeout(r, body.includes("vault") ? 30 : 1));
      arrived.push(body);
      return new Response("{}");
    }) as typeof fetch;
    void saveTheme({ colorTheme: "vault" }, send);
    await saveTheme({ colorTheme: "nord" }, send);
    expect(arrived).toEqual(['{"colorTheme":"vault"}', '{"colorTheme":"nord"}']);
  });

  it("a failed save does not stop the ones after it", async () => {
    const arrived: string[] = [];
    let first = true;
    const send = (async (_url: string, init?: RequestInit) => {
      if (first) {
        first = false;
        throw new Error("offline");
      }
      arrived.push(String(init?.body));
      return new Response("{}");
    }) as typeof fetch;
    void saveTheme({ theme: "dark" }, send);
    await saveTheme({ theme: "light" }, send);
    expect(arrived).toEqual(['{"theme":"light"}']);
  });
});
