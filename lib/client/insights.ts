// Insights (IMPROVEMENTS F4): the numbers behind the page, scoped to the whole
// repo, a dimension value (e.g. one team), a Release or any saved view. Pure, so a scope's counts can be
// tested against the explorer filtered the same way.
import type { Filter, View } from "../views/view";
import { dimKey } from "../sync/field-map";
import { runExplorer } from "./explorer";
import type { ClientIssue, ClientMeta } from "./types";

const DAY = 86_400_000;

export type Scope = { kind: "all" } | { kind: "release" | "view"; id: string } | { kind: "dim"; field: string; id: string };
export const ALL_SCOPE: Scope = { kind: "all" };

/** `dim:<field id>:<option id>`, `release:<iteration id>`, `view:<view id>`; anything else is the whole repo. */
export function parseScope(raw: string | null | undefined): Scope {
  const d = /^dim:([^:]+):(.+)$/.exec(raw ?? "");
  if (d) return { kind: "dim", field: d[1]!, id: d[2]! };
  const m = /^(release|view):(.+)$/.exec(raw ?? "");
  return m ? { kind: m[1] as "release" | "view", id: m[2]! } : ALL_SCOPE;
}

export function scopeParam(s: Scope): string | null {
  if (s.kind === "all") return null;
  return s.kind === "dim" ? `dim:${s.field}:${s.id}` : `${s.kind}:${s.id}`;
}

/** The filters a scope means. A saved view runs its filters and ignores its layout and sort. Null: a view that doesn't exist (any more). */
export function scopeFilters(s: Scope, views: Pick<View, "id" | "filters">[]): Filter[] | null {
  switch (s.kind) {
    case "all":
      return [];
    case "dim":
      return [{ field: dimKey(s.field), op: "in", values: [s.id] }];
    case "release":
      return [{ field: "release", op: "in", values: [s.id] }];
    case "view": {
      const v = views.find((x) => x.id === s.id);
      return v ? v.filters : null;
    }
  }
}

export function scopedIssues(issues: ClientIssue[], s: Scope, views: Pick<View, "id" | "filters">[], meta: ClientMeta): ClientIssue[] {
  const filters = scopeFilters(s, views);
  // A view scope that no longer exists matches nothing, not the whole repo.
  if (!filters) return [];
  return filters.length ? runExplorer(issues, filters, [], meta) : issues;
}

export const AGE_BUCKETS = [
  { key: "7", label: "Under a week", lo: 0, hi: 7 },
  { key: "30", label: "1–4 weeks", lo: 7, hi: 30 },
  { key: "90", label: "1–3 months", lo: 30, hi: 90 },
  { key: "180", label: "3–6 months", lo: 90, hi: 180 },
  { key: "365", label: "6–12 months", lo: 180, hi: 365 },
  { key: "old", label: "Over a year", lo: 365, hi: Infinity },
];

