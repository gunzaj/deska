import { describe, expect, it } from "vitest";
import { hashColor } from "@/lib/client/colors";
import { COLOR_THEME_IDS } from "@/lib/themes";
import { baseTokens, contrast, declarations, hex, MODES, over, readCss, themeBlocks } from "./css-tokens";

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function luminance([r, g, b]: [number, number, number]): number {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

function whiteContrast(css: string): number {
  const m = /^hsl\((\d+) (\d+)% (\d+)%\)$/.exec(css);
  if (!m) throw new Error(`unexpected colour ${css}`);
  const rgb = hslToRgb(Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100);
  return 1.05 / (luminance(rgb) + 0.05);
}

describe("hashColor", () => {
  it("is deterministic per key", () => {
    expect(hashColor("alice")).toBe(hashColor("alice"));
  });

  it("keeps white avatar initials at 4.5:1 or better on every hue", () => {
    // Keys that hit all 360 hues: the hash is (h * 31 + code) % 360.
    const hues = new Set<string>();
    for (let i = 0; i < 5000 && hues.size < 360; i++) hues.add(hashColor(`user-${i}`));
    expect(hues.size).toBe(360);
    for (const c of hues) expect(whiteContrast(c), c).toBeGreaterThanOrEqual(4.5);
    for (const login of ["alice", "bob", "carol", "dave"]) expect(whiteContrast(hashColor(login))).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the keyboard focus ring", () => {
  const base = baseTokens();
  const themes = themeBlocks();

  // WCAG 2.2 1.4.11: a focus indicator needs 3:1 against what it sits on. The
  // ring is drawn on the page, on cards, on popovers and on the sunken sidebar.
  for (const id of COLOR_THEME_IDS) {
    for (const mode of MODES) {
      it(`${id} (${mode}): --focus is solid and 3:1 or better on every surface`, () => {
        const tokens = { ...base, ...(themes.get(id) ?? {}) };
        const focus = hex(tokens.focus![mode]);
        expect(focus[3], "no alpha").toBe(1);
        const failures: string[] = [];
        for (const ground of ["bg", "surface", "popover", "sunken"]) {
          const ratio = contrast(focus, hex(tokens[ground]![mode]));
          if (ratio < 3) failures.push(`on ${ground}: ${ratio.toFixed(2)}`);
        }
        expect(failures).toEqual([]);
      });
    }
  }
});

describe("Increase Contrast (prefers-contrast: more)", () => {
  const css = readCss("app/styles/accessibility.css");
  const block = /@media \(prefers-contrast: more\) \{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? "";
  const more = declarations(block);
  const base = baseTokens();
  const themes = themeBlocks();

  it("applies to every colour theme, after the themes", () => {
    expect(block).toMatch(/:root,\s*\[data-color-theme\] \{/);
    const globals = readCss("app/globals.css");
    expect(globals.indexOf("accessibility.css")).toBeGreaterThan(globals.indexOf("themes.css"));
  });

  it("each border steps up to the next-darker border token", () => {
    expect(more["border-soft"]).toEqual(base.border);
    expect(more.border).toEqual(base["border-field"]);
    expect(more["border-field"]).toEqual(base["border-field-hover"]);
  });

  it("the focus ring is 3px", () => {
    expect(block).toMatch(/:focus-visible \{\s*outline-width: 3px;/);
  });

  for (const id of COLOR_THEME_IDS) {
    for (const mode of MODES) {
      it(`${id} (${mode}): secondary text is 7:1 or better on every surface`, () => {
        const tokens = { ...base, ...(themes.get(id) ?? {}), ...more };
        const failures: string[] = [];
        for (const ground of ["bg", "surface", "popover", "sunken"]) {
          const under = hex(tokens[ground]![mode]);
          const ratio = contrast(over(hex(tokens["fg-muted"]![mode]), under), under);
          if (ratio < 7) failures.push(`fg-muted on ${ground}: ${ratio.toFixed(2)}`);
          const faint = contrast(over(hex(tokens["fg-faint"]![mode]), under), under);
          if (faint < 4.5) failures.push(`fg-faint on ${ground}: ${faint.toFixed(2)}`);
        }
        expect(failures).toEqual([]);
      });
    }
  }
});

describe("Reduce Transparency (prefers-reduced-transparency: reduce)", () => {
  it("every material becomes its solid token", () => {
    const css = readCss("app/styles/accessibility.css");
    const materials = [...css.matchAll(/^ {2}(--material-[a-z-]+): var\((--[a-z-]+)\);/gm)].map((m) => [m[1], m[2]]);
    expect(materials.length).toBeGreaterThan(0);
    const reduced = /@media \(prefers-reduced-transparency: reduce\) \{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? "";
    for (const [name, solid] of materials) expect(reduced, name).toContain(`${name}: var(${solid}) !important;`);
    // No material is set anywhere else without going through these tokens.
    for (const file of ["app/styles/tokens.css", "app/styles/themes.css"]) expect(readCss(file)).not.toMatch(/--material-/);
  });
});
