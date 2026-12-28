// Commands the menu bar, the keyboard and (DP3) the context menus share
// (DESIGN-PASS-2 §5.2). Pure: which command a key press means, where a Go item
// leads, what day a Schedule item means. components/app/commands.tsx runs them.
import { GO_PAGES, SHORTCUTS, shortcutFor, type GoPage, type MenuCommand, type Shortcut, type TaskSchedule } from "@/desktop/menu-state";
import { addDays } from "@/lib/tasks/dates";

/** A window event that runs a command: `detail` is `{ command, arg }`. */
export const COMMAND_EVENT = "deska:command";
/**
 * What a command acts on when the caller knows (a right-click on a row): issue
 * numbers or a task id. Without it the command acts on what is selected, open
 * or focused, as the menu bar's does.
 */
export type CommandOn = { issues?: number[]; task?: string };
export type CommandDetail = { command: MenuCommand; arg?: string; on?: CommandOn };

export function runCommand(command: MenuCommand, arg?: string, on?: CommandOn): void {
  window.dispatchEvent(new CustomEvent<CommandDetail>(COMMAND_EVENT, { detail: { command, arg, on } }));
}

/** The parts of a KeyboardEvent a shortcut is matched on. */
export type KeyPress = { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

type Parsed = { cmd: boolean; ctrl: boolean; alt: boolean; shift: boolean; key: string };

/** "Shift+CmdOrCtrl+O" → its modifiers and key. `Ctrl+Cmd+S` needs both (⌃⌘S). */
function parseAccelerator(accelerator: string): Parsed {
  const parts = accelerator.split("+");
  const key = parts.pop()!;
  const has = (name: string) => parts.includes(name);
  return { cmd: has("CmdOrCtrl") || has("Cmd"), ctrl: has("Ctrl"), alt: has("Alt"), shift: has("Shift"), key };
}

/** The physical key of an accelerator's last part: letters, digits and the few named keys the table uses. */
function codeOf(key: string): string {
  if (/^[A-Z]$/.test(key)) return `Key${key}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return ({ Enter: "Enter", Backspace: "Backspace", "[": "BracketLeft", "]": "BracketRight", ",": "Comma", "/": "Slash" } as Record<string, string>)[key] ?? key;
}

function matches(s: Shortcut, e: KeyPress, mac: boolean, byLetter = false): boolean {
  const a = parseAccelerator(s.accelerator);
  // ⌘ on a Mac, Ctrl elsewhere. A shortcut that needs both (⌃⌘S) exists on a Mac only.
  const mod = mac ? e.metaKey : e.ctrlKey;
  const ctrl = mac ? e.ctrlKey : false;
  if (a.ctrl && a.cmd && !mac) return false;
  // By physical key: ⌥ and ⇧ change the character a key types. `byLetter`
  // also takes the letter typed, as a Mac menu does on a layout like AZERTY.
  const key = e.code === codeOf(a.key) || (byLetter && /^[A-Z]$/.test(a.key) && e.key.toUpperCase() === a.key);
  return mod === a.cmd && ctrl === (a.ctrl && a.cmd) && e.altKey === a.alt && e.shiftKey === a.shift && key;
}

/**
 * Whether a menu-bar command is only the echo of a key the page chose not to
 * act on, and must not run. The menu bar shows the `page` and `list` keys (A,
 * ↩, ?, ⌘↩, ⌘⌫) but leaves them to the page. On a Mac it registers them all
 * the same (Electron's `registerAccelerator: false` is Linux and Windows
 * only), so a key the page let through comes back from the menu as the
 * command: an "a" typed in the label search opened the Assignee picker.
 * `busy` is `keyboardBusy` of that key press: typing, or a dialog open.
 */
export function menuEchoesKey(command: MenuCommand, arg: string | undefined, press: KeyPress & { busy: boolean }, mac: boolean): boolean {
  const s = shortcutFor(command, arg);
  return press.busy && s != null && s.owner !== "menu" && matches(s, press, mac, true);
}

/**
 * The `page` shortcuts this key press means: usually one, two for ⌘↩ (Complete
 * on a task, Open in New Tab on an issue), and the caller picks by what is
 * focused. `menu` and `list` shortcuts are not the page's key handler's to run.
 */
export function shortcutsFor(e: KeyPress, mac: boolean): Shortcut[] {
  if (!e.metaKey && !e.ctrlKey) return [];
  return SHORTCUTS.filter((s) => s.owner === "page" && matches(s, e, mac));
}

const GLYPH: Record<string, string> = { Shift: "⇧", Alt: "⌥", Ctrl: "⌃", Cmd: "⌘", CmdOrCtrl: "⌘", Enter: "↩", Backspace: "⌫" };
const WORD: Record<string, string> = { CmdOrCtrl: "Ctrl", Cmd: "Ctrl", Enter: "Enter", Backspace: "Backspace" };

/** A shortcut as a menu shows it: "⇧⌘O" on a Mac, "Ctrl+Shift+O" elsewhere. */
export function acceleratorText(accelerator: string, mac: boolean): string {
  const parts = accelerator.split("+");
  if (mac) {
    const key = parts.pop()!;
    // The order every Mac menu uses: ⌃ ⌥ ⇧ ⌘, then the key.
    const order = ["Ctrl", "Alt", "Shift", "Cmd", "CmdOrCtrl"];
    return [...parts].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((p) => GLYPH[p] ?? p).join("") + (GLYPH[key] ?? key);
  }
  const words = parts.map((p) => WORD[p] ?? p);
  // Ctrl first, once (⌃⌘S is a Mac-only shortcut and never shown elsewhere).
  return [...new Set(["Ctrl", ...words].filter((w) => words.includes(w)))].join("+");
}

/** Commands whose keys are a text field's own while one is being typed in (⌘Z, ⌘↩, ⌘⌫). */
const TEXT_KEYS: ReadonlySet<MenuCommand> = new Set(["undo", "redo", "task.complete", "task.delete", "issue.openTab"]);
export const yieldsToTextField = (command: MenuCommand): boolean => TEXT_KEYS.has(command);

/** Where a Go item leads. `current` needs the sprint in progress; null when there is none. */
export function goPath(page: GoPage, currentReleaseId: string | null): string | null {
  switch (page) {
    case "home":
      return "/home";
    case "today":
      return "/tasks/today";
    case "inbox":
      return "/tasks";
    case "upcoming":
      return "/tasks/upcoming";
    case "my":
      return "/my";
    case "triage":
      return "/triage";
    case "backlog":
      return "/backlog";
    case "board":
      return "/board";
    case "current":
      return currentReleaseId ? `/releases/${currentReleaseId}` : null;
    case "epics":
      return "/epics";
    case "views":
      return "/views";
    case "insights":
      return "/insights";
  }
}
export const isGoPage = (v: unknown): v is GoPage => GO_PAGES.some((p) => p.id === v);

/**
 * The state the confirmed Close/Reopen Issue dialog writes: the one it named,
 * for the issue as it was when it opened (`asked`). Null when a sync got the
 * issue there meanwhile (`now`): there is nothing left to write.
 */
export function confirmedState(asked: string, now: string): "open" | "closed" | null {
  return asked !== now ? null : asked === "open" ? "closed" : "open";
}

/** The day a Schedule item means; null for "Pick Date…" (the task opens with its date field). Next Week is the coming Monday. */
export function scheduleDay(schedule: TaskSchedule, today: string): string | null {
  if (schedule === "today") return today;
  if (schedule === "tomorrow") return addDays(today, 1);
  if (schedule === "pick") return null;
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(today, ((8 - weekday) % 7) || 7);
}
