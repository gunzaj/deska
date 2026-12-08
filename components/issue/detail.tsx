"use client";

import { SubIssues } from "./sub-issues";
import { Spinner } from "../ui/spinner";
import Link from "next/link";
import { EDITING_OFF } from "@/lib/client/edit";
import { Fragment, useCallback, useEffect, useState, type ReactNode } from "react";
import { formatDate, longAgo, plainName } from "@/lib/client/format";
import type { ClientIssue, IssueComment, IssueDetail, IssueEvent, IssueEventKind } from "@/lib/client/types";
import { MISSING_FIELD } from "@/lib/sync/field-map";
import { useAppData } from "../app/provider";
import { useOpenIssue } from "../app/open-issue";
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
import { CommentBox, type PostedComment } from "./comment-box";
import { MissingIssue } from "./missing";
import { SettingsLink } from "../settings/settings-link";

// Client cache so flipping between issues with j/k is instant on revisit.
const detailCache = new Map<number, { at: number; detail: IssueDetail }>();
const FRESH_MS = 60_000;

export function useIssueDetail(number: number | null) {
  const [state, setState] = useState<{ detail: IssueDetail | null; error: string | null; loading: boolean }>({ detail: null, error: null, loading: false });
  useEffect(() => {
    if (number == null) return;
    const hit = detailCache.get(number);
    setState({ detail: hit?.detail ?? null, error: null, loading: !hit });
    if (hit && Date.now() - hit.at < FRESH_MS) return;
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
  /** Read the thread from GitHub again, past the one-minute caches (a comment was just posted). */
  const reload = useCallback(async () => {
    if (number == null) return;
    const res = await fetch(`/api/issues/${number}?fresh=1`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as IssueDetail | null) : null;
    if (!body) return;
    detailCache.set(number, { at: Date.now(), detail: body });
    setState((s) => (s.detail && s.detail.number !== body.number ? s : { detail: body, error: null, loading: false }));
  }, [number]);
  return { ...state, reload };
}

function Prop({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-h-8 items-center gap-2 ${className}`}>
      <dt className="w-[5.5rem] shrink-0 text-dsm text-faint">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-dsm">{children}</dd>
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

function Properties({ issue }: { issue: ClientIssue }) {
  const { option, data } = useAppData();
  const { meta } = data;
  const c = useCells();
  const none = <span className="text-faint">—</span>;
  return (
    <>
    <dl className="grid gap-x-6 sm:grid-cols-2">
      <Prop label="Status">
        {meta.mapping.status?.missing ? (
          <MissingField />
        ) : (
          <FieldPicker issue={issue} field="status" label="Status">
            {c.status(issue)}
            {issue.state === "closed" ? `Closed${issue.stateReason === "not_planned" ? " · not planned" : ""}` : (issue.statusName ?? none)}
          </FieldPicker>
        )}
      </Prop>
      <Prop label="Priority">
        {meta.mapping.priority?.missing ? (
          <MissingField />
        ) : (
          <FieldPicker issue={issue} field="priority" label="Priority">
            {c.priority(issue)}
            {issue.priorityName ?? none}
          </FieldPicker>
        )}
      </Prop>
      <Prop label="Assignees">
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
      </Prop>
      {meta.mapping.sprint && (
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
      {meta.dimensions.map((d) => {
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
                    {plainName(v.name ?? "Missing option") || v.name}
                  </>
                ) : (
                  none
                )}
              </FieldPicker>
            )}
          </Prop>
        );
      })}
      <Prop label="Type">
        <FieldPicker issue={issue} field="type" label="Type">
          {c.type(issue) ?? none}
        </FieldPicker>
      </Prop>
      <Prop label="Milestone">
        <FieldPicker issue={issue} field="milestone" label="Milestone">
          {issue.milestoneName ?? none}
        </FieldPicker>
      </Prop>
      <Prop label="Labels" className="sm:col-span-2">
        <FieldPicker issue={issue} field="labels" label="Labels">
          {c.labels(issue, 30) ?? none}
        </FieldPicker>
      </Prop>
    </dl>
    <Relationships issue={issue} />
    </>
  );
}

/** "Assign to Me" and Close / Reopen (W2). */
function IssueActions({ issue }: { issue: ClientIssue }) {
  const { data, viewer } = useAppData();
  const { edit, isPending, disabledReason } = useIssueEdits();
  const mine = issue.assignees.some((a) => a.toLowerCase() === viewer.toLowerCase());
  const closeBlocked = issue.state === "open" ? (data.meta.closeBlocked ?? null) : null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-line-soft pb-0.5 pt-2">
      {!mine && (
        <button
          type="button"
          aria-disabled={disabledReason ? true : undefined}
          title={disabledReason ?? "Add yourself as an assignee"}
          onClick={() => !disabledReason && void edit(issue, "assignees", { added: [viewer], removed: [] })}
          className={btn.ghost}
        >
          <Icon name="user" size={13} /> Assign to Me
        </button>
      )}
      <span className="flex-1" />
      <button
        type="button"
        aria-disabled={disabledReason || closeBlocked ? true : undefined}
        title={disabledReason ?? closeBlocked ?? (issue.state === "open" ? "Close the issue (Status moves to the done option)" : "Reopen the issue")}
        onClick={() => !disabledReason && !closeBlocked && void edit(issue, "state", issue.state === "open" ? "closed" : "open")}
        className={btn.outline}
      >
        {isPending(issue.nodeId, "state") && <Spinner label="Saving" />}
        <Icon name={issue.state === "open" ? "circleCheck" : "circleDot"} size={13} />
        {issue.state === "open" ? "Close Issue" : "Reopen Issue"}
      </button>
    </div>
  );
}

function Comment({ author, avatarUrl, createdAt, html, text, url }: { author: string; avatarUrl: string | null; createdAt: string; html: string | null; text: string; url: string | null }) {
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
          <div className="gh-markdown px-3 py-2.5" dangerouslySetInnerHTML={{ __html: html }} />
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

export function IssueDetailView({ number, mode, onClose }: { number: number; mode: "peek" | "page"; onClose?: () => void }) {
  const { data, byNumber, byNodeId, avatarOf } = useAppData();
  // A description image opens larger (improvement 2); the dialog closes on Esc.
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const demo = data.meta.demo;
  const openIssue = useOpenIssue();
  const issue = byNumber.get(number);
  const { detail, error, loading, reload } = useIssueDetail(issue ? number : null);
  // Comments posted from here, shown until the re-read thread has them.
  const [posted, setPosted] = useState<{ number: number; comments: IssueComment[] }>({ number, comments: [] });
  const [copied, setCopied] = useState(false);
  // A video whose signed URL expired gets a new one; the next visit starts from that rendering.
  const media = useMediaRefresh<HTMLDivElement>(number, (fresh) => detailCache.set(number, { at: Date.now(), detail: fresh }));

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
  const onPosted = (made: PostedComment | null) => {
    if (made) {
      const mine: IssueComment = { id: made.id, author: data.meta.viewer, avatarUrl: null, createdAt: new Date().toISOString(), bodyHtml: null, body: made.body, url: made.url };
      setPosted((p) => ({ number, comments: [...(p.number === number ? p.comments : []), mine] }));
    }
    void reload();
  };
  const copy = () => {
    // Always the GitHub address: the window's own is 127.0.0.1 on a port that changes at every launch.
    void navigator.clipboard?.writeText(issue.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-3">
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
        <WatchStar kind="issue" id={issue.nodeId} />
        <SeenOnOpen kind="issue" id={issue.nodeId} />
        <button type="button" onClick={copy} title="Copy GitHub link" className={btn.icon}>
          <Icon name={copied ? "check" : "link"} size={15} />
        </button>
        {mode === "peek" && (
          <Link href={`/issues/${issue.number}`} title="Open full page" className={btn.icon}>
            <Icon name="external" size={15} className="rotate-0" />
          </Link>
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

      <div ref={media} className="min-h-0 flex-1 overflow-y-auto">
        <div className={`space-y-6 px-5 py-5 ${mode === "page" ? "mx-auto max-w-3xl md:px-8" : ""}`}>
          <header>
            {/* The issue's own page is titled by the issue (its one h1); in the panel the page under it keeps its own. */}
            <Title className="text-dlg font-semibold tracking-tight">{issue.title}</Title>
            <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-dsm text-faint">
              <Avatar login={issue.authorLogin} url={avatarOf(issue.authorLogin)} size={16} />
              <span className="text-muted">{issue.authorLogin}</span> opened {formatDate(issue.createdAt)} · updated {longAgo(issue.updatedAt)}
              {issue.closedAt && <> · closed {formatDate(issue.closedAt)}</>}
            </p>
          </header>

          <div className="rounded-xl border border-line bg-bg/40 px-3 py-1.5">
            <Properties issue={issue} />
            <IssueActions issue={issue} />
            {demo ? (
              <p className="flex items-center gap-1.5 pb-0.5 pt-1 text-dxs text-faint">
                <Icon name="lock" size={11} /> Sample issue. The title, description, and assignees are generated for preview.
              </p>
            ) : !data.meta.writeMode ? (
              <p className="flex items-center gap-1.5 pb-0.5 pt-1 text-dxs text-faint">
                <Icon name="lock" size={11} /> {data.meta.editOffReason ?? EDITING_OFF}. Change fields on{" "}
                <a href={issue.url} target="_blank" rel="noreferrer" className="underline hover:text-muted">
                  GitHub
                </a>
                ; they sync back within minutes.
              </p>
            ) : null}
          </div>

          <IssueAiSuggestion number={issue.number} />

          <IssueAsk number={issue.number} />

          <LinkedTasks nodeId={issue.nodeId} number={issue.number} />

          <PossibleDuplicates number={issue.number} />

          <SubIssues issue={issue} />

          <section data-issue-description className="rounded-xl border border-line bg-surface px-3 py-2.5">
            <h3 className="mb-2 text-dsm font-semibold text-muted">Description</h3>
            {loading && !detail ? (
              <Skeleton />
            ) : detail?.bodyHtml ? (
              <div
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

          <section>
            <h3 className="mb-3 flex items-center gap-2 text-dsm font-semibold text-muted">
              Activity
              {detail && (
                <span className="font-normal text-faint">
                  {comments.length} comment{comments.length === 1 ? "" : "s"}
                  {events.length ? ` · ${events.length} change${events.length === 1 ? "" : "s"}` : ""}
                </span>
              )}
            </h3>
            {detail?.commentsError && (
              <p className="mb-3 rounded-lg bg-banner-warning px-3 py-2 text-dsm text-warning">{detail.commentsError}</p>
            )}
            {detail?.eventsError && (
              <p data-events-error className="mb-3 rounded-lg bg-banner-warning px-3 py-2 text-dsm text-warning">{detail.eventsError}</p>
            )}
            {loading && !detail ? (
              <Skeleton />
            ) : (
              <ol className="space-y-3">
                {activity.map(({ comment: cm, event: ev }) =>
                  cm ? (
                    <Comment key={`c-${cm.id}`} author={cm.author} avatarUrl={cm.avatarUrl ?? avatarOf(cm.author)} createdAt={cm.createdAt} html={cm.bodyHtml} text={cm.body} url={demo || !cm.url ? null : cm.url} />
                  ) : (
                    <EventRow key={`e-${ev.id}`} event={ev} avatarUrl={ev.avatarUrl ?? avatarOf(ev.actor)} external={!demo} />
                  ),
                )}
              </ol>
            )}
            <CommentBox key={issue.number} issue={issue} onPosted={onPosted} />
          </section>
        </div>
      </div>
    </div>
  );
}
