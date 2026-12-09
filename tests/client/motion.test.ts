// UI pass §5 and DESIGN-PASS-2 §8: three durations and two curves, as tokens,
// and nothing in the shared animation classes that is not one of them. What the
// keyboard changes does not animate; reduced motion fades instead of freezing.
// The exit of a dialog, a popover, a panel or the drawer lasts exactly one
// token, read off the page.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keyMeansKeyboard, pointerMoved } from "@/components/app/input-modality";
import { popoverOrigin } from "@/components/ui/popover";
import { motionMs, parseDuration, restoreField, STILL_CSS, type Field } from "@/components/ui/presence";
import { ROW_H } from "@/lib/density";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const TOKENS = read("app/styles/tokens.css");
const GLOBALS = read("app/globals.css");

/** Every `.tsx` and `.ts` file under `dir`, as paths from the repository root. */
function sources(dir: string): string[] {
  return readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
    const at = `${dir}/${e.name}`;
    return e.isDirectory() ? sources(at) : /\.tsx?$/.test(e.name) ? [at] : [];
  });
}

/** The declarations of every `selector { … }` rule in `css`, innermost block only. */
function rules(css: string, selector: RegExp): string[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => selector.test(m[1]!.trim())).map((m) => m[2]!);
}

describe("motion tokens", () => {
  it("defines the three durations and the two curves", () => {
    const root = rules(TOKENS, /^:root$/).join("\n");
    expect(root).toMatch(/--dur-1:\s*100ms/);
    expect(root).toMatch(/--dur-2:\s*160ms/);
    expect(root).toMatch(/--dur-3:\s*240ms/);
    // One curve for what enters and leaves; the other only for movement within the screen.
    expect(root).toMatch(/--ease-out:\s*cubic-bezier\(0\.23, 1, 0\.32, 1\)/);
    expect(root).toMatch(/--ease-in-out:\s*cubic-bezier\(0\.4, 0, 0\.2, 1\)/);
    expect(root).toMatch(/--motion:\s*1;/);
  });

  it("makes reduced motion gentler, not none, at the token layer", () => {
    const at = TOKENS.indexOf("@media (prefers-reduced-motion: reduce)");
    expect(at).toBeGreaterThan(-1);
    const block = TOKENS.slice(at, TOKENS.indexOf("@theme", at));
    // Nothing travels, and every fade takes the shortest step. No duration is zero.
    expect(block).toMatch(/--motion:\s*0;/);
    expect(block).toMatch(/--dur-2:\s*100ms/);
    expect(block).toMatch(/--dur-3:\s*100ms/);
    expect(block).not.toMatch(/--dur-1/);
    expect(block).not.toMatch(/:\s*0ms/);
  });

  it("makes a bare transition-* class fade on the tokens", () => {
    expect(TOKENS).toMatch(/--default-transition-duration:\s*var\(--dur-1\)/);
    expect(TOKENS).toMatch(/--default-transition-timing-function:\s*var\(--ease-out\)/);
  });

  it("keeps literal durations and easings out of the shared animation classes", () => {
    const names = ["pop", "slide", "fade", "pop-out", "slide-out", "fade-out", "toast-in", "toast-out", "row-collapse", "glide", "check-fill"];
    for (const name of names) {
      const [body] = rules(GLOBALS, new RegExp(`^\\.anim-${name}$`));
      expect(body, `.anim-${name}`).toBeDefined();
      expect(body, `.anim-${name}`).toMatch(/var\(--dur-[123]\) var\(--ease-(?:out|in-out)\)/);
      expect(body, `.anim-${name}`).not.toMatch(/\d+m?s\b|ease-in(?!-out)|\sease-out|cubic-bezier/);
    }
  });

  it("uses the one curve for everything that enters or leaves, and the other only for the glide", () => {
    for (const name of ["pop", "slide", "fade", "pop-out", "slide-out", "fade-out", "toast-in", "toast-out", "row-collapse", "check-fill"]) {
      const [body] = rules(GLOBALS, new RegExp(`^\\.anim-${name}$`));
      expect(body, `.anim-${name}`).toMatch(/var\(--ease-out\)/);
    }
    expect(rules(GLOBALS, /^\.anim-glide$/)[0]).toMatch(/var\(--ease-in-out\)/);
  });

  it("multiplies every distance and scale of an entrance or exit by --motion", () => {
    const bare = GLOBALS.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const name of ["pop", "slide", "pop-out", "slide-out", "toast-in", "toast-out", "glide", "celebrate", "bell-ring"]) {
      const at = bare.indexOf(`@keyframes deska-${name} {`);
      expect(at, name).toBeGreaterThan(-1);
      const frames = bare.slice(at, bare.indexOf("\n}\n", at));
      const moves = [...frames.matchAll(/transform:\s*([^;]+);/g)].map((m) => m[1]!).filter((v) => v !== "none" && v !== "scale(1)");
      expect(moves.length, name).toBeGreaterThan(0);
      for (const v of moves) expect(v, `${name}: ${v}`).toContain("var(--motion)");
    }
    // A collapsing row keeps its height when nothing may move.
    expect(bare).toMatch(/height:\s*calc\(var\(--row-from\) \* \(1 - var\(--motion\)\)\)/);
  });

  it("never turns animations off for reduced motion, so a spinner keeps turning", () => {
    const bare = GLOBALS.replace(/\/\*[\s\S]*?\*\//g, "");
    const star = rules(bare, /^\*,\s*\*::before,\s*\*::after$/).join("\n");
    expect(star).toMatch(/transition-property:\s*color, background-color/);
    expect(star).not.toMatch(/animation/);
    expect(star).not.toMatch(/transition:\s*none/);
  });

  it("fades nothing that the keyboard changed", () => {
    const bare = GLOBALS.replace(/\/\*[\s\S]*?\*\//g, "");
    const [body] = rules(bare, /^html\[data-input="keyboard"\] \.transition-colors,\s*\.transition-colors:is\(\[data-focused\], \[aria-selected="true"\], :focus-visible\)$/);
    expect(body).toMatch(/transition-property:\s*none !important/);
  });

  it("has no completion pop left, and no overshoot on the check", () => {
    expect(GLOBALS).not.toMatch(/deska-check-pop|anim-check-pop/);
    const bits = read("components/tasks/bits.tsx");
    expect(bits).not.toMatch(/setTimeout|matchMedia|CHECK_POP/);
    // The task is completed on the click itself, before any animation.
    expect(bits).toMatch(/collapseOnLeave\(row, fillCheck\);\s*onToggle\(\);/);
  });

  it("gives the row height and the skeleton delay one home", () => {
    const root = rules(TOKENS, /^:root$/).join("\n");
    expect(root).toMatch(new RegExp(`--row-h:\\s*${ROW_H}px`));
    expect(root).toMatch(/--skeleton-delay:\s*200ms/);
    expect(rules(GLOBALS, /^\.anim-skeleton$/)[0]).toMatch(/deska-late 0s linear var\(--skeleton-delay\) backwards/);
    const skeleton = read("components/ui/skeleton.tsx");
    expect(skeleton).toContain("h-[var(--row-h)]");
    expect(skeleton).toContain("anim-skeleton");
    expect(skeleton).not.toContain("animate-pulse");
  });
});

describe("icons that move", () => {
  const bare = GLOBALS.replace(/\/\*[\s\S]*?\*\//g, "");

  it("names every icon for the stylesheet", () => {
    expect(read("components/icons.tsx")).toMatch(/data-icon=\{name\}/);
  });

  it("turns the refresh arrow and the plus on a button's hover, on the tokens, and only as far as --motion allows", () => {
    expect(rules(bare, /^button > svg:is\(\[data-icon="refresh"\], \[data-icon="plus"\]\)$/)[0]).toMatch(/transition:\s*transform var\(--dur-2\) var\(--ease-out\)/);
    for (const icon of ["refresh", "plus"]) {
      const [body] = rules(bare, new RegExp(`^button:hover:not\\(:disabled\\) > svg\\[data-icon="${icon}"\\]`));
      expect(body, icon).toMatch(/transform:\s*rotate\(calc\(90deg \* var\(--motion\)\)\)/);
    }
    // A sync glyph that is spinning keeps its spin.
    expect(bare).toMatch(/svg\[data-icon="refresh"\]:not\(\.animate-spin\)/);
  });

  it("flickers the AI bolt on hover with opacity only, so Reduce Motion keeps it", () => {
    const [body] = rules(bare, /^button:hover:not\(:disabled\) > svg\[data-icon="zap"\]$/);
    expect(body).toMatch(/animation:\s*deska-flicker var\(--dur-3\) var\(--ease-out\)/);
    const at = bare.indexOf("@keyframes deska-flicker {");
    const frames = bare.slice(at, bare.indexOf("\n}\n", at));
    expect(frames).toMatch(/opacity/);
    expect(frames).not.toMatch(/transform/);
  });

  it("rings the bell on a new unread entry, never on the first load, with a colour that Reduce Motion keeps", () => {
    const [body] = rules(bare, /^\.anim-bell-ring$/);
    expect(body).toMatch(/deska-bell-ring 600ms var\(--ease-in-out\)/);
    expect(body).toMatch(/deska-bell-colour 600ms var\(--ease-out\)/);
    const notes = read("components/tasks/notifications.tsx");
    // Counted only when a poll after the first brings unread entries the page had not seen.
    expect(notes).toMatch(/const fresh = seen\.current \? /);
    expect(notes).toMatch(/if \(fresh\.length\) \{\s*setRings\(\(r\) => r \+ 1\);/);
    expect(notes).toMatch(/<Icon key=\{rings\} name="bell" size=\{15\} className=\{rings \? "anim-bell-ring" : undefined\} \/>/);
  });
});

describe("motion in the components", () => {
  const files = sources("components");

  it("asks the reduced-motion media query nowhere: the tokens own it", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/prefers-reduced-motion/);
  });

  it("has no literal duration or easing class left", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/\bduration-\d|\bduration-\[\d|\bease-(?:in|out|linear)\b(?!-)/);
  });

  it("does not grow a tab on hover or fade a tab switch", () => {
    const tabs = read("components/app/tabs.tsx");
    expect(tabs).not.toMatch(/transition-\[width\]|hover:w-/);
    const tab = tabs.slice(tabs.indexOf('role="tab"'), tabs.indexOf('<Icon name={isPinned && !compact'));
    expect(tab).not.toContain("transition-colors");
  });

  it("opens the palette, Quick Add and the shortcuts sheet with no animation", () => {
    expect(read("components/app/palette.tsx")).toMatch(/<Dialog .*label="Command Palette".* instant>/);
    expect(read("components/tasks/compose.tsx")).toMatch(/<Dialog .*label="New Task".* instant>/);
    expect(read("components/app/shortcuts.tsx")).toMatch(/<Dialog .*label="Keyboard Shortcuts".* instant>/);
  });

  it("marks the focused row, so its highlight is never a fade", () => {
    expect(read("components/explorer/layouts.tsx").match(/data-focused=\{focused \? "" : undefined\}/g)).toHaveLength(2);
    expect(read("components/explorer/board.tsx")).toContain('data-focused={focused ? "" : undefined}');
    expect(read("components/tasks/task-row.tsx")).toContain('data-focused={active ? "" : undefined}');
  });

  it("reads the toast's exit off the token", () => {
    expect(read("components/ui/toast.tsx")).toContain('motionMs("--dur-2")');
  });
});

