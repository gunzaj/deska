// DESIGN-PASS-2 §9: one flat master in the accent's green, a dark and a tinted variant, and an .icns made from it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { iconFile, iconVariant } from "../../desktop/app-icon";
import { APP_ICONS, DEFAULT_APP_ICON } from "../../desktop/bridge";
import { MASTER, VARIANTS } from "../../scripts/app-icon.mjs";

const master = readFileSync("desktop/assets/icon/master.svg", "utf8");
const tokens = readFileSync("app/styles/tokens.css", "utf8");
const token = (name: string) => /light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/.exec(tokens.split(`--${name}:`)[1]!)!;

/** Width and height from a PNG's first chunk. */
function pngSize(png: Buffer): [number, number] {
  expect(png.subarray(0, 8).toString("latin1")).toBe("\x89PNG\r\n\x1a\n");
  expect(png.subarray(12, 16).toString("latin1")).toBe("IHDR");
  // Colour type 6: RGBA, so the corners outside the icon's shape can be clear.
  expect(png[25]).toBe(6);
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

describe("the master", () => {
  it("is flat: two colours, no shadow, no gradient, no bitmap", () => {
    const colours = new Set(master.replace(/<!--[\s\S]*?-->/g, "").match(/#[0-9a-fA-F]{3,8}\b/g));
    expect([...colours].sort()).toEqual([MASTER.ground, MASTER.mark].sort());
    expect(master).not.toMatch(/<filter|feDropShadow|feGaussianBlur|Gradient|<image|opacity/i);
  });

  it("is drawn in the default accent and the ink Deska writes on it", () => {
    expect(MASTER.ground).toBe(token("brand")[1]);
    expect(MASTER.mark).toBe(token("brand-on")[1]);
    expect(VARIANTS.light).toEqual(MASTER);
    // Dark: the accent as dark mode draws it, on the dark surface.
    expect(VARIANTS.dark).toEqual({ ground: token("surface")[2], mark: token("brand")[2] });
    // Tinted: no hue at all, so the system's tint is the only colour.
    for (const c of Object.values(VARIANTS.tinted)) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThanOrEqual(8);
    }
  });

  it("keeps the macOS icon grid: a 824 px shape centred on a 1024 px canvas", () => {
    expect(master).toContain('viewBox="0 0 1024 1024"');
    expect(master).toContain('<rect x="100" y="100" width="824" height="824"');
  });
});

describe("what ships", () => {
  it("the .icns holds every size macOS asks for, each a PNG of that size", () => {
    const icns = readFileSync("desktop/assets/icon.icns");
    expect(icns.subarray(0, 4).toString("latin1")).toBe("icns");
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const found = new Map<string, [number, number]>();
    for (let at = 8; at < icns.length; ) {
      const type = icns.subarray(at, at + 4).toString("latin1");
      const length = icns.readUInt32BE(at + 4);
      expect(length).toBeGreaterThan(8);
      if (type !== "TOC ") found.set(type, pngSize(icns.subarray(at + 8, at + length)));
      at += length;
    }
    expect(Object.fromEntries(found)).toEqual({
      icp4: [16, 16], icp5: [32, 32], icp6: [64, 64], ic07: [128, 128], ic08: [256, 256], ic09: [512, 512], ic10: [1024, 1024],
      ic11: [32, 32], ic12: [64, 64], ic13: [256, 256], ic14: [512, 512],
    });
  });

  it("the Dock images are 1024 px, in the three variants, and Settings has its thumbnail", () => {
    for (const file of ["deska.png", "deska-dark.png", "deska-tinted.png"]) expect(pngSize(readFileSync(`desktop/assets/app-icons/${file}`)), file).toEqual([1024, 1024]);
    expect(pngSize(readFileSync("public/app-icons/deska-128.png"))).toEqual([128, 128]);
    // The light Dock image is the .icns's largest picture: one drawing.
    const icns = readFileSync("desktop/assets/icon.icns");
    expect(icns.includes(readFileSync("desktop/assets/app-icons/deska.png"))).toBe(true);
  });

  it("the flat icon is the default and the first in the picker", () => {
    expect(DEFAULT_APP_ICON).toBe("deska");
    expect(APP_ICONS[0]).toEqual({ id: "deska", name: "Deska green" });
    expect(APP_ICONS).toHaveLength(9);
  });
});

describe("the Dock icon", () => {
  it("follows light and dark, and the system's icon style where it has one", () => {
    expect(iconVariant(null, false)).toBe("light");
    expect(iconVariant(undefined, true)).toBe("dark");
    expect(iconVariant("RegularDark", false)).toBe("dark");
    expect(iconVariant("RegularLight", true)).toBe("light");
    expect(iconVariant("TintedDark", false)).toBe("tinted");
    expect(iconVariant("TintedLight", true)).toBe("tinted");
    // A style it does not know (automatic, clear, or a later one) follows light and dark.
    expect(iconVariant("RegularAutomatic", true)).toBe("dark");
    expect(iconVariant("ClearAutomatic", false)).toBe("light");
    expect(iconVariant(7, true)).toBe("dark");
  });

  it("only the Deska icon has variants; the earlier icons keep their one image", () => {
    expect(iconFile("deska", "light")).toBe("deska.png");
    expect(iconFile("deska", "dark")).toBe("deska-dark.png");
    expect(iconFile("deska", "tinted")).toBe("deska-tinted.png");
    expect(iconFile("coral", "dark")).toBe("coral.png");
    expect(iconFile("violet", "tinted")).toBe("violet.png");
    for (const bad of ["../icon", "", null, 3, "deska-dark"]) expect(iconFile(bad, "dark")).toBeNull();
  });
});
