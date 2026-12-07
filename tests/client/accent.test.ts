// The Mac's accent as Deska's accent (DESIGN-PASS-2 D-02): whatever colour
// System Settings holds, the tokens made from it keep every text pair the app
// draws at 4.5:1, in light and in dark.
import { describe, expect, it } from "vitest";
import { ACCENT_GROUNDS, ACCENT_TOKENS, accentStyle, accentTokens, parseAccent } from "@/lib/accent";
import { ACCENT_SETTLE_MS, accentHex, accentWatcher, checkUntilSettled } from "@/desktop/accent";
import { baseTokens, contrast, declarations, hex, MODES, over } from "./css-tokens";

const BASE = baseTokens();

/** macOS's accent choices (multicolour is the blue), light and dark variants, and the extremes. */
const ACCENTS = [
  "#007aff", "#0a84ff", // blue
  "#a550a7", "#bf5af2", // purple
  "#f74f9e", "#ff375f", // pink
  "#ff5257", "#ff453a", // red
  "#f7821b", "#ff9f0a", // orange
  "#ffc600", "#ffd60a", // yellow
  "#62ba46", "#32d74b", // green
  "#8c8c8c", "#98989d", // graphite
  "#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#808080", "#60e198",
];

/** The pairs of themes.test.ts that an accent takes part in. */
const PAIRS: [string, string[]][] = [
  ["brand-on", ["brand"]],
  ["brand-on", ["brand-hover"]],
  ["brand-text", ["bg"]],
  ["brand-text", ["surface"]],
  ["brand-text", ["popover"]],
  ["brand-text", ["bg", "brand-soft"]],
  ["brand-text", ["surface", "brand-soft"]],
  ["fg", ["surface", "brand-soft"]],
];

describe("the Mac's accent", () => {
  it("reads what Electron reports and what was stored, and nothing else", () => {
    expect(parseAccent("0A84FFFF")).toBe("#0a84ff");
    expect(parseAccent("#0a84ff")).toBe("#0a84ff");
    expect(parseAccent(" 0a84ff ")).toBe("#0a84ff");
    for (const bad of [null, undefined, "", "blue", "#fff", "0a84f", "0a84ffff0", 7, {}, "url(x)", "#0a84ff; color: red"]) expect(parseAccent(bad), String(bad)).toBeNull();
    expect(accentTokens("nope")).toBeNull();
    expect(accentStyle(null)).toBeUndefined();
  });

  it("the grounds it is measured on are the stylesheet's own", () => {
    for (const mode of MODES) {
      for (const name of ["bg", "surface", "popover"] as const) expect(ACCENT_GROUNDS[mode][name], `${name} ${mode}`).toBe(BASE[name]![mode]);
    }
  });

  it("gives every accent token as a light-dark() pair of plain colours", () => {
    const tokens = accentTokens("#0a84ff")!;
    expect(Object.keys(tokens)).toEqual([...ACCENT_TOKENS]);
    for (const t of ACCENT_TOKENS) {
      expect(BASE[t.slice(2)], `${t} is a base token`).toBeDefined();
      expect(tokens[t], t).toMatch(/^light-dark\(#[0-9a-f]{6}([0-9a-f]{2})?, #[0-9a-f]{6}([0-9a-f]{2})?\)$/);
    }
    // The fill is the accent itself, in both modes.
    expect(tokens["--brand"]).toBe("light-dark(#0a84ff, #0a84ff)");
  });

  for (const accent of ACCENTS) {
    it(`${accent} keeps every accent text pair at 4.5:1 in light and dark`, () => {
      const css = Object.entries(accentTokens(accent)!)
        .map(([k, v]) => `${k}: ${v};`)
        .join("\n");
      const tokens = { ...BASE, ...declarations(css) };
      const failures: string[] = [];
      for (const mode of MODES) {
        const color = (name: string) => hex(tokens[name]![mode]);
        for (const [text, layers] of PAIRS) {
          const ground = layers.map(color).reduce((under, top) => over(top, under));
          const ratio = contrast(over(color(text), ground), ground);
          if (ratio < 4.5) failures.push(`${mode}: ${text} on ${layers.join(" + ")}: ${ratio.toFixed(2)}`);
        }
      }
      expect(failures).toEqual([]);
    });
  }
});

describe("the desktop's accent watcher", () => {
  it("hands the page #rrggbb, and null where the system has no accent", () => {
    expect(accentHex("0A84FFFF")).toBe("#0a84ff");
    expect(accentHex("")).toBeNull();
    expect(accentHex(undefined)).toBeNull();
    const none = accentWatcher(
      () => {
        throw new Error("not supported");
      },
      () => undefined,
    );
    expect(none.current()).toBeNull();
  });

  it("tells the page only when the colour really changed", () => {
    let system = "0A84FFFF";
    const heard: (string | null)[] = [];
    const w = accentWatcher(
      () => system,
      (a) => heard.push(a),
    );
    expect(w.current()).toBe("#0a84ff");
    w.check();
    expect(heard).toEqual([]);
    system = "BF5AF2FF";
    w.check();
    w.check();
    expect(heard).toEqual(["#bf5af2"]);
    expect(w.current()).toBe("#bf5af2");
  });

  it("reads again shortly after the system's notice: the first read can still be the old colour", () => {
    let system = "0A84FFFF";
    const heard: (string | null)[] = [];
    const w = accentWatcher(
      () => system,
      (a) => heard.push(a),
    );
    const waiting: { run: () => void; ms: number }[] = [];
    // The notice arrives before the system has the new colour.
    checkUntilSettled(w, (run, ms) => waiting.push({ run, ms }));
    expect(heard).toEqual([]);
    expect(waiting.map((t) => t.ms)).toEqual(ACCENT_SETTLE_MS.filter((ms) => ms > 0));
    expect(waiting.length).toBeGreaterThan(0);
    system = "FF375FFF";
    for (const t of waiting) t.run();
    // Heard once, however many reads followed.
    expect(heard).toEqual(["#ff375f"]);
  });
});
