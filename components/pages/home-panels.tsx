"use client";

// Home's panels (HOME-SPEC §3–§5): My work, the current sprint, epics,
// attention, changes. They only render what `homeModel` decided; the page
// shell in home.tsx arranges them.
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { formatDate, lastDay, longAgo, plainName } from "@/lib/client/format";
import { RISK_LABEL, sprintFill, type HomeModel, type HomeSprint, type HomeTab, type HomeTabId } from "@/lib/client/home";
import type { HomePanel } from "@/lib/tasks/model";
import { progressText } from "@/lib/client/progress";
import type { ClientIssue } from "@/lib/client/types";
import { useOpenIssue } from "../app/open-issue";
import { useCells } from "../explorer/cells";
import { useAppData } from "../app/provider";
import { DefaultScopeChip } from "../app/default-scope-chip";
import { Kbd, StatusIcon } from "../props";
import { Icon } from "../icons";
import { TaskErrorBanner, TaskListState } from "../tasks/bits";
import { useToday } from "../tasks/notifications";
import { useTasks } from "../tasks/store";
import { subCounts, TaskRow } from "../tasks/task-row";
import { useWatchlist, type WatchKind } from "../watch/store";
import { btn } from "../ui/popover";
import { PANEL_LABELS } from "./home-customize";
import { setUiState, uiState } from "@/lib/client/ui-state";

const panelIcons = {
  work: ["circleCheck", "bg-brand-soft text-brand-text"],
  sprint: ["flag", "bg-info-soft text-info"],
  attention: ["bell", "bg-warning-soft text-warning"],
  changes: ["eye", "bg-info-soft text-info"],
  epics: ["layers", "bg-violet-soft text-violet"],
  calendar: ["calendar", "bg-violet-soft text-violet"],
} as const;

export function PanelTitle({ id, children }: { id: HomePanel; children: ReactNode }) {
  const [icon, colors] = panelIcons[id];
  return (
    <h2 className="flex min-w-0 items-center gap-2 text-dmd font-semibold">
      <Icon name={icon} size={26} className={`rounded-lg p-1.5 ${colors}`} />
      <span className="truncate">{children}</span>
    </h2>
  );
}

export function Panel({ id, title, meta, action, children }: { id: HomePanel; title: ReactNode; meta?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={PANEL_LABELS[id]} data-home-panel={id} className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface">
      <header className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-1.5">
        <PanelTitle id={id}>{title}</PanelTitle>
        {meta && <span className="min-w-0 truncate text-dxs text-faint">{meta}</span>}
        {action && <span className="ml-auto flex shrink-0 items-center gap-1.5">{action}</span>}
      </header>
      {children}
    </section>
  );
}

/** A panel's "see all": a ghost button with a chevron that nudges on hover. */
export function MoreLink({ href, children, homeViewAll = false }: { href: string; children: ReactNode; homeViewAll?: boolean }) {
  return (
    <Link href={href} className={`${btn.ghost} group/more -mr-1`} {...(homeViewAll ? { "data-home-view-all": true } : {})}>
      {children}
      <Icon name="chevronRight" size={12} className="transition-transform group-hover/more:translate-x-0.5" />
    </Link>
  );
}

/**
 * An empty panel is one line: a glyph, why it is empty, and one action (with
 * its shortcut when it has one). No illustration, no block of white space.
 */
export const Empty = ({ children, icon = "check", action }: { children: ReactNode; icon?: Parameters<typeof Icon>[0]["name"]; action?: ReactNode }) => (
  <div data-home-empty className="flex min-h-11 items-center gap-2 px-4 py-2 text-dsm text-muted">
    <Icon name={icon} size={14} className="shrink-0 text-faint" />
    <span className="min-w-0 flex-1">{children}</span>
    {action && <span className="shrink-0">{action}</span>}
  </div>
);

