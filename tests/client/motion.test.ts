// UI pass §5: three durations and two easings, as tokens, and nothing in the
// shared animation classes that is not one of them. The exit of a dialog, a
// popover, a panel or the drawer lasts exactly one token, read off the page.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { motionMs, parseDuration, restoreField, STILL_CSS, type Field } from "@/components/ui/presence";

const TOKENS = readFileSync(path.join(process.cwd(), "app/styles/tokens.css"), "utf8");
const GLOBALS = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

/** The declarations of every `selector { … }` rule in `css`, innermost block only. */
function rules(css: string, selector: RegExp): string[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => selector.test(m[1]!.trim())).map((m) => m[2]!);
}

describe("motion tokens", () => {
  it("defines the three durations and two easings of §5", () => {
    const root = rules(TOKENS, /^:root$/).join("\n");
    expect(root).toMatch(/--dur-1:\s*100ms/);
    expect(root).toMatch(/--dur-2:\s*160ms/);
    expect(root).toMatch(/--dur-3:\s*240ms/);
    expect(root).toMatch(/--ease-out:\s*cubic-bezier\(0\.2, 0, 0, 1\)/);
    expect(root).toMatch(/--ease-in-out:\s*cubic-bezier\(0\.4, 0, 0\.2, 1\)/);
  });

  it("collapses the durations to zero under reduced motion, at the token layer", () => {
    const at = TOKENS.indexOf("@media (prefers-reduced-motion: reduce)");
    expect(at).toBeGreaterThan(-1);
    const block = TOKENS.slice(at, TOKENS.indexOf("@theme", at));
    for (const t of ["--dur-1", "--dur-2", "--dur-3"]) expect(block).toMatch(new RegExp(`${t}:\\s*0ms`));
  });

  it("makes a bare transition-* class fade on the tokens", () => {
    expect(TOKENS).toMatch(/--default-transition-duration:\s*var\(--dur-1\)/);
    expect(TOKENS).toMatch(/--default-transition-timing-function:\s*var\(--ease-out\)/);
  });

  it("keeps literal durations and easings out of the enter, exit and toast classes", () => {
    const names = ["pop", "slide", "fade", "pop-out", "slide-out", "fade-out", "toast-in", "toast-out"];
    for (const name of names) {
      const [body] = rules(GLOBALS, new RegExp(`^\\.anim-${name}$`));
      expect(body, `.anim-${name}`).toBeDefined();
      expect(body, `.anim-${name}`).toMatch(/var\(--dur-[123]\) var\(--ease-(?:out|in-out)\)/);
      expect(body, `.anim-${name}`).not.toMatch(/\d+m?s\b|ease-in(?!-out)|\sease-out|cubic-bezier/);
    }
  });
});

describe("the exit duration read off the page", () => {
  it("reads milliseconds and seconds", () => {
    expect(parseDuration("160ms")).toBe(160);
    expect(parseDuration(" 100ms ")).toBe(100);
    expect(parseDuration("0.16s")).toBe(160);
    expect(parseDuration(".2s")).toBe(200);
    expect(parseDuration("0ms")).toBe(0);
  });

  it("treats a missing or odd value as no exit at all", () => {
    expect(parseDuration("")).toBe(0);
    expect(parseDuration("fast")).toBe(0);
    expect(parseDuration("var(--dur-1)")).toBe(0);
  });

  it("is zero where there is no page", () => {
    expect(motionMs("--dur-2")).toBe(0);
  });
});

describe("the still copy of a closing surface", () => {
  /** A cloned field whose value, like a real file input's, only takes "". */
  const clone = (tagName: string, type?: string): Field => {
    let value = "";
    return {
      tagName,
      type,
      checked: false,
      get value() {
        return value;
      },
      set value(v: string | undefined) {
        if (type === "file" && v !== "") throw new DOMException("The input element's type ('file') only accepts the empty string", "InvalidStateError");
        value = v ?? "";
      },
    };
  };

  it("puts back typed text, ticks and choices", () => {
    const text = clone("INPUT", "text");
    restoreField({ tagName: "INPUT", type: "text", value: "draft", checked: false }, text);
    expect(text.value).toBe("draft");
    const box = clone("INPUT", "checkbox");
    restoreField({ tagName: "INPUT", type: "checkbox", value: "on", checked: true }, box);
    expect(box.checked).toBe(true);
    const area = clone("TEXTAREA");
    restoreField({ tagName: "TEXTAREA", value: "notes" }, area);
    expect(area.value).toBe("notes");
  });

  it("leaves a file input holding a file alone instead of throwing while it renders", () => {
    const file = clone("INPUT", "file");
    expect(() => restoreField({ tagName: "INPUT", type: "file", value: "C:\\fakepath\\backup.json", checked: false }, file)).not.toThrow();
    expect(file.value).toBe("");
  });

  it("stops the animations inside it, so nothing replays from its first frame", () => {
    expect(STILL_CSS).toMatch(/^\*, \*::before, \*::after \{ animation: none !important; \}$/);
  });
});
