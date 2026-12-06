"use client";

// Home's panels (HOME-SPEC §3–§5): My work, the current sprint, epics,
// attention, changes. They only render what `homeModel` decided; the page
// shell in home.tsx arranges them.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatDate, lastDay, longAgo, plainName } from "@/lib/client/format";
import { RISK_LABEL, sprintFill, tweenValue, type HomeModel, type HomeSprint, type HomeTab, type HomeTabId, type HomeTile } from "@/lib/client/home";
import type { HomePanel } from "@/lib/tasks/model";
import { progressText } from "@/lib/client/progress";
import type { ClientIssue } from "@/lib/client/types";
import { useOpenIssue } from "../app/open-issue";
import { useCells } from "../explorer/cells";
import { useAppData } from "../app/provider";
import { DefaultScopeChip } from "../app/default-scope-chip";
import { EmptyHint, StatusIcon } from "../props";
import { Icon } from "../icons";
import { TaskErrorBanner, TaskListState } from "../tasks/bits";
import { useToday } from "../tasks/notifications";
import { useTasks } from "../tasks/store";
import { subCounts, TaskRow } from "../tasks/task-row";
import { useWatchlist, type WatchKind } from "../watch/store";
import { btn } from "../ui/popover";
import { PANEL_LABELS } from "./home-customize";

/** Which "My work" tab was last open; a local read, never sent anywhere. */
const TAB_KEY = "deska.home.tab";