/** An issue row as on lists: number, title, Status, Priority. Opens the side panel. With a `note` (why the row is here) the metadata stacks cleanly below the title so narrow cards never crush the title. */
export function IssueRow({ issue, note }: { issue: ClientIssue; note?: ReactNode }) {
  const cells = useCells();
  const open = useOpenIssue();
  if (note) {
    return (
      <li className="border-b border-line-soft last:border-b-0">
        <button type="button" data-tab-issue={issue.number} data-home-issue={issue.number} onClick={() => open(issue.number)} className="flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-hover active:bg-active">
          <span className="mt-0.5 shrink-0">{cells.status(issue)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-dsm font-medium text-fg">{issue.title}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-dxs text-faint">
              <span className="shrink-0">{cells.id(issue)}</span>
              <span aria-hidden>·</span>
              {note}
            </span>
          </span>
          <span className="mt-0.5 shrink-0">{cells.priority(issue)}</span>
        </button>
      </li>
    );
  }
  return (
    <li className="border-b border-line-soft last:border-b-0">
      <button type="button" data-tab-issue={issue.number} data-home-issue={issue.number} onClick={() => open(issue.number)} className="flex min-h-11 w-full items-center gap-2.5 px-4 py-2 text-left transition-colors hover:bg-hover active:bg-active">
        {cells.status(issue)}
        <span className="shrink-0">{cells.id(issue)}</span>
        <span className="min-w-0 flex-1 truncate text-dsm">{issue.title}</span>
        {issue.statusName && <span className="hidden shrink-0 rounded-full border border-line px-2 text-dxs text-muted sm:inline">{plainName(issue.statusName) || issue.statusName}</span>}
        <span className="shrink-0">{cells.priority(issue)}</span>
      </button>
    </li>
  );
}

export function MyWork({ tabs }: { tabs: HomeTab[] }) {
  const { tasks, loaded, openCompose } = useTasks();
  const { today, now } = useToday();
  // The last tab chosen is remembered, across launches too (lib/client/ui-state.ts);
  // read before the first paint, so the remembered tab does not flash "Today"
  // first. The server render has nothing to read and shows Today.
  const [picked, setPicked] = useState<HomeTabId>(() => (typeof window === "undefined" ? "today" : ((uiState().homeTab as HomeTabId | null) ?? "today")));
  const pick = (id: HomeTabId) => {
    setPicked(id);
    setUiState({ homeTab: id });
  };
  const subs = useMemo(() => subCounts(tasks as Parameters<typeof subCounts>[0]), [tasks]);
  // A remembered "This sprint" with no sprint now: Today.
  const tab = tabs.find((t) => t.id === picked) ?? tabs[0]!;
  const waiting = tab.kind === "tasks" && !loaded;

  return (
    <Panel
      id="work"
      title="My work"
      action={
        tab.more && (
          <MoreLink href={tab.href} homeViewAll>
            View all {tab.count}
          </MoreLink>
        )
      }
    >
      <div
        role="tablist"
        aria-label="My work"
        className="flex gap-1 overflow-x-auto border-b border-line-soft px-3 py-2"
        onKeyDown={(e) => {
          const at = tabs.findIndex((t) => t.id === tab.id);
          const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
          if (to === null || !tabs.length) return;
          e.preventDefault();
          const next = tabs[(to + tabs.length) % tabs.length]!;
          pick(next.id);
          requestAnimationFrame(() => document.getElementById(`home-tab-${next.id}`)?.focus());
        }}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`home-tab-${t.id}`}
            aria-selected={t.id === tab.id}
            aria-controls="home-tabpanel"
            tabIndex={t.id === tab.id ? 0 : -1}
            onClick={() => pick(t.id)}
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-dsm font-medium ${t.id === tab.id ? "bg-brand-soft text-brand-text" : "text-muted hover:bg-hover active:bg-active hover:text-fg"}`}
          >
            {t.label}
            <span className="min-w-4 rounded-md bg-field px-1 text-d2xs tabular-nums" data-tab-count>
              {t.kind === "tasks" && !loaded ? "…" : t.count}
            </span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="home-tabpanel" aria-labelledby={`home-tab-${tab.id}`} data-home-tab={tab.id}>
        <TaskErrorBanner />
        {waiting ? (
          <TaskListState />
        ) : tab.count === 0 ? (
          <Empty
            icon={tab.kind === "tasks" ? "circleCheck" : "search"}
            action={
              tab.kind === "tasks" ? (
                <button type="button" className={btn.ghost} onClick={() => openCompose()}>
                  New Task
                  <Kbd>Q</Kbd>
                </button>
              ) : (
                <Link href={tab.href} className={btn.ghost}>
                  View All
                </Link>
              )
            }
          >
            {tab.empty}
          </Empty>
        ) : tab.kind === "tasks" ? (
          <ul>
            {tab.rows.map((t, i) => (
              <TaskRow key={t.id} task={t} today={today} now={now} subs={subs.get(t.id)} tabbable={i === 0} />
            ))}
          </ul>
        ) : (
          <ul>
            {tab.rows.map((i) => (
              <IssueRow key={i.nodeId} issue={i} />
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

export function SprintPanel({ sprint }: { sprint: HomeSprint }) {
  const open = useOpenIssue();
  const { data } = useAppData();
  const statusOptions = data?.meta.fields.status ?? [];
  const doneIds = useMemo(() => new Set(data?.meta.mapping.doneStatusIds ?? []), [data?.meta.mapping.doneStatusIds]);
  if (sprint.kind === "none") {
    return (
      <Panel
        id="sprint"
        title="Current sprint"
        action={
          <MoreLink href="/releases">Releases</MoreLink>
        }
      >
        <Empty
          icon="calendar"
          action={
            <Link href="/releases" className={btn.ghost}>
              Releases
            </Link>
          }
        >
          No sprint in progress
          {sprint.next && (
            <span className="mt-1 block text-faint" data-home-next-sprint>
              {sprint.next.title} starts {formatDate(sprint.next.startDate)}
            </span>
          )}
        </Empty>
      </Panel>
    );
  }
  const { release, stats, segments } = sprint;
  const donePct = sprintFill(stats);
  // Active in-flight statuses: positioned strictly after the first (backlog/to-do)
  // option and before the first Done option in project order (no hardcoded names).
  const firstDoneIdx = statusOptions.findIndex((o) => doneIds.has(o.id));
  const inFlightIds = new Set(
    statusOptions
      .slice(1, firstDoneIdx > 0 ? firstDoneIdx : statusOptions.length)
      .filter((o) => !doneIds.has(o.id))
      .map((o) => o.id),
  );
  const inFlightCount = stats.byStatus.reduce((acc, s) => (s.id && inFlightIds.has(s.id) ? acc + s.n : acc), 0);
  const inFlightPct = stats.counted > 0 ? Math.min(100 - donePct, Math.round((inFlightCount / stats.counted) * 100)) : 0;
  return (
    <Panel
      id="sprint"
      title={release.title}
      meta={
        // The dates only: the days left are on the summary line and beside the done count below, not a third time here.
        <>
          {formatDate(release.startDate)} – {formatDate(lastDay(release.endDate))}
        </>
      }
      action={
        <>
          <DefaultScopeChip />
          <MoreLink href={sprint.href}>Open sprint</MoreLink>
        </>
      }
    >
      <div className="space-y-3 px-4 py-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-dlg font-medium tracking-tight tabular-nums" data-home-sprint-done>
            {stats.done} / {stats.counted}
            {stats.pct != null && <span className="ml-2 text-dmd text-muted">{stats.pct}%</span>}
          </p>
          <p className="text-dxs text-muted">
            done · <span data-home-days-left>{sprint.daysLeft} day{sprint.daysLeft === 1 ? "" : "s"} left</span>
          </p>
          {stats.pct === 100 && (
            <span data-sprint-complete className="anim-celebrate inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-dxs font-semibold text-ok-text">
              <Icon name="check" size={12} />
              Sprint complete
            </span>
          )}
          {sprint.scopeLabel && (
            <p className="text-dxs text-faint" data-home-sprint-scope>
              {sprint.scopeLabel} (filtered)
            </p>
          )}
          {sprint.added != null && sprint.added > 0 && (
            <p className="ml-auto text-dxs text-muted" data-home-sprint-added title="Put into the sprint after it started">
              +{sprint.added} added since start
            </p>
          )}
        </div>
        {/* A neutral track; only what is done fills it. In-flight statuses sit as a thin hairline along the bottom edge. */}
        <div
          className="relative h-2 overflow-hidden rounded-full bg-active"
          role="img"
          aria-label={stats.pct == null ? "Nothing to count yet" : `${stats.done} of ${stats.counted} done`}
          title={stats.pct == null ? "Nothing to count yet" : `${stats.done} done (${stats.pct}%)${inFlightCount > 0 ? ` · ${inFlightCount} in flight (${inFlightPct}%)` : ""} · ${stats.remaining} remaining`}
          data-home-sprint-bar
        >
          <span className="block h-full rounded-full bg-ok transition-[width] duration-[var(--dur-3)]" style={{ width: `${donePct}%` }} data-home-sprint-fill />
          {inFlightPct > 0 && (
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-0 h-[2px] rounded-r-full bg-info/50 transition-[left,width] duration-[var(--dur-3)]"
              style={{ left: `${donePct}%`, width: `${inFlightPct}%` }}
              data-home-sprint-inflight
            />
          )}
        </div>
        {segments.length > 0 && (
          <ul className="flex flex-wrap gap-x-2.5 gap-y-1 text-dxs text-muted" aria-label="Sprint issues by Status" data-home-sprint-legend>
            {segments.map((s) => {
              const share = stats.counted > 0 ? Math.round((s.n / stats.counted) * 100) : 0;
              return (
                <li
                  key={s.key}
                  className="flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-hover hover:text-fg"
                  title={`${s.name}: ${s.n} (${share}%)`}
                >
                  <StatusIcon option={statusOptions.find((o) => o.id === s.key)} total={statusOptions.length} size={12} />
                  {s.name}
                  <span className="tabular-nums text-faint">{s.n}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="border-t border-line py-2.5" data-home-risk>
        <h3 className="flex items-center gap-1.5 px-4 text-dsm font-semibold">
          <Icon name="flag" size={13} className={sprint.riskCount ? "text-warning" : "text-faint"} />
          At risk
          <span className="font-normal text-faint">{sprint.riskCount === 0 ? "nothing flagged" : `${sprint.riskCount} flagged`}</span>
        </h3>
        {sprint.risks.length > 0 && (
          <ul className="mt-1.5">
            {sprint.risks.map((r) => (
              <li key={r.issue.nodeId}>
                <button
                  type="button"
                  data-tab-issue={r.issue.number}
                  onClick={() => open(r.issue.number)}
                  className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 text-left text-dsm transition-colors hover:bg-hover active:bg-active"
                >
                  <span className="shrink-0 text-dxs tabular-nums text-faint">#{r.issue.number}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-fg">{r.issue.title}</span>
                  <span className="shrink-0 rounded-full bg-warning-soft px-2 py-0.5 text-d2xs font-medium text-warning">
                    {r.rules.map((x) => RISK_LABEL[x]).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
            {sprint.riskCount > sprint.risks.length && (
              <li className="px-4 pt-1">
                <Link href={sprint.href} className="text-dxs font-medium text-muted hover:text-fg hover:underline">
                  and {sprint.riskCount - sprint.risks.length} more
                </Link>
              </li>
            )}
          </ul>
        )}
      </div>
    </Panel>
  );
}

export function Attention({ rows }: { rows: NonNullable<HomeModel["attention"]> }) {
  return (
    <Panel
      id="attention"
      title="Needs attention"
      action={
        <MoreLink href="/triage">Open triage</MoreLink>
      }
    >
      {rows.length === 0 ? (
        // The header already links to Triage: the empty line does not say it again.
        <Empty icon="circleCheck">Nothing needs you right now.</Empty>
      ) : (
        <ul>
          {rows.map((r) => (
            <IssueRow key={r.issue.nodeId} issue={r.issue} note={<span className="shrink-0 text-dxs text-faint" data-attention={r.reason}>{r.text}</span>} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function Changes({ changes }: { changes: NonNullable<HomeModel["changes"]> }) {
  const { byNodeId } = useAppData();
  const { markSeen } = useWatchlist();
  const open = useOpenIssue();
  const split = (key: string): [WatchKind, string] => [key.slice(0, key.indexOf(":")) as WatchKind, key.slice(key.indexOf(":") + 1)];
  return (
    <Panel
      id="changes"
      title="What changed"
      action={
        <>
          {changes.watchKeys.length > 0 && (
            <button type="button" className={btn.ghost} data-home-mark-seen onClick={() => void Promise.all(changes.watchKeys.map((k) => markSeen(...split(k))))}>
              Mark All Seen
            </button>
          )}
          <MoreLink href="/watching">Watching</MoreLink>
        </>
      }
    >
      {changes.rows.length === 0 ? (
        <Empty
          icon="star"
          action={
            <Link href="/watching" className={btn.ghost}>
              Watch an Issue
            </Link>
          }
        >
          Nothing new in the issues you watch.
        </Empty>
      ) : (
        <ul className="divide-y divide-line-soft">
          {changes.rows.map((c, n) => {
            const issue = byNodeId.get(c.issueNodeId);
            return (
              <li key={`${c.issueNodeId}:${c.line.field}:${c.observedAt}:${n}`} className="flex flex-wrap items-baseline gap-x-2 px-4 py-2 text-dsm" data-change={c.line.field}>
                {issue ? (
                  <button
                    type="button"
                    data-tab-issue={issue.number}
                    className="min-w-0 max-w-full truncate text-left hover:underline"
                    onClick={() => {
                      open(issue.number);
                      void markSeen("issue", c.issueNodeId);
                    }}
                  >
                    <span className="text-faint">#{issue.number}</span> {issue.title}
                  </button>
                ) : (
                  <span className="text-faint">an issue not in the cache</span>
                )}
                <span className="text-muted">
                  <span className="text-faint">{c.line.label}:</span> {c.line.text}
                </span>
                <span className="ml-auto text-dxs text-faint">
                  {c.source === "deska" ? "by you in Deska · " : ""}
                  {longAgo(c.observedAt)}
                </span>
              </li>
            );
          })}
          {changes.total > changes.rows.length && <li className="px-4 py-2 text-dxs text-faint">and {changes.total - changes.rows.length} more</li>}
        </ul>
      )}
    </Panel>
  );
}

export function Epics({ rows }: { rows: NonNullable<HomeModel["epics"]> }) {
  const open = useOpenIssue();
  return (
    <Panel
      id="epics"
      title="Epics in this sprint"
      action={
        <MoreLink href="/epics">All epics</MoreLink>
      }
    >
      {rows.length === 0 ? (
        <Empty icon="epic">No epics in this sprint.</Empty>
      ) : (
        <ul>
          {rows.map(({ issue, progress }) => (
            <li key={issue.nodeId} className="border-b border-line-soft last:border-b-0">
              <button type="button" data-tab-issue={issue.number} onClick={() => open(issue.number)} className="flex min-h-10 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left hover:bg-hover active:bg-active">
                <span className="min-w-0 flex-1 truncate text-dsm">
                  <span className="text-dxs tabular-nums text-faint">#{issue.number}</span> {issue.title}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-dxs tabular-nums text-muted" data-sub-progress={progress.kind}>
                  {progress.kind === "counted" && (
                    <span aria-hidden className="block h-1.5 w-16 overflow-hidden rounded-full bg-active">
                      <span className="block h-full rounded-full bg-ok" style={{ width: `${progress.pct}%` }} />
                    </span>
                  )}
                  {progressText(progress)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