export function insightStats(issues: ClientIssue[], meta: ClientMeta, triageBase: Filter[]) {
  const open = issues.filter((i) => i.state === "open");
  const now = Date.parse(`${meta.today}T23:59:59Z`);
  // Never negative: `now` is the end of the viewer's date read as UTC, so west of
  // UTC in the evening an issue made in the last hours is "after" it, and a
  // negative age fell out of every bucket.
  const age = (iso: string) => Math.max(0, (now - Date.parse(iso)) / DAY);
  const count = <K extends string>(rows: ClientIssue[], key: (i: ClientIssue) => K[]) => {
    const m = new Map<K, number>();
    for (const r of rows) for (const k of key(r)) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  return {
    open,
    triage: runExplorer(issues, triageBase, [], meta).length,
    noRelease: open.filter((i) => !i.releaseId).length,
    stale: open.filter((i) => age(i.updatedAt) > 90).length,
    created30: issues.filter((i) => age(i.createdAt) <= 30).length,
    closed30: issues.filter((i) => i.closedAt && age(i.closedAt) <= 30).length,
    /** Open issues per value, for each mapped dimension (by field ID). */
    byDim: new Map(meta.dimensions.map((d) => [d.id, count(open, (i) => [i.dims[d.id]?.id ?? "∅"])])),
    byPriority: count(open, (i) => [i.priorityId ?? "∅"]),
    byType: count(open, (i) => [i.typeId ?? "∅"]),
    byAssignee: count(open, (i) => (i.assignees.length ? i.assignees : ["∅"])),
    byLabel: count(open, (i) => i.labelIds),
    ages: AGE_BUCKETS.map((b) => ({ ...b, n: open.filter((i) => age(i.createdAt) >= b.lo && age(i.createdAt) < b.hi).length })),
  };
}

// ---------- Charts that can be read without seeing them (DESIGN-PASS-2 §9) ----------
// Each chart has a one-line summary above it, a label per point for VoiceOver,
// and arrow keys between its points. The words are made here so they are tested.

export type FlowWeek = { start: number; created: number; closed: number };

/** Monday 00:00 UTC of the week `t` is in. */
export function weekStart(t: number): number {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

/** Issues opened and closed per week, for the `count` weeks that end with today's. */
export function flowWeeks(issues: Pick<ClientIssue, "createdAt" | "closedAt">[], today: string, count = 12): FlowWeek[] {
  const end = weekStart(Date.parse(`${today}T12:00:00Z`));
  const list = Array.from({ length: count }, (_, k) => ({ start: end - (count - 1 - k) * 7 * DAY, created: 0, closed: 0 }));
  const idx = (iso: string) => Math.round((weekStart(Date.parse(iso)) - list[0]!.start) / (7 * DAY));
  for (const i of issues) {
    const c = idx(i.createdAt);
    if (c >= 0 && c < count) list[c]!.created++;
    if (i.closedAt) {
      const k = idx(i.closedAt);
      if (k >= 0 && k < count) list[k]!.closed++;
    }
  }
  return list;
}

/** Top of the chart's axis for its largest value: a multiple of 4, so the line halfway up is a whole number too. */
export const axisMax = (max: number) => Math.ceil(Math.max(1, max) / 4) * 4;

export const weekLabel = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** What VoiceOver says for one week of the chart. */
export const flowPointLabel = (w: FlowWeek) => `Week of ${weekLabel(w.start)}: ${w.created} opened, ${w.closed} closed`;

/** The chart in one sentence: the totals, which way the backlog went, and the busiest week. */
export function flowSummary(weeks: FlowWeek[]): string {
  const created = weeks.reduce((n, w) => n + w.created, 0);
  const closed = weeks.reduce((n, w) => n + w.closed, 0);
  if (!created && !closed) return `Nothing was opened or closed in the last ${weeks.length} weeks.`;
  const net = created - closed;
  const trend = net > 0 ? `the backlog grew by ${net}` : net < 0 ? `the backlog shrank by ${-net}` : "the backlog stayed level";
  const busiest = weeks.reduce((a, w) => (w.created + w.closed > a.created + a.closed ? w : a));
  return `${created} opened and ${closed} closed in the last ${weeks.length} weeks: ${trend}. Busiest week: ${weekLabel(busiest.start)} (${busiest.created} opened, ${busiest.closed} closed).`;
}

const share = (n: number, total: number) => `${Math.round((n / Math.max(1, total)) * 100)}%`;

/** What VoiceOver says for one bar. */
export const barPointLabel = (bar: { label: string; n: number }, total: number) => `${bar.label}: ${bar.n.toLocaleString()} ${bar.n === 1 ? "issue" : "issues"}, ${share(bar.n, total)} of open`;

/** A bar chart in one sentence: the largest group and its share, then the next one. */
export function barsSummary(bars: { label: string; n: number }[], total: number): string {
  const ranked = bars.filter((b) => b.n > 0).sort((a, b) => b.n - a.n);
  const [top, next] = ranked;
  if (!top) return "Nothing to count here.";
  // A single bar is all of them only when nothing was left out of the chart (issues without a label are).
  if (!next) return top.n === total ? `All ${top.n.toLocaleString()} in ${top.label}.` : `${top.n.toLocaleString()} of ${total.toLocaleString()} (${share(top.n, total)}) in ${top.label}.`;
  const tie = next.n === top.n;
  return `${tie ? "Most, level with the next" : "Most"}: ${top.label}, ${top.n.toLocaleString()} of ${total.toLocaleString()} (${share(top.n, total)}). Then ${next.label}, ${next.n.toLocaleString()}.`;
}

/**
 * Where an arrow key moves the focus among `count` points from point `at`, or
 * null for any other key. Left and Up go back, Right and Down forward, and the
 * ends do not wrap: a chart has a first and a last point.
 */
export function chartStep(key: string, at: number, count: number): number | null {
  if (count <= 0) return null;
  const to = key === "ArrowLeft" || key === "ArrowUp" ? at - 1 : key === "ArrowRight" || key === "ArrowDown" ? at + 1 : key === "Home" ? 0 : key === "End" ? count - 1 : null;
  return to === null ? null : Math.min(count - 1, Math.max(0, to));
}
