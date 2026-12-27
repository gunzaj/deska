// The visual system of design pass 2 (DESIGN-PASS-2 §9, SPEC §4.12 "Visual
// system and words"): one way to show depth, colours with one job each, type
// roles. Read from the source, so a class added later is the one checked. The
// computed-style half of the depth rule is tests/e2e/visual-system.spec.ts.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { baseTokens, contrast, hex, MODES, over, readCss, themeBlocks } from "./css-tokens";

function sources(dir: string): { file: string; text: string }[] {
  const out: { file: string; text: string }[] = [];
  for (const e of readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const file = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...sources(file));
    else if (/\.tsx?$/.test(e.name)) out.push({ file, text: readFileSync(path.join(process.cwd(), file), "utf8") });
  }
  return out;
}

const COMPONENTS = [...sources("components"), ...sources("app")];

/** A Tailwind class without its variants: `md:hover:border-line` is `border-line`. */
const bare = (cls: string) => cls.slice(cls.lastIndexOf(":") + 1);
/** Draws a line around or along the box. Not a colour or a width of none. */
const isBorder = (cls: string) => /^border(-[trblxy])?(-\d+)?$/.test(cls);
/** A depth shadow. `shadow-none` and the inset rings are not. */
const isShadow = (cls: string) => /^shadow-(raised|pop|modal)$/.test(cls);

describe("depth: a line or a shadow, never both", () => {
  it("no class list draws a border and a depth shadow on the same box", () => {
    const both: string[] = [];
    for (const { file, text } of COMPONENTS) {
      for (const [literal = ""] of text.matchAll(/"[^"\n]*"|`[^`]*`/g)) {
        const classes = literal.slice(1, -1).split(/\s+/).map(bare);
        if (classes.some(isShadow) && classes.some(isBorder)) both.push(`${file}: ${literal.slice(0, 80)}`);
      }
    }
    expect(both).toEqual([]);
  });

  it("what floats has a shadow and no border; a card in the page has a border and no shadow", () => {
    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    // The floating layers.
    for (const file of ["components/ui/dialog.tsx", "components/ui/popover.tsx", "components/ui/toast.tsx", "components/explorer/bulk.tsx"]) {
      expect(read(file), file).toMatch(/shadow-(pop|modal)/);
    }
    // The side panels lost the gradient strip along their edge.
    for (const file of ["components/tasks/panel.tsx", "components/issue/peek.tsx"]) {
      expect(read(file), file).not.toMatch(/before:bg-(gradient|linear)/);
    }
    // A board card is a card in the page.
    expect(read("components/explorer/board.tsx")).not.toMatch(/shadow-raised/);
  });
});

