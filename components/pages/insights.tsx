"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { optionColor } from "@/lib/client/colors";
import { encodeState, type ExplorerState } from "@/lib/client/explorer";
import { axisMax, barPointLabel, barsSummary, chartStep, flowPointLabel, flowSummary, flowWeeks, insightStats, parseScope, scopeFilters, scopeParam, scopedIssues, weekLabel, type Scope } from "@/lib/client/insights";
import { plainName } from "@/lib/client/format";
import { OPEN } from "@/lib/client/presets";
import { withoutDefaultScope } from "@/lib/client/team-scope";
import type { ClientIssue } from "@/lib/client/types";
import type { Filter } from "@/lib/views/view";
import { useAppData, useAppViews } from "../app/provider";
import { useDefaultScope } from "../app/team-scope";
import { Page } from "../app/shell";
import { Icon } from "../icons";
import { Avatar, OptionDot, PriorityIcon } from "../props";
import { triageTabs } from "../triage/queues";
import { dimensionOf, primaryDimension, sprintOn } from "@/lib/client/explorer";
import type { DimKey } from "@/lib/client/types";

/** Link to All issues with these filters applied. */
function issuesHref(filters: Filter[], extra: Partial<ExplorerState> = {}): string {
  return `/issues?s=${encodeState({ filters, sort: [{ field: "priority", dir: "desc" }, { field: "updated", dir: "desc" }], layout: "list", ...extra })}`;
}

function Tile({ label, value, sub, href, tone }: { label: string; value: number; sub?: ReactNode; href: string; tone?: "warning" | "critical" }) {
  return (
    <Link href={href} className="group rounded-xl border border-line bg-surface p-4 transition-[border-color,background-color] hover:border-line-field hover:bg-bg/40">
      <p className="flex items-center justify-between text-dsm text-muted">
        {label}
        <Icon name="chevronRight" size={13} className="text-faint opacity-0 transition-[opacity,transform] group-hover:translate-x-0.5 group-hover:opacity-100" />
      </p>
      <p className={`mt-2 text-dlg font-semibold tracking-tight tabular-nums ${tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : ""}`}>
        {value.toLocaleString()}
      </p>
      {sub && <p className="mt-1.5 text-dxs text-faint">{sub}</p>}
    </Link>
  );
}

type Bar = { key: string; label: string; icon?: ReactNode; color?: string | null; n: number; href: string };

/** Horizontal distribution bars: subtle full-width track, option-tinted fill when an option has a colour, count + share. */
function BarList({ title, bars, total, note }: { title: string; bars: Bar[]; total: number; note?: string }) {
  const max = Math.max(1, ...bars.map((b) => b.n));
  const list = useRef<HTMLUListElement>(null);
  return (
    <section className="rounded-xl border border-line bg-surface p-4" data-chart={title}>
      <h2 className="text-dsm font-semibold">{title}</h2>
      {note && <p className="mt-0.5 text-dxs text-faint">{note}</p>}
      {/* The chart in words, above it (DESIGN-PASS-2 §9). */}
      <p className="mt-1 text-dxs text-muted" data-chart-summary>
        {barsSummary(bars, total)}
      </p>
      <ul
        ref={list}
        className="mt-3 space-y-1"
        // Tab reaches each bar; the arrow keys move between them, as in a list.
        onKeyDown={(e) => {
          const points = [...(list.current?.querySelectorAll<HTMLElement>("[data-chart-point]") ?? [])];
          const to = chartStep(e.key, points.indexOf(document.activeElement as HTMLElement), points.length);
          if (to === null || e.metaKey || e.ctrlKey || e.altKey) return;
          e.preventDefault();
          points[to]?.focus();
        }}
      >
        {bars.map((b) => {
          const share = Math.round((b.n / Math.max(1, total)) * 100);
          return (
            <li key={b.key}>
              <Link href={b.href} data-chart-point aria-label={barPointLabel(b, total)} className="group grid grid-cols-[minmax(0,9.5rem)_1fr_4.75rem] items-center gap-2.5 rounded-md px-1.5 py-1 transition-colors hover:bg-hover active:bg-active" title={`${b.label}: ${b.n} (${share}%)`}>
                <span className="flex min-w-0 items-center gap-1.5 text-dsm text-muted group-hover:text-fg">
                  {b.icon}
                  <span className="truncate">{b.label}</span>
                </span>
                <span className="h-3 overflow-hidden rounded-[4px] bg-field">
                  <span
                    className={`block h-full rounded-[4px] transition-opacity group-hover:opacity-85 ${b.color ? "" : "bg-series-1"}`}
                    style={{
                      width: `${(b.n / max) * 100}%`,
                      minWidth: b.n ? 3 : 0,
                      backgroundColor: b.color ? optionColor(b.color) : undefined,
                    }}
                  />
                </span>
                <span className="text-right text-dxs tabular-nums text-muted">
                  <span className="font-medium text-fg">{b.n.toLocaleString()}</span>
                  <span className="ml-1 text-faint">{share}%</span>
                </span>
              </Link>
            </li>
          );
        })}
        {bars.length === 0 && <li className="py-3 text-center text-dxs text-faint">No data</li>}
      </ul>
    </section>
  );
}

