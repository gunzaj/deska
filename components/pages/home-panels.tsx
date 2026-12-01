"use client";

// Home's panels (HOME-SPEC §3–§5): My work, the current sprint, epics,
// attention, changes. They only render what `homeModel` decided; the page
// shell in home.tsx arranges them.
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { optionColor } from "@/lib/client/colors";
import { formatDate, lastDay, longAgo, plainName } from "@/lib/client/format";
import { RISK_LABEL, type HomeModel, type HomeSprint, type HomeTab, type HomeTabId, type HomeTile } from "@/lib/client/home";
import type { HomePanel } from "@/lib/tasks/model";
import { progressText } from "@/lib/client/progress";
import type { ClientIssue } from "@/lib/client/types";
import { useOpenIssue } from "../app/open-issue";
import { useCells } from "../explorer/cells";
import { useAppData } from "../app/provider";
import { DefaultScopeChip } from "../app/default-scope-chip";
import { OptionDot } from "../props";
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
        <h2 className="min-w-0 truncate text-[13.5px] font-semibold">{title}</h2>
        {meta && <span className="min-w-0 truncate text-[12px] text-faint">{meta}</span>}
        {action && <span className="ml-auto flex shrink-0 items-center gap-1.5">{action}</span>}
      </header>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-6 text-center text-[12.5px] text-muted" data-home-empty>
    {children}
  </p>
);

export const more = "text-[12px] font-medium text-brand-text hover:underline";

export function Tile({ tile }: { tile: HomeTile }) {
  return (
    <Link href={tile.href} data-home-tile={tile.id} className="min-w-0 rounded-xl border border-line bg-surface px-3.5 py-3 shadow-raised transition-colors hover:border-line-field hover:bg-hover">
      <p className="truncate text-[12px] font-medium text-muted">{tile.label}</p>
      <p className="mt-1 text-[24px] font-medium leading-none tracking-tight tabular-nums" data-tile-value>
        {tile.value}
      </p>
      <p className={`mt-1.5 text-[12px] ${tile.critical ? "text-critical" : "text-faint"}`} data-tile-sub>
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
      <button type="button" data-tab-issue={issue.number} data-home-issue={issue.number} onClick={() => open(issue.number)} className="flex min-h-10 w-full items-center gap-2.5 px-4 py-2 text-left hover:bg-hover">
        {cells.status(issue)}
        <span className="shrink-0">{cells.id(issue)}</span>
        <span className="min-w-0 flex-1 truncate text-[13.5px]">{issue.title}</span>
        {note}
        {!note && issue.statusName && <span className="hidden shrink-0 rounded-full border border-line px-2 text-[11.5px] text-muted sm:inline">{plainName(issue.statusName) || issue.statusName}</span>}
        <span className="shrink-0">{cells.priority(issue)}</span>
      </button>
    </li>
  );
}