describe("what was used last", () => {
  it("takes any key but a bare modifier as the keyboard", () => {
    for (const k of ["j", "k", "Enter", "Escape", "Tab", "ArrowDown", " "]) expect(keyMeansKeyboard(k), k).toBe(true);
    for (const k of ["Shift", "Meta", "Control", "Alt", "CapsLock"]) expect(keyMeansKeyboard(k), k).toBe(false);
  });

  it("takes a move as the pointer only when the pointer itself moved", () => {
    // The first one has nothing to compare with; the page scrolling under a still pointer sends the same place again.
    expect(pointerMoved(null, { x: 10, y: 10 })).toBe(false);
    expect(pointerMoved({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(false);
    expect(pointerMoved({ x: 10, y: 10 }, { x: 11, y: 10 })).toBe(true);
    expect(pointerMoved({ x: 10, y: 10 }, { x: 10, y: 9 })).toBe(true);
  });
});

describe("where a popover grows from", () => {
  it("is the corner that touches its trigger", () => {
    expect(popoverOrigin(false, "start")).toBe("top left");
    expect(popoverOrigin(false, "end")).toBe("top right");
    expect(popoverOrigin(true, "start")).toBe("bottom left");
    expect(popoverOrigin(true, "end")).toBe("bottom right");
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
