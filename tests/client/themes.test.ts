// The colour themes (app/styles/themes.css) re-tint the surfaces and the brand
// accent. This is the gate that keeps a new or edited theme readable: every
// text pair the app draws must hold WCAG AA (4.5:1) in light and in dark, and
// the stylesheet and the list in lib/themes.ts must name the same themes.
import { describe, expect, it } from "vitest";
import { COLOR_THEME_IDS, COLOR_THEMES, isColorTheme, storedColorTheme } from "@/lib/themes";
import { parseThemeMessage, saveTheme } from "@/components/app/use-theme";
import { baseTokens, contrast, hex, over, readCss, themeBlocks } from "./css-tokens";

const read = readCss;

const BASE = baseTokens();

const THEME_BLOCKS = themeBlocks();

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
    // "default" and "mac" are the base palette (tokens.css); "mac" adds the system accent's tokens on <html>.
    expect([...THEME_BLOCKS.keys()].sort()).toEqual(COLOR_THEME_IDS.filter((id) => id !== "default" && id !== "mac").sort());
    expect(new Set(COLOR_THEMES.map((t) => t.label)).size).toBe(COLOR_THEMES.length);
    expect(isColorTheme("amber")).toBe(true);
    // The pre-1.5.6 ids are not themes any more, but a stored one still loads its theme.
    expect(isColorTheme("bitcoin")).toBe(false);
    expect(storedColorTheme("bitcoin")).toBe("amber");
    expect(storedColorTheme("lakers")).toBe("royal");
    expect(storedColorTheme("royal")).toBe("royal");
    expect(storedColorTheme("neon")).toBe("default");
    // Nothing stored: a new install follows the Mac's accent (D-02). A stored "default" is Deska green, chosen.
    expect(storedColorTheme(null)).toBe("mac");
    expect(storedColorTheme(undefined)).toBe("mac");
    expect(storedColorTheme("default")).toBe("default");
    expect(COLOR_THEMES[0]?.id).toBe("mac");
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

// The desktop app's Settings is its own window: it tells the others what was picked.
describe("what one window tells the others", () => {
  it("is an appearance or a colour theme the app knows", () => {
    expect(parseThemeMessage({ theme: "dark" })).toEqual({ theme: "dark" });
    expect(parseThemeMessage({ theme: "system" })).toEqual({ theme: "system" });
    for (const id of COLOR_THEME_IDS) expect(parseThemeMessage({ colorTheme: id })).toEqual({ colorTheme: id });
  });

  it("is nothing for anything else", () => {
    for (const raw of [null, undefined, "dark", 3, [], {}, { theme: "sepia" }, { colorTheme: "no-such-theme" }, { colorTheme: 1 }, { macAccent: "#ff0000" }]) {
      expect(parseThemeMessage(raw), JSON.stringify(raw)).toBeNull();
    }
  });
});