export function Panel({ id, title, meta, action, children }: { id: HomePanel; title: ReactNode; meta?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={PANEL_LABELS[id]} data-home-panel={id} className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-raised">
      <header className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-1.5">
        <h2 className="min-w-0 truncate text-dmd font-semibold">{title}</h2>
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

export const Empty = ({ children, icon = "check", action }: { children: ReactNode; icon?: Parameters<typeof Icon>[0]["name"]; action?: ReactNode }) => (
  <div data-home-empty>
    <EmptyHint size="sm" icon={icon} title={children} action={action} />
  </div>
);

/**
 * The value as it is drawn: when the model's number changes, count to it in
 * about half a second instead of swapping the digit. A value that is not a
 * number (`—`) simply swaps.
 */
function useCountedValue(value: string): string {
  const [shown, setShown] = useState(value);
  const previous = useRef(value);
  useEffect(() => {
    const from = previous.current;
    previous.current = value;
    if (from === value) return;
    if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 450);
      setShown(tweenValue(from, value, 1 - (1 - t) ** 3));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return shown;
}

export function Tile({ tile }: { tile: HomeTile }) {
  const shown = useCountedValue(tile.value);
  return (
    <Link
      href={tile.href}
      data-home-tile={tile.id}
      className={`min-w-0 rounded-card border px-3.5 py-3 shadow-raised transition-colors ${tile.critical ? "border-critical-soft bg-critical-surface hover:border-critical-soft/80 active:bg-active" : "border-line bg-surface hover:border-line-field hover:bg-hover active:bg-active"}`}
    >
      <p className="truncate text-dxs font-medium text-muted">{tile.label}</p>
      <p className={`mt-1 text-dlg font-medium tracking-tight tabular-nums ${tile.critical ? "text-critical" : ""}`} data-tile-value>
        {shown}
      </p>
      <p className={`mt-1.5 text-dxs ${tile.critical ? "text-critical" : tile.good ? "text-brand-text" : "text-faint"}`} data-tile-sub>
        {tile.sub || " "}
      </p>
    </Link>
  );
}

/** An issue row as on lists: number, title, Status, Priority. Opens the side panel. With a `note` (why the row is here) the Status shows as its icon only. */
export function IssueRow({ issue, note }: { issue: ClientIssue; note?: ReactNode }) {
  const cells = useCells();
  const open = useOpenIssue();
  return (
    <li className="border-b border-line-soft last:border-b-0">
      <button type="button" data-tab-issue={issue.number} data-home-issue={issue.number} onClick={() => open(issue.number)} className="flex min-h-10 w-full items-center gap-2.5 px-4 py-2 text-left hover:bg-hover active:bg-active">
        {cells.status(issue)}
        <span className="shrink-0">{cells.id(issue)}</span>
        <span className="min-w-0 flex-1 truncate text-dmd">{issue.title}</span>
        {note}
        {!note && issue.statusName && <span className="hidden shrink-0 rounded-full border border-line px-2 text-dxs text-muted sm:inline">{plainName(issue.statusName) || issue.statusName}</span>}
        <span className="shrink-0">{cells.priority(issue)}</span>
      </button>
    </li>
  );
}

export function MyWork({ tabs }: { tabs: HomeTab[] }) {
  const { tasks, loaded, openCompose } = useTasks();
  const { today, now } = useToday();
  // The last tab chosen is remembered per install; read before the first paint,
  // so the remembered tab does not flash "Today" first. A blocked storage falls
  // back to Today (and the server render has no storage at all).
  const [picked, setPicked] = useState<HomeTabId>(() => {
    if (typeof window === "undefined") return "today";
    try {
      return (localStorage.getItem(TAB_KEY) as HomeTabId | null) ?? "today";
    } catch {
      return "today";
    }
  });
  const pick = (id: HomeTabId) => {
    setPicked(id);
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {}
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
        className="flex gap-0.5 overflow-x-auto border-b border-line px-2.5 py-1.5"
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
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-dsm font-medium ${t.id === tab.id ? "bg-active text-fg" : "text-muted hover:bg-hover active:bg-active hover:text-fg"}`}
          >
            {t.label}
            <span className="tabular-nums text-faint" data-tab-count>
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
                  Add a task
                </button>
              ) : (
                <Link href={tab.href} className={btn.ghost}>
                  View all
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
  const statusOptions = useAppData().data?.meta.fields.status ?? [];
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
  return (
    <Panel
      id="sprint"
      title={release.title}
      meta={
        <>
          {formatDate(release.startDate)} – {formatDate(lastDay(release.endDate))} · <span data-home-days-left>{sprint.daysLeft} day{sprint.daysLeft === 1 ? "" : "s"} left</span>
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
          <p className="text-dxs text-muted">done</p>
          {stats.pct === 100 && (
            <span data-sprint-complete className="anim-celebrate inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-dxs font-semibold text-brand-text">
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
        {/* A neutral track; only what is done fills it. The other Statuses are in the legend. */}
        <div className="h-2 overflow-hidden rounded-full bg-active" role="img" aria-label={stats.pct == null ? "Nothing to count yet" : `${stats.done} of ${stats.counted} done`} data-home-sprint-bar>
          <span className="block h-full rounded-full bg-ok transition-[width] duration-[var(--dur-3)] ease-out" style={{ width: `${sprintFill(stats)}%` }} data-home-sprint-fill />
        </div>
        {segments.length > 0 && (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-dxs text-muted" aria-label="Sprint issues by Status" data-home-sprint-legend>
            {segments.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <StatusIcon option={statusOptions.find((o) => o.id === s.key)} total={statusOptions.length} size={12} />
                {s.name}
                <span className="tabular-nums text-faint">{s.n}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="border-t border-line px-4 py-2.5" data-home-risk>
        <h3 className="flex items-center gap-1.5 text-dsm font-semibold">
          <Icon name="flag" size={13} className={sprint.riskCount ? "text-warning" : "text-faint"} />
          At risk
          <span className="font-normal text-faint">{sprint.riskCount === 0 ? "nothing flagged" : `${sprint.riskCount} flagged`}</span>
        </h3>
        {sprint.risks.length > 0 && (
          <ul className="mt-1.5 space-y-1">
            {sprint.risks.map((r) => (
              <li key={r.issue.nodeId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-dsm">
                <button type="button" data-tab-issue={r.issue.number} onClick={() => open(r.issue.number)} className="min-w-0 max-w-full truncate text-left hover:underline">
                  <span className="text-faint">#{r.issue.number}</span> {r.issue.title}
                </button>
                <span className="text-dxs text-faint">{r.rules.map((x) => RISK_LABEL[x]).join(" · ")}</span>
              </li>
            ))}
            {sprint.riskCount > sprint.risks.length && <li className="text-dxs text-faint">and {sprint.riskCount - sprint.risks.length} more</li>}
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
        <Empty
          icon="circleCheck"
          action={
            <Link href="/triage" className={btn.ghost}>
              Open triage
            </Link>
          }
        >
          Nothing needs you right now.
        </Empty>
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
              Mark all seen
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
              Watch an issue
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
        <Empty
          icon="epic"
          action={
            <Link href="/epics" className={btn.ghost}>
              All epics
            </Link>
          }
        >
          No epics in this sprint.
        </Empty>
      ) : (
        <ul>
          {rows.map(({ issue, progress }) => (
            <li key={issue.nodeId} className="border-b border-line-soft last:border-b-0">
              <button type="button" data-tab-issue={issue.number} onClick={() => open(issue.number)} className="flex min-h-10 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left hover:bg-hover active:bg-active">
                <span className="min-w-0 flex-1 truncate text-dmd">
                  <span className="font-mono text-dxs tabular-nums text-faint">#{issue.number}</span> {issue.title}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-dxs tabular-nums text-muted" data-sub-progress={progress.kind}>
                  {progress.kind === "counted" && (
                    <span aria-hidden className="block h-1.5 w-16 overflow-hidden rounded-full bg-active">
                      <span className="block h-full rounded-full bg-brand-border" style={{ width: `${progress.pct}%` }} />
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