export function MyWork({ tabs }: { tabs: HomeTab[] }) {
  const { tasks, loaded } = useTasks();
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
          <Link href={tab.href} className={more} data-home-view-all>
            View all {tab.count}
          </Link>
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
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium ${t.id === tab.id ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg"}`}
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
          <Empty>{tab.empty}</Empty>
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
  if (sprint.kind === "none") {
    return (
      <Panel
        id="sprint"
        title="Current sprint"
        action={
          <Link href="/releases" className={more}>
            Releases
          </Link>
        }
      >
        <Empty>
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
          <Link href={sprint.href} className={more}>
            Open sprint
          </Link>
        </>
      }
    >
      <div className="space-y-3 px-4 py-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-[22px] font-medium leading-none tracking-tight tabular-nums" data-home-sprint-done>
            {stats.done} / {stats.counted}
            {stats.pct != null && <span className="ml-2 text-[15px] text-muted">{stats.pct}%</span>}
          </p>
          <p className="text-[12px] text-muted">done</p>
          {sprint.scopeLabel && (
            <p className="text-[12px] text-faint" data-home-sprint-scope>
              {sprint.scopeLabel} (filtered)
            </p>
          )}
          {sprint.added != null && sprint.added > 0 && (
            <p className="ml-auto text-[12px] text-muted" data-home-sprint-added title="Put into the sprint after it started">
              +{sprint.added} added since start
            </p>
          )}
        </div>
        <div className="flex h-2 gap-px overflow-hidden rounded-full bg-active" role="img" aria-label={stats.pct == null ? "Nothing to count yet" : `${stats.done} of ${stats.counted} done`}>
          {segments.map((s) => (
            <span key={s.key} className="h-full" style={{ flexGrow: s.n, flexBasis: 0, background: s.color ? optionColor(s.color) : "var(--fg-faint)" }} />
          ))}
        </div>
        {segments.length > 0 && (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted" aria-label="Sprint issues by Status" data-home-sprint-legend>
            {segments.map((s) => (
              <li key={s.key} className="flex items-center gap-1.5">
                <OptionDot color={s.color} size={7} />
                {s.name}
                <span className="tabular-nums text-faint">{s.n}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="border-t border-line px-4 py-2.5" data-home-risk>
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
          <Icon name="flag" size={13} className={sprint.riskCount ? "text-warning" : "text-faint"} />
          At risk
          <span className="font-normal text-faint">{sprint.riskCount === 0 ? "nothing flagged" : `${sprint.riskCount} flagged`}</span>
        </h3>
        {sprint.risks.length > 0 && (
          <ul className="mt-1.5 space-y-1">
            {sprint.risks.map((r) => (
              <li key={r.issue.nodeId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12.5px]">
                <button type="button" data-tab-issue={r.issue.number} onClick={() => open(r.issue.number)} className="min-w-0 max-w-full truncate text-left hover:underline">
                  <span className="text-faint">#{r.issue.number}</span> {r.issue.title}
                </button>
                <span className="text-[11.5px] text-faint">{r.rules.map((x) => RISK_LABEL[x]).join(" · ")}</span>
              </li>
            ))}
            {sprint.riskCount > sprint.risks.length && <li className="text-[11.5px] text-faint">and {sprint.riskCount - sprint.risks.length} more</li>}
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
        <Link href="/triage" className={more}>
          Open triage
        </Link>
      }
    >
      {rows.length === 0 ? (
        <Empty>Nothing needs you right now.</Empty>
      ) : (
        <ul>
          {rows.map((r) => (
            <IssueRow key={r.issue.nodeId} issue={r.issue} note={<span className="shrink-0 text-[11.5px] text-faint" data-attention={r.reason}>{r.text}</span>} />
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
          <Link href="/watching" className={more}>
            Watching
          </Link>
        </>
      }
    >
      {changes.rows.length === 0 ? (
        <Empty>Nothing new in the issues you watch.</Empty>
      ) : (
        <ul className="divide-y divide-line-soft">
          {changes.rows.map((c, n) => {
            const issue = byNodeId.get(c.issueNodeId);
            return (
              <li key={`${c.issueNodeId}:${c.line.field}:${c.observedAt}:${n}`} className="flex flex-wrap items-baseline gap-x-2 px-4 py-2 text-[12.5px]" data-change={c.line.field}>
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
                <span className="ml-auto text-[11.5px] text-faint">
                  {c.source === "deska" ? "by you in Deska · " : ""}
                  {longAgo(c.observedAt)}
                </span>
              </li>
            );
          })}
          {changes.total > changes.rows.length && <li className="px-4 py-2 text-[11.5px] text-faint">and {changes.total - changes.rows.length} more</li>}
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
        <Link href="/epics" className={more}>
          All epics
        </Link>
      }
    >
      {rows.length === 0 ? (
        <Empty>No epics in this sprint.</Empty>
      ) : (
        <ul>
          {rows.map(({ issue, progress }) => (
            <li key={issue.nodeId} className="border-b border-line-soft last:border-b-0">
              <button type="button" data-tab-issue={issue.number} onClick={() => open(issue.number)} className="flex min-h-10 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left hover:bg-hover">
                <span className="min-w-0 flex-1 truncate text-[13.5px]">
                  <span className="font-mono text-[11.5px] tabular-nums text-faint">#{issue.number}</span> {issue.title}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[11.5px] tabular-nums text-muted" data-sub-progress={progress.kind}>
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
