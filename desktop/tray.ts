// The optional menu bar icon (DESIGN-PASS-2 §7.3, D-10): off until it is
// turned on in Settings › Desktop. Pure: main owns the Tray and builds its menu
// from this when it is opened, so "2 min ago" is right at that moment.
import type { MenuItemConstructorOptions } from "electron";
import type { TodaySummary, TrayTask } from "./bridge";

export const TRAY_TASKS = 5;
const TITLE_MAX = 60;

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** What the server sent, checked: at most five tasks, each title one short line. */
export function parseTodaySummary(raw: unknown): TodaySummary {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const tasks: TrayTask[] = [];
  for (const t of Array.isArray(o.tasks) ? o.tasks : []) {
    if (tasks.length >= TRAY_TASKS) break;
    const x = t && typeof t === "object" ? (t as Record<string, unknown>) : {};
    if (typeof x.id !== "string" || !x.id || x.id.length > 100 || typeof x.title !== "string") continue;
    tasks.push({ id: x.id, title: oneLine(x.title, TITLE_MAX) || "Untitled", time: typeof x.time === "string" && /^\d\d:\d\d$/.test(x.time) ? x.time : null, overdue: x.overdue === true });
  }
  return { tasks, syncedAt: typeof o.syncedAt === "string" && !Number.isNaN(Date.parse(o.syncedAt)) ? o.syncedAt : null };
}

/** Beside the icon: the Dock badge's number (overdue + due today), nothing at zero. */
export const trayTitle = (count: number): string => (count > 0 ? String(count) : "");

/** "Synced 2 min ago". */
export function syncedLabel(syncedAt: string | null, now: number): string {
  if (!syncedAt) return "Not synced yet";
  const min = Math.floor(Math.max(0, now - Date.parse(syncedAt)) / 60_000);
  if (min < 1) return "Synced just now";
  if (min < 60) return `Synced ${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `Synced ${h} h ago` : `Synced ${Math.floor(h / 24)} d ago`;
}

export type TrayDeps = {
  summary: TodaySummary;
  now: number;
  tasksOnly: boolean;
  quickAdd: () => void;
  complete: (taskId: string) => void;
  open: () => void;
  sync: () => void;
  settings: () => void;
  quit: () => void;
};

export function trayMenuTemplate(d: TrayDeps): MenuItemConstructorOptions[] {
  const tasks: MenuItemConstructorOptions[] = d.summary.tasks.map((t) => ({
    // A click completes it: the label says what it is and when it is due.
    label: `${t.title}${t.overdue ? " · Overdue" : t.time ? ` · ${t.time}` : ""}`,
    toolTip: "Complete",
    click: () => d.complete(t.id),
  }));
  return [
    { label: "Quick Add Task…", click: d.quickAdd },
    { type: "separator" },
    ...(tasks.length ? tasks : [{ label: "Nothing due today", enabled: false }]),
    { type: "separator" },
    { label: "Open Deska", click: d.open },
    ...(d.tasksOnly ? [] : ([{ label: "Sync Now", click: d.sync }, { label: syncedLabel(d.summary.syncedAt, d.now), enabled: false }] satisfies MenuItemConstructorOptions[])),
    { label: "Settings…", click: d.settings },
    { type: "separator" },
    { label: "Quit Deska", click: d.quit },
  ];
}

/**
 * The icon: a rounded square with a tick, drawn here so no image file has to
 * ship. One channel only (alpha): macOS colours a template image itself, for
 * the light and the dark menu bar. BGRA, `size` × `size`.
 */
export function trayGlyph(size: number): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  const s = size / 16;
  const set = (x: number, y: number, a: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    buf[i + 3] = Math.max(buf[i + 3]!, Math.round(a * 255));
  };
  // The square's outline: 12 units wide, 1.5 thick, corners rounded by 3.
  const r = 3 * s;
  const half = 6 * s;
  const thick = 1.5 * s;
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x + 0.5 - c);
      const dy = Math.abs(y + 0.5 - c);
      // Distance to a rounded rectangle's edge (negative inside).
      const qx = Math.max(dx - (half - r), 0);
      const qy = Math.max(dy - (half - r), 0);
      const dist = Math.hypot(qx, qy) + Math.min(Math.max(dx - (half - r), dy - (half - r)), 0) - r;
      const edge = Math.abs(dist + thick / 2) - thick / 2;
      if (edge < 0.5) set(x, y, Math.min(1, 0.5 - edge));
    }
  }
  // The tick: two strokes, (4.5,8.2) → (7,10.6) → (11.5,5.6).
  const stroke = (x0: number, y0: number, x1: number, y1: number) => {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * s * 4);
    for (let i = 0; i <= steps; i++) {
      const px = (x0 + ((x1 - x0) * i) / steps) * s;
      const py = (y0 + ((y1 - y0) * i) / steps) * s;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const x = Math.floor(px) + ox;
        const y = Math.floor(py) + oy;
        const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
        if (d < 0.75 * s + 0.5) set(x, y, Math.min(1, 0.75 * s + 0.5 - d));
      }
    }
  };
  stroke(4.5, 8.2, 7, 10.6);
  stroke(7, 10.6, 11.5, 5.6);
  return buf;
}