/** Created vs closed per week: two series, legend + hover tooltip, one axis. */
function FlowChart({ issues, today }: { issues: ClientIssue[]; today: string }) {
  const WEEKS = 12;
  const weeks = useMemo(() => flowWeeks(issues, today, WEEKS), [issues, today]);
  const [hover, setHover] = useState<number | null>(null);
  // The one week Tab lands on; the arrow keys move it (a roving tab stop). It starts on the latest week.
  const [stop, setStop] = useState(WEEKS - 1);
  const plot = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  // The tooltip is placed before its first paint: centred over its week and kept
  // inside the chart. It then only fades; nothing moves it afterwards.
  useLayoutEffect(() => {
    const [box, el] = [plot.current, tip.current];
    const col = hover === null ? null : (box?.querySelector<HTMLElement>(`[data-week="${hover}"]`) ?? null);
    if (!box || !el || !col) return;
    const centre = col.offsetLeft + col.offsetWidth / 2;
    el.style.left = `${Math.round(Math.max(0, Math.min(box.clientWidth - el.offsetWidth, centre - el.offsetWidth / 2)))}px`;
  }, [hover]);
  const hovered = hover === null ? null : (weeks[hover] ?? null);
  const max = Math.max(1, ...weeks.flatMap((w) => [w.created, w.closed]));
  const nice = axisMax(max);
  const H = 160;
  const label = weekLabel;
  const totals = weeks.reduce((a, w) => ({ created: a.created + w.created, closed: a.closed + w.closed }), { created: 0, closed: 0 });

  return (
    <section className="rounded-xl border border-line bg-surface p-4 lg:col-span-2" data-chart="Opened vs closed per week">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-dsm font-semibold">Opened vs closed per week</h2>
          <p className="mt-0.5 text-dxs text-faint">Last {WEEKS} weeks · closed issues are synced for the import window only</p>
          {/* The chart in words, above it (DESIGN-PASS-2 §9). */}
          <p className="mt-1 text-dxs text-muted" data-chart-summary>
            {flowSummary(weeks)}
          </p>
        </div>
        <div className="flex items-center gap-4 text-dxs text-muted" aria-label="Legend">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-control bg-series-1" /> Opened <span className="tabular-nums text-faint">{totals.created}</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-control bg-series-2" /> Closed <span className="tabular-nums text-faint">{totals.closed}</span>
          </span>
        </div>
      </div>
      <div className="relative mt-4" onMouseLeave={() => setHover(null)}>
        <div className="pointer-events-none absolute inset-x-0 top-0" style={{ height: H }}>
          {[0, 0.5, 1].map((f) => (
            <div key={f} className="absolute inset-x-0 border-t border-line-soft" style={{ top: H - f * H }}>
              <span className="absolute -top-2 right-full mr-1 text-d2xs tabular-nums text-faint">{nice * f}</span>
            </div>
          ))}
        </div>
        <div ref={plot} className="relative ml-6">
          <div
            role="group"
            aria-label="Opened and closed per week. The arrow keys move between weeks."
            className="grid items-end gap-1"
            style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))`, height: H }}
            onKeyDown={(e) => {
              const to = chartStep(e.key, stop, WEEKS);
              if (to === null || e.metaKey || e.ctrlKey || e.altKey) return;
              e.preventDefault();
              setStop(to);
              plot.current?.querySelector<HTMLElement>(`[data-week="${to}"]`)?.focus();
            }}
          >
            {weeks.map((w, k) => (
              <div
                key={w.start}
                data-week={k}
                data-chart-point
                // One point per week: VoiceOver reads the week and both numbers; focus shows the same tooltip the pointer does.
                role="img"
                aria-label={flowPointLabel(w)}
                tabIndex={k === stop ? 0 : -1}
                onFocus={() => {
                  setStop(k);
                  setHover(k);
                }}
                onBlur={() => setHover((h) => (h === k ? null : h))}
                className="flex h-full items-end justify-center gap-[2px] rounded-md px-0.5"
                onMouseEnter={() => setHover(k)}
                style={{ background: hover === k ? "var(--hover)" : undefined }}
              >
                <span className="w-full max-w-3.5 rounded-t-[4px] bg-series-1" style={{ height: (w.created / nice) * H }} />
                <span className="w-full max-w-3.5 rounded-t-[4px] bg-series-2" style={{ height: (w.closed / nice) * H }} />
              </div>
            ))}
          </div>
          {hovered && (
            // Keyed by week: each week's tooltip is a new element, placed before it is painted.
            <div key={hover} ref={tip} role="tooltip" className="anim-fade pointer-events-none absolute bottom-full left-0 z-10 mb-2 w-36 rounded-lg bg-popover p-2 text-dxs shadow-pop">
              <p className="font-semibold">Week of {label(hovered.start)}</p>
              <p className="mt-1 flex justify-between text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-sm bg-series-1" />
                  Opened
                </span>
                <span className="tabular-nums text-fg">{hovered.created}</span>
              </p>
              <p className="flex justify-between text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="size-2 rounded-sm bg-series-2" />
                  Closed
                </span>
                <span className="tabular-nums text-fg">{hovered.closed}</span>
              </p>
              <p className="mt-1 flex justify-between border-t border-line-soft pt-1 text-muted">
                <span>Net</span>
                <span className={`tabular-nums font-medium ${hovered.created - hovered.closed > 0 ? "text-warning" : "text-fg"}`}>
                  {hovered.created - hovered.closed > 0 ? `+${hovered.created - hovered.closed}` : hovered.created - hovered.closed}
                </span>
              </p>
            </div>
          )}
        </div>
        <div className="ml-6 mt-1.5 grid gap-1 text-center text-d2xs text-faint" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` }}>
          {weeks.map((w, k) => (
            <span key={w.start} className={k % 2 ? "hidden sm:block" : ""}>
              {label(w.start)}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Whole repo, a dimension value, a Release or a saved view; the URL (`?scope=`) keeps it. */
function ScopePicker({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) {
  const { data } = useAppData();
  const { views } = useAppViews();
  const { meta } = data;
  const value = scopeParam(scope) ?? "";
  return (
    <label className="flex items-center gap-2 text-dsm text-muted">
      Scope
      <select
        aria-label="Scope"
        value={value}
        onChange={(e) => onChange(parseScope(e.target.value))}
        className="h-7 max-w-[14rem] rounded-md border border-line bg-field px-2 text-dsm text-fg outline-none hover:border-line-field focus:border-focus"
      >
        <option value="">Whole repo</option>
        {meta.dimensions
          .filter((d) => !d.missing)
          .map((d) => (
            <optgroup key={d.id} label={d.name}>
              {d.options.map((t) => (
                <option key={t.id} value={`dim:${d.id}:${t.id}`}>
                  {plainName(t.name) || t.name}
                </option>
              ))}
            </optgroup>
          ))}
        {sprintOn(meta) && (
          <optgroup label="Release">
            {[...meta.releases].reverse().map((r) => (
              <option key={r.id} value={`release:${r.id}`}>
                Release {r.title}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="Saved view">
          {views.map((v) => (
            <option key={v.id} value={`view:${v.id}`}>
              {v.name}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}

export function InsightsPage() {
  const { data, avatarOf } = useAppData();
  const { views } = useAppViews();
  const { meta, issues } = data;
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  // No scope in the URL: the viewer's default dimension value, if they set one (the user menu).
  const { scope: defaultScope } = useDefaultScope();
  const scope = useMemo<Scope>(
    () => (params.has("scope") ? parseScope(params.get("scope")) : defaultScope ? { kind: "dim", field: defaultScope.dimension.id, id: defaultScope.optionId } : parseScope(null)),
    [params, defaultScope],
  );
  const tabs = useMemo(() => triageTabs(meta), [meta]);
  const sprints = sprintOn(meta);
  const missingView = scope.kind === "view" && scopeFilters(scope, views) === null;
  const scoped = useMemo(() => scopedIssues(issues, scope, views, meta), [issues, scope, views, meta]);
  // Links keep the scope's filters, so a number opens exactly the issues it counts:
  // with a wider scope than the default team, the lists must not add that team.
  const scopeF = useMemo(() => scopeFilters(scope, views) ?? [], [scope, views]);
  const href = (filters: Filter[], extra: Partial<ExplorerState> = {}) => issuesHref(withoutDefaultScope([...scopeF, ...filters], defaultScope), extra);
  // The pages with a queue of their own count the same issues only when they show the whole repo.
  const wholeRepo = scope.kind === "all" && !defaultScope;
  const setParam = (key: string, value: string | null) => {
    const u = new URLSearchParams(params.toString());
    if (value) u.set(key, value);
    else u.delete(key);
    router.replace(u.size ? `${path}?${u}` : path, { scroll: false });
  };

  const s = useMemo(() => insightStats(scoped, meta, tabs[0]!.base), [scoped, meta, tabs]);

  const total = s.open.length;
  const pct = (n: number) => `${Math.round((n / Math.max(1, total)) * 100)}% of open`;
  const fieldBars = (field: DimKey | "priority", m: Map<string, number>): Bar[] => {
    const dim = field === "priority" ? undefined : dimensionOf(meta, field);
    const opts = field === "priority" ? [...meta.fields.priority].reverse() : (dim?.options ?? []);
    const bars: Bar[] = opts.map((o) => ({
      key: o.id,
      label: dim ? plainName(o.name) || o.name : o.name,
      icon: field === "priority" ? <PriorityIcon option={o} total={meta.fields.priority.length} size={13} /> : <OptionDot color={o.color} size={7} />,
      color: dim && o.color && o.color.toUpperCase() !== "GRAY" ? o.color : null,
      n: m.get(o.id) ?? 0,
      href: href([OPEN, { field, op: "in", values: [o.id] }]),
    }));
    if (dim) bars.sort((a, b) => b.n - a.n);
    const none = m.get("∅") ?? 0;
    if (none) bars.push({ key: "∅", label: `No ${dim ? dim.name : field}`, icon: <span className="size-[7px] rounded-full border border-dashed border-faint" />, color: "GRAY", n: none, href: href([OPEN, { field, op: "empty" }]) });
    return bars.filter((b) => b.n > 0 || field === "priority");
  };
  const triageDim = primaryDimension(meta);
  const topN = (m: Map<string, number>, n: number) => [...m.entries()].filter(([k]) => k !== "∅").sort((a, b) => b[1] - a[1]).slice(0, n);

  return (
    <Page title="Insights" icon={<Icon name="chart" size={15} />} actions={<ScopePicker scope={scope} onChange={(sc) => setParam("scope", scopeParam(sc) ?? "all")} />}>
      <div className="space-y-4 p-4 md:p-6">
        {missingView && <p className="rounded-lg bg-hover px-3 py-2 text-dsm text-muted">That view doesn&apos;t exist any more, so there is nothing to count. Pick another scope.</p>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Tile label="Open issues" value={total} href={href([OPEN])} />
          <Tile label="Needs triage" value={s.triage} sub={`${pct(s.triage)} · no priority${triageDim ? ` or ${triageDim.name.toLowerCase()}` : ""}`} href={wholeRepo ? "/triage" : href(tabs[0]!.base)} tone={s.triage ? "warning" : undefined} />
          {sprints && <Tile label="Not in a release" value={s.noRelease} sub={pct(s.noRelease)} href={wholeRepo ? "/backlog" : href([OPEN, { field: "release", op: "empty" }])} />}
          <Tile label="Stale" value={s.stale} sub="no update in 90+ days" href={wholeRepo ? "/triage?tab=stale" : href(tabs.find((t) => t.id === "stale")!.base)} tone={s.stale ? "critical" : undefined} />
          <Tile label="Opened" value={s.created30} sub="last 30 days" href={href([{ field: "created", op: "within_days", days: 30 }], { sort: [{ field: "created", dir: "desc" }] })} />
          <Tile label="Closed" value={s.closed30} sub="last 30 days" href={href([{ field: "closed", op: "within_days", days: 30 }], { sort: [{ field: "updated", dir: "desc" }] })} />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <FlowChart issues={scoped} today={meta.today} />
          {meta.dimensions
            .filter((d) => !d.missing)
            .map((d) => (
              <BarList key={d.id} title={`Open issues by ${d.name}`} total={total} bars={fieldBars(d.key, s.byDim.get(d.id) ?? new Map())} />
            ))}
          <BarList title="Open issues by priority" total={total} bars={fieldBars("priority", s.byPriority)} />
          <BarList
            title="Open issues by type"
            total={total}
            bars={[
              ...meta.issueTypes.map((t) => ({ key: t.id, label: t.name, icon: <OptionDot color={t.color} size={7} />, color: t.color, n: s.byType.get(t.id) ?? 0, href: href([OPEN, { field: "type", op: "in", values: [t.id] }]) })),
              { key: "∅", label: "No type", icon: <span className="size-[7px] rounded-full border border-dashed border-faint" />, color: "GRAY", n: s.byType.get("∅") ?? 0, href: href([OPEN, { field: "type", op: "empty" }]) },
            ].filter((b) => b.n > 0)}
          />
          <BarList
            title="Age of open issues"
            note="Time since the issue was opened"
            total={total}
            bars={s.ages.map((a) => ({
              key: a.key,
              label: a.label,
              n: a.n,
              href: href(
                [OPEN, ...(a.lo > 0 ? [{ field: "created" as const, op: "older_than_days" as const, days: a.lo }] : []), ...(Number.isFinite(a.hi) ? [{ field: "created" as const, op: "within_days" as const, days: a.hi }] : [])],
                { sort: [{ field: "created", dir: "asc" }] },
              ),
            }))}
          />
          <BarList
            title="Open issues by assignee"
            note="Top 10"
            total={total}
            bars={[
              ...topN(s.byAssignee, 10).map(([login, n]) => ({ key: login, label: login, icon: <Avatar login={login} url={avatarOf(login)} size={15} />, n, href: href([OPEN, { field: "assignee", op: "in", values: [login] }]) })),
              ...(s.byAssignee.get("∅") ? [{ key: "∅", label: "Unassigned", icon: <Icon name="user" size={13} className="text-faint" />, n: s.byAssignee.get("∅")!, href: href([OPEN, { field: "assignee", op: "empty" }]) }] : []),
            ]}
          />
          <BarList
            title="Open issues by label"
            note="Top 10"
            total={total}
            bars={topN(s.byLabel, 10).map(([id, n]) => {
              const label = meta.labels.find((l) => l.id === id);
              return {
                key: id,
                label: label?.name ?? id,
                icon: <OptionDot color={label?.color} size={7} />,
                color: label?.color,
                n,
                href: href([OPEN, { field: "label", op: "in", values: [id] }]),
              };
            })}
          />
        </div>
        <p className="text-dxs text-faint">
          Counts are computed from the synced cache in your browser. Click any number or bar to open the matching issues.
        </p>
      </div>
    </Page>
  );
}
