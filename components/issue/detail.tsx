"use client";

import { SubIssues } from "./sub-issues";
import { DescriptionEditor, EditDescription, IssueTitle, useDescriptionDraft } from "./issue-text";
import { Spinner } from "../ui/spinner";
import Link from "next/link";
import { EDITING_OFF, type EditField } from "@/lib/client/edit";
import { useHiddenIssueFields } from "@/lib/client/issue-fields";
import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { formatDate, longAgo, plainName } from "@/lib/client/format";
import type { ClientIssue, IssueComment, IssueDetail, IssueEvent, IssueEventKind } from "@/lib/client/types";
import { MISSING_FIELD } from "@/lib/sync/field-map";
import { useAppData } from "../app/provider";
import { useOpenIssue } from "../app/open-issue";
import { useOpenIssueInTab } from "../app/tabs";
import { useCells } from "../explorer/cells";
import { Icon, type IconName } from "../icons";
import { Avatar, Chip, OptionDot } from "../props";
import { LinkedTasks } from "../tasks/issue-tasks";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { useIssueEdits } from "./edits";
import { SeenOnOpen, WatchStar } from "../watch/star";
import { PossibleDuplicates } from "./duplicates";
import { IssueAiSuggestion } from "./ai-suggestion";
import { IssueAsk } from "../ai/ask";
import { FieldPicker } from "./field-picker";
import { Relationships } from "./relationships";
import { useMediaRefresh } from "./media-refresh";
import { isFresh } from "@/lib/client/detail-cache";
import type { PostedComment } from "@/lib/client/comment-send";
import { CommentBox } from "./comment-box";
import { MissingIssue } from "./missing";
import { SettingsLink } from "../settings/settings-link";

// Client cache so flipping between issues with j/k is instant on revisit.
const detailCache = new Map<number, { at: number; detail: IssueDetail }>();

export function useIssueDetail(number: number | null) {
  const [state, setState] = useState<{ detail: IssueDetail | null; error: string | null; loading: boolean }>({ detail: null, error: null, loading: false });
  useEffect(() => {
    if (number == null) return;
    const hit = detailCache.get(number);
    setState({ detail: hit?.detail ?? null, error: null, loading: !hit });
    if (hit && isFresh(hit)) return;
    const ctrl = new AbortController();
    fetch(`/api/issues/${number}`, { signal: ctrl.signal, cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
        detailCache.set(number, { at: Date.now(), detail: body });
        setState({ detail: body, error: null, loading: false });
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setState((s) => ({ ...s, error: String(e?.message ?? e), loading: false }));
      });
    return () => ctrl.abort();
  }, [number]);
  const current = useRef(number);
  current.current = number;
  /** Read the thread from GitHub again, past the one-minute caches (a comment was just posted). */
  const reload = useCallback(async () => {
    if (number == null) return;
    const res = await fetch(`/api/issues/${number}?fresh=1`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as IssueDetail | null) : null;
    if (!body) return;
    detailCache.set(number, { at: Date.now(), detail: body });
    // Another issue may be open by now, with its own thread still loading.
    if (current.current === number) setState({ detail: body, error: null, loading: false });
  }, [number]);
  return { ...state, reload };
}

/** One field of the grid above the tabs: its name over its value. `wrap` lets a long value (labels) take more lines. */
function Prop({ label, children, wrap, className = "" }: { label: string; children: ReactNode; wrap?: boolean; className?: string }) {
  return (
    <div className={`min-w-0 ${wrap ? "[&_button>span]:flex-wrap" : "[&_button]:flex-nowrap [&_button]:overflow-hidden"} ${className}`}>
      <dt className="text-dxs text-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-dsm">{children}</dd>
    </div>
  );
}

