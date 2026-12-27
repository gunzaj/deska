"use client";

// The header of a sprint page (§4.5): Done X / Y and %, days left, counts by
// Status and the scope added since the start. Filters change the numbers, and
// the header says so. Its time bar replays the sprint: dragged back, the numbers
// are those at the end of that day (sprint-replay.tsx).
import { useMemo, useState } from "react";
import { daysBetween, formatDate, lastDay, plainName, pluralize } from "@/lib/client/format";
import { filterSummary, sprintStats, sprintTiming } from "@/lib/client/sprint";
import type { ClientIssue, ClientRelease } from "@/lib/client/types";
import type { Filter } from "@/lib/views/view";
import { useAppData } from "../app/provider";
import { Icon } from "../icons";
import { StatusIcon } from "../props";
import { replayFrames } from "@/lib/client/sprint-replay";
import { useToday } from "../tasks/notifications";
import { useScopeAdded } from "./release-risk";
import { ReplayDay, ReplaySlider } from "./sprint-replay";

export function SprintHeader({ sprint, all, rows, filtered, filters }: { sprint: ClientRelease; all: ClientIssue[]; rows: ClientIssue[]; filtered: boolean; filters: Filter[] }) {
  const { data } = useAppData();
  const { meta } = data;
  const stats = useMemo(() => sprintStats(rows, meta), [rows, meta]);
  const scope = useScopeAdded(sprint);
  const added = useMemo(() => {
    const ids = new Set(scope.ids);
    return rows.filter((i) => ids.has(i.nodeId)).length;
  }, [rows, scope.ids]);
  const timing = sprintTiming(sprint, meta.today);
  const end = lastDay(sprint.endDate);
  const when =
    timing.phase === "current"
      ? `${timing.daysLeft} day${timing.daysLeft === 1 ? "" : "s"} left`
      : timing.phase === "upcoming"
        ? `starts in ${timing.startsIn} day${timing.startsIn === 1 ? "" : "s"}`
        : `ended ${formatDate(end)}`;
  const elapsed = timing.phase === "current" ? Math.min(1, Math.max(0, daysBetween(sprint.startDate, meta.today) / sprint.duration)) : null;
  const label = filtered ? filterSummary(filters, meta, data.issues) : "";
  const donePct = stats.pct ?? 0;
  const doneIds = useMemo(() => new Set(meta.mapping.doneStatusIds), [meta.mapping.doneStatusIds]);
  const firstDoneIdx = meta.fields.status.findIndex((o) => doneIds.has(o.id));
  const inFlightIds = useMemo(
    () =>
      new Set(
        meta.fields.status
          .slice(1, firstDoneIdx > 0 ? firstDoneIdx : meta.fields.status.length)
          .filter((o) => !doneIds.has(o.id))
          .map((o) => o.id),
      ),
    [meta.fields.status, firstDoneIdx, doneIds],
  );
  const { tz } = useToday();
  const frames = useMemo(
    () =>
      scope.history
        ? replayFrames({ rows, sprint, doneStatusIds: meta.mapping.doneStatusIds, addedAt: scope.history.added, doneAt: scope.history.done, today: meta.today, tz })
        : [],
    [rows, sprint, meta.mapping.doneStatusIds, meta.today, scope.history, tz],
  );
  // The day being replayed; null is now. Kept as a date: a sync or midnight adds days, never moves this one.
  const [day, setDay] = useState<string | null>(null);
  const frame = day ? (frames.find((f) => f.day === day) ?? null) : null;
  const shown = frame ?? { ...stats, added };
  const inFlightCount = stats.byStatus.reduce((acc, s) => (s.id && inFlightIds.has(s.id) ? acc + s.n : acc), 0);
  const inFlightPct = stats.counted > 0 ? Math.min(100 - donePct, Math.round((inFlightCount / stats.counted) * 100)) : 0;

  return (
    <div className="shrink-0 border-b border-line px-4 py-2.5" data-sprint-header data-release-summary data-filtered={filtered || undefined}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        {/* Wide enough for "done by 16 Dec", so the numbers beside it stay put in a replay. */}
        <div className="min-w-28">
          <p className="text-dlg font-medium tracking-tight tabular-nums" data-sprint-done>
            {shown.done} / {shown.counted}
            {shown.pct != null && <span className="ml-2 text-dmd text-muted">{shown.pct}%</span>}
            {stats.pct === 100 && (
              <span data-sprint-complete className={`anim-celebrate ml-3 inline-flex ${frame ? "invisible" : ""} items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-dxs font-semibold text-ok-text`}>
                <Icon name="check" size={12} />
                Sprint complete
              </span>
            )}
          </p>
          <p className="mt-1 text-dxs text-muted">
            {frame ? <span data-sprint-as-of>done by {formatDate(frame.day)}</span> : "done"}
            {filtered && (
              <>
                {" · "}
                <span data-sprint-filtered>
                  {label ? `${label} · ` : ""}
                  {rows.length} / {all.length} (filtered)
                </span>
              </>
            )}
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-dxs">
          <div>
            <dt className="text-faint">Remaining</dt>
            <dd className="text-dmd font-semibold tabular-nums" data-sprint-remaining>
              {shown.remaining}
            </dd>
          </div>
          <div>
            <dt className="text-faint">Not planned</dt>
            <dd className="text-dmd font-semibold tabular-nums text-muted" data-sprint-not-planned title="Closed as not planned: left out of the percentage">
              {shown.notPlanned}
            </dd>
          </div>
          <div>
            <dt className="text-faint">Scope added</dt>
            <dd className="text-dmd font-semibold tabular-nums" data-sprint-added title="Put into the sprint after it started">
              {scope.loaded ? shown.added : "…"}
            </dd>
          </div>
          <div>
            <dt className="text-faint">
              {formatDate(sprint.startDate)} – {formatDate(end)}
            </dt>
            <dd className="text-dmd font-semibold" data-sprint-when>
              {frame ? `day ${frames.indexOf(frame) + 1} of ${sprint.duration}` : when}
            </dd>
          </div>
        </dl>
      </div>
      <div
        className="relative mt-2.5 h-1.5 overflow-hidden rounded-full bg-active"
        role="img"
        aria-label={shown.pct == null ? "Nothing to count yet" : `${shown.done} of ${shown.counted} done`}
        title={frame ? undefined : stats.pct == null ? "Nothing to count yet" : `${stats.done} done (${stats.pct}%)${inFlightCount > 0 ? ` · ${inFlightCount} in flight (${inFlightPct}%)` : ""} · ${stats.remaining} remaining`}
      >
        {/* While a day is replayed the bar follows the pointer: no transition to lag behind it. */}
        {shown.counted > 0 && <span className={`block h-full rounded-full bg-ok ${frame ? "" : "transition-[width] duration-[var(--dur-3)] [html[data-input=keyboard]_&]:transition-none"}`} style={{ width: `${shown.pct ?? 0}%` }} />}
        {!frame && inFlightPct > 0 && (
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-0 h-[2px] rounded-r-full bg-info/50 transition-[left,width] duration-[var(--dur-3)]"
            style={{ left: `${donePct}%`, width: `${inFlightPct}%` }}
          />
        )}
      </div>
      {frames.length > 0 ? (
        <ReplaySlider frames={frames} duration={sprint.duration} day={frame?.day ?? null} onDay={setDay} />
      ) : elapsed != null && (
        <div className="relative mt-1 h-0.5 rounded-full bg-active" title={`${Math.round(elapsed * 100)}% of the sprint's time has passed`}>
          <span className="absolute inset-y-0 left-0 rounded-full bg-fg/30" style={{ width: `${elapsed * 100}%` }} />
        </div>
      )}
      {frame && <ReplayDay frame={frame} onBack={() => setDay(null)} />}
      {!frame && stats.byStatus.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-dxs text-muted" aria-label="Open issues by Status" data-sprint-statuses>
          {stats.byStatus.map((s) => {
            const o = s.id ? meta.fields.status.find((x) => x.id === s.id) : null;
            const name = o ? plainName(o.name) || o.name : "No status";
            const share = stats.counted > 0 ? Math.round((s.n / stats.counted) * 100) : 0;
            return (
              <li
                key={s.id ?? "none"}
                className="flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-hover hover:text-fg"
                title={`${name}: ${s.n} (${share}%)`}
              >
                <StatusIcon option={o} total={meta.fields.status.length} size={12} />
                {name}
                <span className="tabular-nums text-faint">{s.n}</span>
              </li>
            );
          })}
        </ul>
      )}
      {filtered && rows.length === 0 && <p className="mt-1 text-dxs text-faint">No issues match the filters ({pluralize(all.length, "issue")} in the sprint).</p>}
    </div>
  );
}