describe("colour has jobs", () => {
  const base = baseTokens();

  it("done is its own token, not the accent", () => {
    for (const mode of MODES) {
      expect(base.ok?.[mode], mode).toBeTruthy();
      expect(base.ok?.[mode]).not.toBe(base.brand?.[mode]);
      expect(base["ok-text"]?.[mode]).not.toBe(base["brand-text"]?.[mode]);
    }
    // A colour theme changes the accent. Done stays the same green in each.
    for (const [id, tokens] of themeBlocks()) {
      expect(Object.keys(tokens).filter((t) => t.startsWith("ok")), id).toEqual([]);
    }
  });

  it("done reads on the page: 3:1 as a fill, 4.5:1 as text, also on its own tint", () => {
    for (const mode of MODES) {
      const surface = hex(base.surface![mode]);
      const soft = over(hex(base["ok-soft"]![mode]), surface);
      expect(contrast(hex(base.ok![mode]), surface), `--ok on --surface, ${mode}`).toBeGreaterThanOrEqual(3);
      expect(contrast(hex(base["ok-text"]![mode]), surface), `--ok-text on --surface, ${mode}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hex(base["ok-text"]![mode]), soft), `--ok-text on --ok-soft, ${mode}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("only what is done or succeeded wears the done colour: no count, no zero, no button", () => {
    // Every use, by file. A new one is a decision: add it here only if it marks
    // something finished or a success, never an empty list or "nothing overdue".
    const allowed = new Set([
      "components/app/sidebar.tsx", // the "Synced" dot
      "components/github/import-progress.tsx", // a finished import step, the import bar
      "components/issue/sub-issues.tsx", // closed sub-issues, as a share of the bar
      "components/pages/home-panels.tsx", // the sprint's done share, "Sprint complete"
      "components/pages/home.tsx", // "N tasks finished today"
      "components/pages/sprint-header.tsx", // the same on the sprint page
      "components/tasks/bits.tsx", // the completed check
      "components/triage/walk-summary.tsx", // the handled share of a finished triage walk
      "components/tasks/list-options.tsx", // only the completed portion of daily and scoped project work
    ]);
    const users = COMPONENTS.filter(({ text }) => /\b(text|bg|border|ring|fill|stroke)-ok\b|\b(text|bg)-ok-(text|soft)\b|var\(--ok/.test(text)).map((s) => s.file);
    expect(users.filter((f) => !allowed.has(f))).toEqual([]);
    // The accent is not a stand-in for it: a progress bar is not brand-coloured.
    for (const { file, text } of COMPONENTS) {
      expect(/data-(sprint|sub)-progress[^>]*bg-brand/.test(text), file).toBe(false);
    }
  });

  it("native controls and the text cursor follow the accent", () => {
    const css = readCss("app/globals.css");
    expect(css).toMatch(/accent-color:\s*var\(--brand\)/);
    expect(css).toMatch(/caret-color:\s*var\(--brand-text\)/);
  });
});

describe("type roles", () => {
  it("an issue number is set in the body font with tabular figures, not in monospace", () => {
    const mono: string[] = [];
    for (const { file, text } of COMPONENTS) {
      text.split("\n").forEach((line, i) => {
        if (/font-mono/.test(line) && /#\{|\.number\b|issueNumber/.test(line)) mono.push(`${file}:${i + 1}`);
      });
    }
    expect(mono).toEqual([]);
  });

  it("11 px is for what is glanced at, not read: nothing sets a sentence in it", () => {
    // `text-d2xs` stays on key hints, counts, initials and axis labels. A line
    // that holds words to read (a note, a date, a description) uses `text-dxs`.
    const read: string[] = [];
    for (const { file, text } of COMPONENTS) {
      text.split("\n").forEach((line, i) => {
        if (/text-d2xs/.test(line) && /<p\b/.test(line)) read.push(`${file}:${i + 1}`);
      });
    }
    expect(read).toEqual([]);
  });

  it("headings balance their lines and paragraphs do not end on one word", () => {
    const css = readCss("app/globals.css");
    expect(css).toMatch(/h1,\s*h2,\s*h3\s*\{\s*text-wrap:\s*balance/);
    expect(css).toMatch(/p\s*\{\s*text-wrap:\s*pretty/);
  });

  it("a page's title is its one h1", () => {
    const shell = readFileSync(path.join(process.cwd(), "components/app/shell.tsx"), "utf8");
    expect(shell).toMatch(/titleAs: Title = "h1"/);
    // A page that writes its own h1 says so, and hands the header a plain box.
    for (const { file, text } of COMPONENTS) {
      if (!/<h1\b/.test(text) || !/<Page\b/.test(text)) continue;
      expect(/titleAs=/.test(text), file).toBe(true);
    }
  });
});

describe("words: Title Case names a command, sentence case says something", () => {
  /** Button and menu labels: every word capitalised but the short joining ones. */
  const titled = (s: string) => s.split(" ").every((w, i) => (i > 0 && /^(a|an|the|and|or|of|to|in|on|for|as|by|from|with|is)$/.test(w)) || !/^[a-z]/.test(w));

  it("the command palette names its commands in Title Case", () => {
    const palette = readFileSync(path.join(process.cwd(), "components/app/palette.tsx"), "utf8");
    const labels = [...palette.matchAll(/\blabel: "([^"]+)"/g)].map((m) => m[1]!);
    expect(labels.length).toBeGreaterThan(20);
    expect(labels.filter((l) => !titled(l))).toEqual([]);
  });

  it("a dialog's name is a window title", () => {
    const loose: string[] = [];
    for (const { file, text } of COMPONENTS) {
      for (const [, label = ""] of text.matchAll(/<Dialog\b[^\n]*?\blabel="([^"]+)"/g)) if (!titled(label)) loose.push(`${file}: ${label}`);
    }
    expect(loose).toEqual([]);
  });

  it("the native menus and dialogs do the same", () => {
    const loose: string[] = [];
    for (const file of ["desktop/menu.ts", "desktop/row-menus.ts", "desktop/dock-menu.ts", "desktop/tray.ts"]) {
      const text = readFileSync(path.join(process.cwd(), file), "utf8");
      for (const [, label = ""] of text.matchAll(/\blabel: "([^"]+)"/g)) {
        // A line of status in a menu is a sentence, not a command.
        if (/^Nothing |^No /.test(label)) continue;
        if (!titled(label)) loose.push(`${file}: ${label}`);
      }
    }
    expect(loose).toEqual([]);
    expect(readFileSync(path.join(process.cwd(), "desktop/recovery.ts"), "utf8")).toContain('"Try Again"');
  });
});

describe("one New button, and a sidebar that only navigates", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

  it("every empty state has a button, or says it is waiting for something", () => {
    const bare: string[] = [];
    let seen = 0;
    for (const { file, text } of COMPONENTS) {
      for (const [use = ""] of text.matchAll(/<EmptyHint\b[\s\S]*?\n?\s*\/>/g)) {
        seen++;
        if (!/\baction=|\bpending\b/.test(use)) bare.push(`${file}: ${use.slice(0, 60).replace(/\s+/g, " ")}`);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(bare).toEqual([]);
  });

  it("the filled button is New, or the default button of a form, a dialog or a set-up step", () => {
    // Every file that draws a filled button. A page in the main window is not
    // here: its actions are outline or plain, and New is the one filled button.
    const allowed = new Set([
      "components/app/window-tools.tsx", // New
      // Whole-window states with no New button: loading, an error, a lost session, set-up.
      "app/(app)/error.tsx",
      "components/app/loading.tsx",
      "components/app/status-banner.tsx",
      "components/github/onboarding.tsx",
      "components/github/import-progress.tsx",
      // A form's default button: connecting GitHub, the field mapping, calendars.
      "components/github/token.tsx",
      "components/github/mapping.tsx",
      "components/calendar/calendar-settings.tsx",
      // Dialogs, popovers and confirmations.
      "components/app/commands.tsx",
      "components/calendar/event-popover.tsx",
      "components/explorer/bulk.tsx",
      "components/explorer/save-view-dialog.tsx",
      "components/issue/edits.tsx",
      "components/pages/plan.tsx",
      "components/pages/release-notes.tsx",
      "components/pages/triage-run.tsx",
      "components/pages/views.tsx",
      "components/tasks/compose.tsx",
      "components/tasks/organize.tsx",
      "components/tasks/plan-my-day.tsx",
      "components/tasks/ramble.tsx",
      "components/tasks/schedule.tsx",
      "components/tasks/sections.tsx",
      "components/tasks/store.tsx",
      "components/tasks/tidy-inbox.tsx",
      "components/triage/queue-ai.tsx",
    ]);
    const users = COMPONENTS.filter(({ file, text }) => file !== "components/ui/button.ts" && /btn\.primary|buttonClass\(\)|"primary"/.test(text)).map((s) => s.file);
    expect(users.filter((f) => !allowed.has(f))).toEqual([]);
  });

  it("the sidebar makes nothing: that is the New menu's and the window tools' job", () => {
    const sidebar = read("components/app/sidebar.tsx");
    // (It still renames a project from the row's menu.)
    for (const gone of ["NewLabelDialog", "SaveTaskViewDialog", "RambleDialog", "NotificationBell", "UserMenu", "openCompose", "openPalette"]) {
      expect(sidebar, gone).not.toContain(gone);
    }
    expect(sidebar).toContain("data-settings-link");
    const tools = read("components/app/window-tools.tsx");
    for (const here of ["data-new-button", "data-new-menu", "data-search-button", "NotificationBell"]) expect(tools, here).toContain(here);
    // The bell is before Back and Forward; the window tools keep one for a narrow screen.
    expect(read("components/app/tabs.tsx")).toMatch(/data-titlebar-cluster[\s\S]*NotificationBell[\s\S]*data-history-buttons/);
  });

  it("New, Q and \u2318N start from what the page shows: the page registers its defaults", () => {
    const store = read("components/tasks/store.tsx");
    expect(store).toMatch(/prefill \?\? composeDefaults\.current \?\? \{\}/);
    expect(read("components/pages/tasks.tsx")).toContain("useComposeDefaults(prefill)");
  });

  it("a suggestion is marked wherever a model's words are shown", () => {
    for (const file of ["components/issue/ai-suggestion.tsx", "components/tasks/ai-task-assist.tsx", "components/tasks/plan-my-day.tsx", "components/ai/ask.tsx"]) {
      expect(read(file), file).toContain("<SuggestionMark");
    }
    expect(read("components/ai/suggestion-mark.tsx")).toContain("Nothing changes until you accept it.");
  });
});