function Skeleton() {
  return (
    <div role="status" className="space-y-2.5" aria-label="Loading">
      {[92, 78, 85, 60].map((w) => (
        <div key={w} data-skeleton className="anim-skeleton h-3 rounded bg-active" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

/** In place of a deleted field's values (§4.1): say so and link to the mapping. */
function MissingField() {
  return (
    <SettingsLink page="project" data-missing-field className="text-dsm font-medium text-warning hover:underline">
      {MISSING_FIELD}
    </SettingsLink>
  );
}

/** The columns left in a row after `n % columns` cells; written out, so Tailwind sees the class names. One left is too few: a full row. */
const REST_OF_3 = ["col-span-3", "col-span-2", "col-span-3"];
const REST_OF_4 = ["@min-[44rem]:col-span-4", "@min-[44rem]:col-span-3", "@min-[44rem]:col-span-2", "@min-[44rem]:col-span-4"];

/**
 * Every field of the issue in one card, pinned so it stays in place while the
 * description or the thread scrolls. Settings → Project and fields leaves out
 * the ones a project does not use; Status is always here. The last row is the
 * labels, across the card, with Close Issue at its end: more labels fill the
 * row before they add a line.
 */
function Fields({ issue, notice }: { issue: ClientIssue; notice?: ReactNode }) {
  const { option, data: { meta } } = useAppData();
  const c = useCells();
  const hidden = useHiddenIssueFields();
  const shown = (field: EditField) => !hidden.includes(field);
  const none = <span className="text-faint">—</span>;
  // Assignees come last and take what is left of their row (the grid has three
  // columns, four in a wide panel), so a name, its picture and Assign to Me fit.
  // With one column left they start a row of their own.
  const before = 1 + ["priority", "type", "milestone"].filter((f) => shown(f as EditField)).length + (meta.mapping.sprint && shown("release") ? 1 : 0) + meta.dimensions.filter((d) => shown(d.key)).length;
  const assigneeSpan = `${REST_OF_3[before % 3]} ${REST_OF_4[before % 4]}`;
  return (
    <div data-issue-fields className="mt-3 rounded-lg bg-bg/60 px-3 py-2">
    <dl className="grid grid-cols-3 gap-x-3 gap-y-2 @min-[44rem]:grid-cols-4">
      <Prop label="Status">
        {meta.mapping.status?.missing ? (
          <MissingField />
        ) : (
          <FieldPicker issue={issue} field="status" label="Status">
            {c.status(issue)}
            <span className="truncate">{issue.state === "closed" ? `Closed${issue.stateReason === "not_planned" ? " · not planned" : ""}` : (issue.statusName ? plainName(issue.statusName) || issue.statusName : none)}</span>
          </FieldPicker>
        )}
      </Prop>
      {shown("priority") && (
        <Prop label="Priority">
          {meta.mapping.priority?.missing ? (
            <MissingField />
          ) : (
            <FieldPicker issue={issue} field="priority" label="Priority">
              {c.priority(issue)}
              <span className="truncate">{issue.priorityName ?? none}</span>
            </FieldPicker>
          )}
        </Prop>
      )}
      {shown("type") && (
        <Prop label="Type">
          <FieldPicker issue={issue} field="type" label="Type">
            {c.type(issue) ?? none}
          </FieldPicker>
        </Prop>
      )}
      {meta.mapping.sprint && shown("release") && (
        <Prop label="Release">
          {meta.mapping.sprint.missing ? (
            <MissingField />
          ) : (
            <FieldPicker issue={issue} field="release" label="Release">
              {c.release(issue) ?? none}
            </FieldPicker>
          )}
        </Prop>
      )}
      {meta.dimensions.filter((d) => shown(d.key)).map((d) => {
        const v = issue.dims[d.id];
        return (
          <Prop key={d.id} label={d.name}>
            {d.missing ? (
              <MissingField />
            ) : (
              <FieldPicker issue={issue} field={d.key} label={d.name}>
                {v ? (
                  <>
                    <OptionDot color={option(d.key, v.id)?.color} />
                    <span className="truncate">{plainName(v.name ?? "Missing option") || v.name}</span>
                  </>
                ) : (
                  none
                )}
              </FieldPicker>
            )}
          </Prop>
        );
      })}
      {shown("milestone") && (
        <Prop label="Milestone">
          <FieldPicker issue={issue} field="milestone" label="Milestone">
            <span className="truncate">{issue.milestoneName ?? none}</span>
          </FieldPicker>
        </Prop>
      )}
      {/* The picker is as wide as its names, so Assign to Me stays beside them in a wide cell. */}
      {shown("assignees") && (
        <Prop label="Assignees" className={`@container/assignees [&>dd>button:first-child]:flex-initial ${assigneeSpan}`}>
          <FieldPicker issue={issue} field="assignees" label="Assignees">
            {issue.assignees.length ? (
              <>
                {c.assignee(issue)}
                <span className="truncate">{issue.assignees.join(", ")}</span>
              </>
            ) : (
              none
            )}
          </FieldPicker>
          <AssignToMe issue={issue} />
        </Prop>
      )}
    </dl>
    <div data-issue-fields-foot className="mt-2 flex items-end gap-3">
      {shown("labels") ? (
        <dl className="min-w-0 flex-1">
          <Prop label="Labels" wrap>
            <FieldPicker issue={issue} field="labels" label="Labels">
              {c.labels(issue, 30) ?? none}
            </FieldPicker>
          </Prop>
        </dl>
      ) : (
        <span className="flex-1" />
      )}
      <CloseIssue issue={issue} />
    </div>
    {notice}
    </div>
  );
}

/** "Assign to Me", beside the assignees it adds to (W2). Its words show while the field has room for them. */
function AssignToMe({ issue }: { issue: ClientIssue }) {
  const { viewer } = useAppData();
  const { edit, disabledReason, whenOn } = useIssueEdits();
  if (issue.assignees.some((a) => a.toLowerCase() === viewer.toLowerCase())) return null;
  return (
    <button
      type="button"
      aria-label="Assign to Me"
      aria-disabled={disabledReason ? true : undefined}
      title={disabledReason ?? "Add yourself as an assignee"}
      onClick={() => whenOn(() => void edit(issue, "assignees", { added: [viewer], removed: [] }))}
      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-dxs font-medium text-muted ${disabledReason ? "cursor-default" : "hover:bg-hover hover:text-fg active:bg-active"}`}
    >
      <Icon name="user" size={12} />
      {/* In a narrow cell the names come first: the icon alone, with the words as its name and tooltip. */}
      <span className="hidden @min-[9.5rem]/assignees:inline">Assign to Me</span>
    </button>
  );
}

/** Close / Reopen (W2). */
function CloseIssue({ issue }: { issue: ClientIssue }) {
  const { data } = useAppData();
  const { edit, isPending, disabledReason, whenOn } = useIssueEdits();
  const closeBlocked = issue.state === "open" ? (data.meta.closeBlocked ?? null) : null;
  return (
    <button
      type="button"
      aria-disabled={disabledReason || closeBlocked ? true : undefined}
      title={disabledReason ?? closeBlocked ?? (issue.state === "open" ? "Close the issue (Status moves to the done option)" : "Reopen the issue")}
      onClick={() => whenOn(() => !closeBlocked && void edit(issue, "state", issue.state === "open" ? "closed" : "open"))}
      className={`${btn.outline} shrink-0`}
    >
      {isPending(issue.nodeId, "state") && <Spinner label="Saving" />}
      <Icon name={issue.state === "open" ? "circleCheck" : "circleDot"} size={13} />
      {issue.state === "open" ? "Close Issue" : "Reopen Issue"}
    </button>
  );
}

/** Rendered Markdown checklists can have plain text siblings instead of labels. */
function useChecklistLabels(html?: string | null) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!html?.includes("<input")) return;
    for (const box of ref.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:not([aria-label]):not([aria-labelledby])') ?? []) {
      if (!box.labels?.length) box.setAttribute("aria-label", box.closest("li")?.textContent?.trim() || "Checklist item");
    }
  }, [html]);
  return ref;
}

function Comment({ author, avatarUrl, createdAt, html, text, url }: { author: string; avatarUrl: string | null; createdAt: string; html: string | null; text: string; url: string | null }) {
  const markdown = useChecklistLabels(html);
  const when = <span className="text-faint" title={new Date(createdAt).toLocaleString()}>{longAgo(createdAt)}</span>;
  return (
    <li className="flex gap-3">
      <Avatar login={author} url={avatarUrl} size={26} />
      <div className="min-w-0 flex-1 rounded-xl border border-line bg-surface">
        <div className="flex items-center gap-2 border-b border-line-soft px-3 py-2 text-dsm">
          <span className="font-semibold">{author}</span>
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" className="text-faint hover:text-muted" title={new Date(createdAt).toLocaleString()}>
              {longAgo(createdAt)}
            </a>
          ) : when}
        </div>
        {html ? (
          <div ref={markdown} className="gh-markdown px-3 py-2.5" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="whitespace-pre-wrap px-3 py-2.5 text-dmd">{text}</p>
        )}
      </div>
    </li>
  );
}

const EVENT_ICON: Record<IssueEventKind, IconName> = {
  label: "tag",
  assignee: "user",
  milestone: "milestone",
  title: "list",
  closed: "circleCheck",
  reopened: "circleDot",
  reference: "link",
  commit: "git",
  project: "table",
  type: "box",
  relation: "layers",
  lock: "lock",
  pin: "pin",
  other: "external",
};

/** One change in the issue's history, as a line between the comments: "alice added [bug] · 2 days ago". */
function EventRow({ event, avatarUrl, external }: { event: IssueEvent; avatarUrl: string | null; external: boolean }) {
  const { byNumber } = useAppData();
  const openIssue = useOpenIssue();
  const linkClass = "font-medium text-fg underline decoration-line underline-offset-2 hover:decoration-current";
  return (
    <li data-issue-event={event.kind} className="flex items-start gap-3 text-dsm text-muted">
      <span aria-hidden className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-active text-faint">
        <Icon name={EVENT_ICON[event.kind] ?? "circleDot"} size={13} />
      </span>
      {/* Inline text, so a long title wraps like a sentence instead of dropping to its own line. */}
      <p className="min-w-0 flex-1 pt-[3px] [overflow-wrap:anywhere]">
        <span className="mr-1.5 inline-block align-middle">
          <Avatar login={event.actor} url={avatarUrl} size={16} />
        </span>
        <span className="font-semibold text-fg">{event.actor}</span>
        {event.parts.map((p, i) => (
          <Fragment key={i}>
            {" "}
            {p.t === "text" ? (
              p.v
            ) : p.t === "strong" ? (
              <span className="font-medium text-fg">{p.v}</span>
            ) : p.t === "label" ? (
              <span className="inline-block align-middle">
                <Chip color={p.color}>{p.v}</Chip>
              </span>
            ) : p.issue != null && byNumber.has(p.issue) ? (
              <button type="button" data-tab-issue={p.issue} onClick={() => openIssue(p.issue!)} title="Open in Deska (⌘-click: new tab)" className={`inline text-left ${linkClass}`}>
                {p.v}
              </button>
            ) : external ? (
              <a href={p.url} target="_blank" rel="noreferrer noopener" className={linkClass}>
                {p.v}
              </a>
            ) : (
              <span className="font-medium text-fg">{p.v}</span>
            )}
          </Fragment>
        ))}{" "}
        <span className="whitespace-nowrap text-faint" title={new Date(event.createdAt).toLocaleString()}>{longAgo(event.createdAt)}</span>
      </p>
    </li>
  );
}

/** The issue's parents in the cache, outermost first (a loop or a missing parent ends it). */
function ancestry(issue: ClientIssue, byNodeId: Map<string, ClientIssue>): ClientIssue[] {
  const out: ClientIssue[] = [];
  const seen = new Set([issue.nodeId]);
  let cur = issue.parentNodeId ? byNodeId.get(issue.parentNodeId) : undefined;
  while (cur && !seen.has(cur.nodeId) && out.length < 6) {
    out.unshift(cur);
    seen.add(cur.nodeId);
    cur = cur.parentNodeId ? byNodeId.get(cur.parentNodeId) : undefined;
  }
  return out;
}

type ActivityFilter = "all" | "comments" | "history";
const FILTERS: { id: ActivityFilter; label: string; empty: string }[] = [
  { id: "all", label: "All", empty: "No activity yet." },
  { id: "comments", label: "Comments", empty: "No comments yet." },
  { id: "history", label: "History", empty: "No history yet." },
];

/**
 * The activity filter each issue was left on, per surface (panel or page), for
 * this session only: a filter, never issue text or a draft. Another project
 * starts empty, and the oldest entries go first.
 */
const FILTER_MEMORY_MAX = 200;
const filterMemory = { repo: "", byIssue: new Map<string, ActivityFilter>() };

function rememberedFilter(repo: string, key: string): ActivityFilter {
  return filterMemory.repo === repo ? (filterMemory.byIssue.get(key) ?? "all") : "all";
}

function rememberFilter(repo: string, key: string, filter: ActivityFilter): void {
  if (filterMemory.repo !== repo) {
    filterMemory.repo = repo;
    filterMemory.byIssue.clear();
  }
  filterMemory.byIssue.delete(key);
  if (filter !== "all") filterMemory.byIssue.set(key, filter);
  const oldest = filterMemory.byIssue.keys().next();
  if (filterMemory.byIssue.size > FILTER_MEMORY_MAX && !oldest.done) filterMemory.byIssue.delete(oldest.value);
}

/** The fields stay pinned while the window is at least this tall; in a shorter one they scroll with the issue, to leave room to read. */
const PIN_FIELDS = "[@media(min-height:720px)]:sticky [@media(min-height:720px)]:top-0";

export function IssueDetailView({ number, mode, onClose }: { number: number; mode: "peek" | "page"; onClose?: () => void }) {
  const { data, byNumber, byNodeId, avatarOf } = useAppData();
  const id = useId();
  const memoryKey = `${mode}:${number}`;
  const [filter, setFilterState] = useState<ActivityFilter>(() => rememberedFilter(data.meta.repo, memoryKey));
  const setFilter = (next: ActivityFilter) => {
    rememberFilter(data.meta.repo, memoryKey, next);
    setFilterState(next);
  };
  // One scroller for the whole issue: the description runs into the thread.
  const body = useRef<HTMLDivElement>(null);
  const fieldsBar = useRef<HTMLDivElement>(null);
  const activityHeading = useRef<HTMLHeadingElement>(null);
  const column = `mx-auto w-full px-5 ${mode === "page" ? "max-w-3xl md:px-8" : ""}`;
  // A description image opens larger (improvement 2); the dialog closes on Esc.
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const demo = data.meta.demo;
  const openIssue = useOpenIssue();
  const openInTab = useOpenIssueInTab();
  const issue = byNumber.get(number);
  const { detail, error, loading, reload } = useIssueDetail(issue ? number : null);
  // Comments posted from here, shown until the re-read thread has them.
  const [posted, setPosted] = useState<{ number: number; comments: IssueComment[] }>({ number, comments: [] });
  const [copied, setCopied] = useState(false);
  // A video whose signed URL expired gets a new one; the next visit starts from that rendering.
  const media = useMediaRefresh<HTMLDivElement>(number, (fresh) => detailCache.set(number, { at: Date.now(), detail: fresh }));
  const description = useChecklistLabels(detail?.bodyHtml);
  const { draft, put: putDraft } = useDescriptionDraft(issue?.nodeId ?? null, reload);

  const Title = mode === "page" ? "h1" : "h2";
  // Not cached (closed before the import window, usually): fetch it from GitHub.
  if (!issue) return <MissingIssue number={number} onClose={onClose} />;

  const ancestors = ancestry(issue, byNodeId);
  const comments = [
    ...(detail?.comments ?? []),
    ...(posted.number === number ? posted.comments.filter((p) => !detail?.comments.some((c) => c.id === p.id)) : []),
  ];
  // Comments and changes in one list, in the order they happened.
  const events = detail?.events ?? [];
  const activity = [...comments.map((comment) => ({ at: comment.createdAt, comment, event: null })), ...events.map((event) => ({ at: event.createdAt, comment: null, event }))].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  );
  const shown = filter === "comments" ? activity.filter((a) => a.comment) : filter === "history" ? activity.filter((a) => a.event) : activity;
  // "No comments yet" is only true when GitHub answered: a source that failed says so instead.
  const commentsRead = detail != null && !detail.commentsError;
  const historyRead = detail != null && !detail.eventsError;
  const sourceRead = !error && (filter === "comments" ? commentsRead : filter === "history" ? historyRead : commentsRead && historyRead);

  /** To the Activity heading, under the pinned fields. The filter, the draft and the URL stay as they are. */
  const jumpToActivity = () => {
    const scroller = body.current;
    const heading = activityHeading.current;
    if (!scroller || !heading) return;
    const bar = fieldsBar.current;
    const pinned = bar && getComputedStyle(bar).position === "sticky" ? bar.getBoundingClientRect().height : 0;
    const top = heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - pinned - 12;
    // The motion token decides (it is 0 under Reduce Motion): then the jump is a cut, not a glide.
    const still = getComputedStyle(scroller).getPropertyValue("--motion").trim() === "0";
    scroller.scrollTo({ top, behavior: still ? "auto" : "smooth" });
    heading.focus({ preventScroll: true });
  };
  const toEnd = () => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  };
  const onPosted = (made: PostedComment | null) => {
    // Rendered before the scroll below: the new comment is the last thing in the thread.
    flushSync(() => {
      if (made) {
        const mine: IssueComment = { id: made.id, author: data.meta.viewer, avatarUrl: null, createdAt: new Date().toISOString(), bodyHtml: null, body: made.body, url: made.url };
        setPosted((p) => ({ number, comments: [...(p.number === number ? p.comments : []), mine] }));
      }
      // History has no comments: show the one just written.
      if (filter === "history") setFilter("comments");
    });
    // Shown once. The re-read that follows changes nothing the reader sees, so it never moves them.
    if (made) toEnd();
    void reload().then(() => {
      if (!made) requestAnimationFrame(toEnd);
    });
  };
  const copy = () => {
    // Always the GitHub address: the window's own is 127.0.0.1 on a port that changes at every launch.
    void navigator.clipboard?.writeText(issue.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div ref={media} className="@container flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line-soft px-3">
        {ancestors.length ? (
          <nav aria-label="Parent issues" className="flex min-w-0 items-center" data-ancestry>
            {ancestors.map((a, i) => (
              <span key={a.nodeId} className={`flex min-w-0 items-center ${i === ancestors.length - 1 ? "shrink" : "shrink-[2]"}`}>
                <button
                  type="button"
                  data-tab-issue={a.number}
                  onClick={() => openIssue(a.number)}
                  className="flex min-w-0 max-w-[14rem] items-center gap-1.5 rounded-md px-1.5 py-1 text-dsm text-muted hover:bg-hover active:bg-active hover:text-fg"
                  title={`#${a.number} ${a.title} (⌘-click: new tab)`}
                >
                  {i === 0 ? <Icon name="epic" size={13} className="shrink-0 text-violet" /> : null}
                  <span className="truncate">{a.title.replace(/^Epic:\s*/i, "")}</span>
                </button>
                <Icon name="chevronRight" size={12} className="shrink-0 text-faint" />
              </span>
            ))}
          </nav>
        ) : null}
        <span className="shrink-0 text-dxs tabular-nums text-faint">#{issue.number}</span>
        <span className="flex-1" />
        <button type="button" onClick={jumpToActivity} data-jump-activity title="Jump to activity" aria-label={`Jump to activity${activity.length ? ` (${activity.length})` : ""}`} className={btn.ghost}>
          <Icon name="message" size={13} />
          <span className="hidden @min-[26rem]:inline">Activity</span>
          {activity.length > 0 && <span aria-hidden className="rounded-full bg-active px-1.5 text-dxs tabular-nums text-muted">{activity.length}</span>}
        </button>
        <WatchStar kind="issue" id={issue.nodeId} />
        <SeenOnOpen kind="issue" id={issue.nodeId} />
        <button type="button" onClick={copy} title="Copy GitHub link" className={btn.icon}>
          <Icon name={copied ? "check" : "link"} size={15} />
        </button>
        {mode === "peek" && (
          <>
            {/* Expand: the full page in this tab. A link, so ⌘-click and middle-click still open it in a tab. */}
            <Link href={`/issues/${issue.number}`} title="Open Full Page" aria-label="Open Full Page" className={btn.icon} data-peek-expand>
              <Icon name="expand" size={15} />
            </Link>
            <button
              type="button"
              onClick={(e) => openInTab(issue.number, e.shiftKey)}
              title="Open in New Tab (⌘↩, ⇧-click to switch to it)"
              aria-label="Open in New Tab"
              className={btn.icon}
              data-peek-new-tab
            >
              <Icon name="newTab" size={15} />
            </button>
          </>
        )}
        {demo ? null : (
          <a href={issue.url} target="_blank" rel="noreferrer" className={btn.outline} title="Open in GitHub (O)">
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden fill="currentColor">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
            </svg>
            GitHub
          </a>
        )}
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close panel" title="Close (Esc)" className={btn.icon}>
            <Icon name="x" size={16} />
          </button>
        )}
      </div>

      <header className={`${column} shrink-0 pb-1 pt-4`}>
        {/* The issue's own page is titled by the issue (its one h1); in the panel the page under it keeps its own. */}
        <IssueTitle key={issue.nodeId} issue={issue} as={Title} />
        <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-dsm text-faint">
          <Avatar login={issue.authorLogin} url={avatarOf(issue.authorLogin)} size={16} />
          <span className="text-muted">{issue.authorLogin}</span> opened {formatDate(issue.createdAt)} · updated {longAgo(issue.updatedAt)}
          {issue.closedAt && <> · closed {formatDate(issue.closedAt)}</>}
        </p>
      </header>

      {/* One scroller: what the issue is linked to, the description, then the thread. */}
      <div ref={body} data-issue-body role="group" aria-label="Issue details" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto">
        <div ref={fieldsBar} data-issue-fields-bar className={`z-10 border-b border-line bg-surface ${PIN_FIELDS}`}>
          <div className={`${column} pb-3`}>
            <Fields
              issue={issue}
              notice={
                demo ? (
                  <p className="flex items-center gap-1.5 pt-1.5 text-dxs text-faint">
                    <Icon name="lock" size={11} /> Sample issue. The title, description, and assignees are generated for preview.
                  </p>
                ) : !data.meta.writeMode ? (
                  <p className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1.5 text-dxs text-faint">
                    <Icon name="lock" size={11} /> {data.meta.editOffReason ?? EDITING_OFF}. Change fields on{" "}
                    <a href={issue.url} target="_blank" rel="noreferrer" className="underline hover:text-muted">
                      GitHub
                    </a>
                    ; they sync back within minutes.
                  </p>
                ) : null
              }
            />
          </div>
        </div>
        <div className={`${column} space-y-5 pb-6 pt-4`}>
          {/* What the issue is linked to comes before what it says: these are short, and acted on more often than read. */}
          <Relationships issue={issue} />
          <IssueAiSuggestion number={issue.number} />
          <IssueAsk number={issue.number} />
          <LinkedTasks nodeId={issue.nodeId} number={issue.number} />
          <PossibleDuplicates number={issue.number} />
          <SubIssues issue={issue} />

          <section data-issue-description className="border-t border-line-soft pt-4 [overflow-wrap:anywhere]">
            {detail && !draft && <EditDescription body={detail.body} onEdit={putDraft} />}
            {!/^\s*#{1,6}\s+description:?\s*$/i.test(detail?.body?.split("\n", 1)[0] ?? "") && (
              <h3 className="mb-2 text-dsm font-semibold">Description</h3>
            )}
            {draft ? (
              <DescriptionEditor key={issue.nodeId} issue={issue} draft={draft} put={putDraft} />
            ) : loading && !detail ? (
              <Skeleton />
            ) : detail?.bodyHtml ? (
              <div
                ref={description}
                className="gh-markdown"
                onClick={(e) => {
                  const img = (e.target as Element).closest("img");
                  if (!img) return;
                  const src = img.getAttribute("src");
                  if (!src) return;
                  // GitHub wraps images in a link: the image opens, not the link.
                  e.preventDefault();
                  setLightbox({ src, alt: img.getAttribute("alt") ?? "" });
                }}
                dangerouslySetInnerHTML={{ __html: detail.bodyHtml }}
              />
            ) : detail?.body ? (
              <p className="whitespace-pre-wrap text-dmd">{detail.body}</p>
            ) : error ? (
              <p className="text-critical">Could not load the description: {error}</p>
            ) : (
              <p className="text-faint">No description.</p>
            )}
          </section>

          <Dialog open={lightbox != null} onClose={() => setLightbox(null)} label={lightbox?.alt ? `Image: ${lightbox.alt}` : "Image"} width={1100}>
            {lightbox && <img src={lightbox.src} alt={lightbox.alt} className="max-h-[80vh] w-full bg-bg object-contain" />}
          </Dialog>

          <section aria-labelledby={`${id}-activity`} data-issue-activity className="border-t border-line-soft pt-4">
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h3 ref={activityHeading} id={`${id}-activity`} tabIndex={-1} className="flex items-center gap-2 rounded-sm text-dsm font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                Activity
                {detail && (
                  <span className="font-normal text-faint">
                    {comments.length} comment{comments.length === 1 ? "" : "s"}
                    {events.length ? ` · ${events.length} change${events.length === 1 ? "" : "s"}` : ""}
                  </span>
                )}
              </h3>
              {/* Radios, not tabs: the same list, narrowed. Arrow keys move the choice; the group is one Tab stop. */}
              <div
                role="radiogroup"
                aria-label="Filter activity"
                className="ml-auto inline-flex gap-1 rounded-lg bg-hover p-1"
                // The list's own arrow keys must not also act on the page behind.
                onKeyDown={(e) => e.key.startsWith("Arrow") && e.stopPropagation()}
              >
                {FILTERS.map((f) => (
                  <label
                    key={f.id}
                    className={`relative flex h-6 cursor-pointer items-center rounded-md px-2 text-dxs font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${filter === f.id ? "bg-surface text-fg shadow-raised" : "text-muted hover:text-fg"}`}
                  >
                    <input type="radio" name={`${id}-filter`} value={f.id} checked={filter === f.id} onChange={() => setFilter(f.id)} className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0" />
                    {f.label}
                  </label>
                ))}
              </div>
            </div>
            {filter !== "history" && detail?.commentsError && (
              <p data-comments-error className="mb-3 rounded-lg bg-banner-warning px-3 py-2 text-dsm text-warning">{detail.commentsError}</p>
            )}
            {filter !== "comments" && detail?.eventsError && (
              <p data-events-error className="mb-3 rounded-lg bg-banner-warning px-3 py-2 text-dsm text-warning">{detail.eventsError}</p>
            )}
            {error && <p className="mb-3 text-dsm text-critical">Could not load activity: {error}</p>}
            {loading && !detail ? (
              <Skeleton />
            ) : !shown.length ? (
              sourceRead && <p data-activity-empty className="text-dsm text-faint">{FILTERS.find((f) => f.id === filter)?.empty}</p>
            ) : (
              <ol className="space-y-3">
                {shown.map(({ comment: cm, event: ev }) =>
                  cm ? (
                    <Comment key={`c-${cm.id}`} author={cm.author} avatarUrl={cm.avatarUrl ?? avatarOf(cm.author)} createdAt={cm.createdAt} html={cm.bodyHtml} text={cm.body} url={demo || !cm.url ? null : cm.url} />
                  ) : (
                    <EventRow key={`e-${ev.id}`} event={ev} avatarUrl={ev.avatarUrl ?? avatarOf(ev.actor)} external={!demo} />
                  ),
                )}
              </ol>
            )}
          </section>
        </div>
      </div>
      <div className="max-h-[30dvh] shrink-0 overflow-y-auto border-t border-line">
        <div className={`${column} py-3`}>
          <CommentBox key={issue.number} issue={issue} onPosted={onPosted} />
        </div>
      </div>
    </div>
  );
}
