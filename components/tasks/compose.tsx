"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Spinner } from "../ui/spinner";
import { normalizeTaskSuggestion } from "@/lib/ai/task-assist";
import { durationLabel } from "@/lib/calendar/drop";
import { dueLabel } from "@/lib/tasks/dates";
import type { TaskLabel, TaskProject, TaskSection } from "@/lib/tasks/model";
import { parseQuickAdd, tokenKey, type Token, type TokenKind } from "@/lib/tasks/quick-add";
import { useAppData } from "../app/provider";
import { useTasksOnly } from "../app/tasks-only";
import { Icon, type IconName } from "../icons";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { searchIssues } from "@/lib/client/search";
import { aiCall, TaskAssistChips, useTaskAssist, type TaskAssistChoices } from "./ai-task-assist";
import { useComposeFields } from "./compose-fields";
import { DueInput, priorityLabel, PriorityPicker } from "./bits";
import { LinkChip, LinkIssueButton, type LinkableIssue } from "./links";
import { AddMeetingButton, MeetingChip, meetingItems, useMeetingChoices } from "../calendar/meeting-links";
import { eventKey, meetingKey, meetingRefOf, MEETINGS_MAX, type MeetingRef } from "@/lib/calendar/meeting-link";
import { ColorDot, LabelPickerFor, ProjectPickerFor } from "./organize";
import { openTask } from "./open-task";
import { useToday } from "./notifications";
import { QuickAddInput, type SuggestFn } from "./quick-add-input";
import { MarkdownEditor } from "./markdown-editor";
import { useComposeState, useTasks, type ComposePrefill, type CreateInput } from "./store";

/** Token kinds the task model can store so far (later milestones add the rest). */
const ENABLED: ReadonlySet<TokenKind> = new Set<TokenKind>(["date", "time", "duration", "recurrence", "priority", "link", "project", "label"]);
/** Without issue data (tasks only, or not read yet) `#1234` stays text. */
const ENABLED_NO_LINKS: ReadonlySet<TokenKind> = new Set<TokenKind>(["date", "time", "duration", "recurrence", "priority", "project", "label"]);

/** A line that names an issue: `#12`, or a pasted issue URL. */
const NAMES_ISSUE = /(?:^|\s)#\d|\/issues\/\d/;

const TOKEN_ICON: Record<TokenKind, IconName> = {
  date: "calendar",
  time: "clock",
  duration: "clock",
  recurrence: "refresh",
  priority: "flag",
  label: "tag",
  project: "list",
  link: "link",
};

/**
 * Quick add (SPEC §12.4) from inside the app: the sidebar's +, `Q`, the palette
 * and "Add to Tasks". The form is the same one the floating window shows.
 */
export function ComposeTask() {
  const { composeOpen, composePrefill } = useComposeState();
  const { closeCompose, create, projects, labels, sections, tasks } = useTasks();
  const { data, byNumber } = useAppData();
  const tasksOnly = useTasksOnly();
  const clock = useToday();
  const issues = useMemo(() => ({ repo: data.meta.repo, list: data.issues, byNumber }), [data.meta.repo, data.issues, byNumber]);
  // Shown in the dialog: the banner is behind it, and not on every page.
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [composeOpen, composePrefill]);
  const parent = composePrefill.parentId ? tasks.find((t) => t.id === composePrefill.parentId) : null;
  return (
    <Dialog open={composeOpen} onClose={closeCompose} label="New Task" width={600} instant>
      <ComposeForm
        projects={projects}
        labels={labels}
        sections={sections}
        issues={issues}
        canAddLinks={!tasksOnly}
        renderLink={(n) => <LinkChip link={{ kind: "issue", nodeId: byNumber.get(n)?.nodeId ?? "", number: n }} compact />}
        prefill={composePrefill}
        parentTitle={parent?.title ?? null}
        clock={clock}
        onCreate={(input) => {
          setError(null);
          return create(input, (message) => setError(`Could not create task: ${message}`));
        }}
        error={error}
        onCancel={closeCompose}
        onCreated={(id) => {
          closeCompose();
          openTask(id);
        }}
      />
    </Dialog>
  );
}

const NO_PREFILL: ComposePrefill = {};

/** What a quick add needs to know of the issues it can link. `repo` is the `owner/name` a pasted URL must have. */
export type ComposeIssues = { repo: string; list: LinkableIssue[]; byNumber: ReadonlyMap<number, LinkableIssue> };

export type ComposeClock = { today: string; now: string; tz: string };

/**
 * The quick-add form (SPEC §12.4): type the task in one line and properties are
 * picked out as you type. The pickers under the line show what will be saved
 * and set any property with the mouse, overriding the parse.
 *
 * `issues` enables `#1234` links and pasted issue URLs; while they are still
 * being read (`issuesLoading`) a line that names one waits instead of being
 * saved without its link. `renderLink` draws an attached issue where it can be opened.
 * `onCreate` saves and gives the new task's id, or null when it failed;
 * `onCreated` runs after a save that closes the form ("Add Another" keeps it open).
 */
export function ComposeForm({
  projects,
  labels,
  sections,
  issues = null,
  issuesLoading = false,
  canAddLinks = false,
  renderLink,
  prefill = NO_PREFILL,
  parentTitle = null,
  clock,
  onCreate,
  onCancel,
  onCreated,
  error,
  footerHint,
}: {
  projects: TaskProject[];
  labels: TaskLabel[];
  sections: TaskSection[];
  issues?: ComposeIssues | null;
  issuesLoading?: boolean;
  canAddLinks?: boolean;
  renderLink?: (n: number) => ReactNode;
  prefill?: ComposePrefill;
  parentTitle?: string | null;
  clock: ComposeClock;
  onCreate: (input: CreateInput) => Promise<{ id: string } | null>;
  onCancel: () => void;
  onCreated: (id: string) => void;
  /** Why the last save failed. */
  error?: ReactNode;
  /** In place of the examples in the footer (the Quick Add panel says where the task goes). */
  footerHint?: string;
}) {
  // Links attached outside the text: the item quick add was opened from, or picked by hand.
  const [attached, setAttached] = useState<number[]>([]);
  // Meetings the task is for (§4.11): from the popover it was opened from, `@`, or the button.
  const [meetings, setMeetings] = useState<MeetingRef[]>([]);
  const [text, setText] = useState("");
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [description, setDescription] = useState("");
  const [showDesc, setShowDesc] = useState(false);
  const [busy, setBusy] = useState(false);
  // Guards double submits within one event (⌘↵ in the title reaches both the
  // input's and the form's key handlers before `busy` re-renders).
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const assist = useTaskAssist();
  const { today, now, tz } = clock;
  const byNumber = issues?.byNumber;
  // The calendar is read when `@` is typed, not on every open. Typing `@`
  // again later reads again (at most once a minute), so a failed read is retried.
  const meetingChoices = useMeetingChoices(text.includes("@"), today, tz);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  const projectNames = useMemo(() => activeProjects.map((p) => p.name), [activeProjects]);
  const repo = issues?.repo;
  const parse = useCallback(
    (timed?: boolean) => parseQuickAdd(text, { today, now, ignored, timed, repo, projects: projectNames, enabled: byNumber ? ENABLED : ENABLED_NO_LINKS, hasItem: byNumber ? (n) => byNumber.has(n) : undefined }),
    [text, today, now, ignored, projectNames, byNumber, repo],
  );
  const typed = useMemo(() => parse(), [parse]);

  // The same suggestion shape Tidy Inbox shows; fix impossible combinations (a
  // section of another project, a time or recurrence without a date) first.
  const ai = useMemo(
    () =>
      assist.suggestion
        ? normalizeTaskSuggestion(
            {
              projects: activeProjects.map((p) => ({ id: p.id, name: p.name, sections: sections.filter((s) => s.projectId === p.id).map((s) => ({ id: s.id, name: s.name })) })),
              labels: labels.map((l) => ({ id: l.id, name: l.name })),
              current: null,
            },
            assist.suggestion,
          )
        : null,
    [assist.suggestion, activeProjects, sections, labels],
  );
  const aiChoices = useMemo<TaskAssistChoices>(
    () => ({ projects: activeProjects, sections, labels, today, issueTitle: byNumber ? (n) => byNumber.get(n)?.title : undefined }),
    [activeProjects, sections, labels, today, byNumber],
  );

  const fields = useComposeFields({ parsed: typed, raw: assist.suggestion, ai, projects: activeProjects, labels, prefill });
  const { dueDate, dueTime, recurrence, projectId, sectionId, labelNames, priority } = fields;
  // A length belongs to a time, which may be picked or cleared by hand: read
  // "for 45m" again once the time the task will have is known. Nothing else in the line changes.
  const timed = dueTime !== null;
  const parsed = useMemo(() => (timed === (typed.dueTime !== null) ? typed : parse(timed)), [timed, typed, parse]);

  // A new prefill (quick add opened again from somewhere else) starts over.
  const resetAssist = assist.reset;
  const resetFields = fields.reset;
  useEffect(() => {
    setText(prefill.text ?? "");
    setIgnored(new Set());
    setDescription("");
    setShowDesc(false);
    resetFields();
    setAttached(prefill.links ?? []);
    setMeetings(prefill.meetings ?? []);
    resetAssist();
  }, [prefill, resetAssist, resetFields]);

  const aiIssue = ai?.issueNumber != null ? Number(ai.issueNumber) : null;
  const links = [...new Set([...attached, ...parsed.links, ...(aiIssue != null ? [aiIssue] : [])])];
  // An empty title takes the first linked item's title (§12.1), else the meeting's.
  const fallbackTitle = (links[0] != null ? (byNumber?.get(links[0])?.title ?? "") : "") || (meetings[0]?.title.trim() ?? "");
  const title = ai?.title ?? parsed.title;
  const waiting = issuesLoading && !byNumber && NAMES_ISSUE.test(text);
  const canSubmit = Boolean(title || fallbackTitle) && !waiting;

  const suggest: SuggestFn = (trigger, q) => {
    if (trigger === "=") {
      return activeProjects
        .filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))
        .map((p) => ({ id: `p:${p.id}`, label: p.name, insert: `=${p.name}`, icon: <ColorDot color={p.color} /> }));
    }
    if (trigger === "#" && issues) {
      const digits = /^\d+$/.test(q);
      const issueHits = (digits ? issues.list.filter((i) => String(i.number).startsWith(q)) : q ? searchIssues(issues.list, q, 8) : []).slice(0, 8).map((i) => ({
        n: i.number,
        id: `#${i.number}`,
        label: i.title,
        insert: `#${i.number}`,
        icon: <span className="text-dxs tabular-nums text-faint">#{i.number}</span>,
        hint: i.state === "closed" ? "closed" : undefined,
      }));
      // A number query lists issues by number; a text query keeps the search ranking.
      const items = digits ? [...issueHits].sort((a, b) => a.n - b.n) : issueHits;
      return items.map(({ n: _n, ...rest }) => rest);
    }
    if (trigger === "+") {
      const needle = q.toLowerCase();
      const found = labels.filter((l) => l.name.toLowerCase().includes(needle)).map((l) => ({ id: `+${l.id}`, label: l.name, insert: `+${l.name}`, icon: <ColorDot color={l.color} size={7} shape="tag" /> }));
      const fresh = q && /^\p{L}[\p{L}\p{N}_-]*$/u.test(q) && !labels.some((l) => l.name.toLowerCase() === needle) ? [{ id: `+new:${q}`, label: `Create label “${q}”`, insert: `+${q}`, icon: <Icon name="plus" size={12} className="text-faint" /> }] : [];
      return [...found, ...fresh];
    }
    if (trigger === "@") {
      // Only meetings that match: `@` stays ordinary text otherwise (an
      // address, a name), and "Link Meeting" says why the calendar is out of reach.
      // A task with all the meetings it can link is offered no more ("Link Meeting" says so).
      if (meetingChoices.state !== "ready" || meetings.length >= MEETINGS_MAX) return [];
      const events = meetingChoices.events;
      return meetingItems(events, meetings, tz, new Date(), q).map((it) => ({
        id: `@${it.id}`,
        label: it.label,
        insert: "",
        hint: `${it.section} · ${String(it.hint)}`,
        icon: <Icon name="calendar" size={12} className="text-faint" />,
        onPick: () => {
          const event = events.find((e) => eventKey(e) === it.id);
          if (event) setMeetings((list) => [...list, meetingRefOf(event)]);
        },
      }));
    }
    return [];
  };

  const revert = (key: string) => setIgnored((prev) => new Set(prev).add(key));

  // Typing changes the line the suggestion was for: drop it (SPEC §4.9).
  const changeText = (v: string) => {
    if (assist.suggestion || assist.phase !== "idle" || assist.error) assist.reset();
    setText(v);
  };

  const submit = async (keepOpen: boolean) => {
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    const resultId = assist.resultId;
    const t = await onCreate({ title, description, dueDate, dueTime, durationMin: parsed.durationMin, tz, recurrence, priority, links, meetings, projectId, labels: labelNames, parentId: prefill.parentId ?? null, sectionId });
    submitting.current = false;
    setBusy(false);
    if (!t) return;
    // The suggestion became the task: record it accepted (SPEC §4.9). Accepting a
    // task change is a normal local edit, so this is bookkeeping, not a write gate.
    assist.reset();
    if (resultId) void aiCall(`/api/ai/results/${resultId}/outcome`, "POST", { outcome: "accepted" }).catch(() => null);
    if (keepOpen) {
      setText("");
      setIgnored(new Set());
      setDescription("");
      fields.reset();
      setAttached([]);
      setMeetings([]);
      // The button went disabled with the empty line: the next task is typed at once.
      form.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    } else {
      onCreated(t.id);
    }
  };

  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) {
          e.preventDefault();
          void submit(false);
        }
      }}
    >
      <div className="px-4 pt-4">
        {parentTitle && <p className="mb-1 truncate text-dxs text-faint">Sub-task of {parentTitle}</p>}
        <QuickAddInput
          autoFocus
          label="Task"
          value={text}
          onChange={changeText}
          tokens={parsed.tokens}
          onRevert={revert}
          onSubmit={() => void submit(false)}
          suggest={suggest}
          placeholder={fallbackTitle ? `What to do? Empty uses “${fallbackTitle}”` : "e.g. Prepare the send flow spec tomorrow high @weekly"}
        />
        {parsed.tokens.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Recognised properties">
            {parsed.tokens.map((t) => (
              <TokenChip key={`${t.kind}:${t.start}`} token={t} today={today} onRevert={() => revert(tokenKey(t.kind, t.text))} />
            ))}
          </div>
        )}
        {(assist.phase === "checking" || assist.phase === "running") && (
          <p role="status" className="mt-2 flex items-center gap-2 text-dsm text-muted" data-ai-assist-progress>
            <Spinner label="Asking the model" />
            {assist.phase === "checking" ? "Checking AI assist…" : "Asking the model…"}
            <button type="button" onClick={() => void assist.cancel()} className={btn.ghost}>
              Cancel
            </button>
          </p>
        )}
        {ai && (
          <div className="mt-2">
            <TaskAssistChips suggestion={ai} choices={aiChoices} hidden={fields.aiHidden} onRemove={assist.removeField} onDismiss={assist.dismiss} provider={assist.source?.provider} model={assist.source?.model} />
          </div>
        )}
        {assist.error && (
          <p role="alert" className="mt-2 text-dsm text-critical" data-ai-assist-error>
            {assist.error.kind === "failed" ? `AI unavailable — ${assist.error.message}` : assist.error.message}
          </p>
        )}
        {attached.length > 0 && byNumber && (
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Attached">
            {attached.map((n) => (
              <span key={n} className="inline-flex items-center">
                {renderLink ? renderLink(n) : <PlainLink n={n} title={byNumber.get(n)?.title} />}
                <button type="button" onClick={() => setAttached((a) => a.filter((x) => x !== n))} aria-label={`Detach #${n}`} className="grid size-5 place-items-center rounded-full text-faint hover:bg-hover active:bg-active hover:text-fg">
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {meetings.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Meetings">
            {meetings.map((m) => (
              <span key={meetingKey(m)} className="inline-flex items-center">
                <MeetingChip meeting={{ ...m, removed: false }} compact />
                <button type="button" onClick={() => setMeetings((list) => list.filter((x) => meetingKey(x) !== meetingKey(m)))} aria-label={`Detach ${m.title || "meeting"}`} className="grid size-5 place-items-center rounded-full text-faint hover:bg-hover active:bg-active hover:text-fg">
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {showDesc ? (
          <MarkdownEditor
            label="Description"
            autoFocus
            value={description}
            onChange={setDescription}
            placeholder="Description"
            className="mt-2 min-h-[4.5rem] text-dsm"
          />
        ) : (
          <button type="button" onClick={() => setShowDesc(true)} className="mt-1.5 text-dsm text-faint hover:text-muted">
            + Description
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 px-3 pb-3 pt-2">
        <DueInput
          today={today}
          now={now}
          value={{ date: dueDate, time: dueTime, recurrence }}
          onChange={(p) => {
            if (p.recurrence !== undefined) fields.pick.recurrence(p.recurrence, p.date ?? null);
            else if (p.date !== undefined) fields.pick.dueDate(p.date);
            if (p.time !== undefined) fields.pick.dueTime(p.time);
          }}
        />
        <PriorityPicker value={priority} onChange={fields.pick.priority} />
        <ProjectPickerFor projects={projects} value={projectId} onChange={fields.pick.projectId} />
        <LabelPickerFor labels={labels} value={labelNames} onChange={fields.pick.labels} />
        {issues && canAddLinks && <LinkIssueButton issues={issues.list} linked={links} onAdd={(n) => setAttached((a) => [...a, n])} />}
        <AddMeetingButton linked={meetings} onAdd={(m) => setMeetings((list) => [...list, m])} />
      </div>
      {error && (
        <p role="alert" className="px-4 pb-2 text-dsm text-critical">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1.5 border-t border-line px-3 py-2.5">
        {footerHint ? (
          <span className="min-w-0 flex-1 truncate text-dxs text-faint" data-footer-hint>
            {footerHint}
          </span>
        ) : (
          <span className="min-w-0 flex-1 truncate text-dxs text-faint">
            <b className="font-medium">tomorrow 3pm for 45m</b> · <b className="font-medium">every fri</b> · <b className="font-medium">high</b> {issues && canAddLinks && (<> · <b className="font-medium">#1234</b></>)} · <b className="font-medium">+label</b> · <b className="font-medium">=Project</b> · <b className="font-medium">@meeting</b> — Backspace on a highlight keeps it as text
          </span>
        )}
        <button
          type="button"
          onClick={() => void assist.run(text, { today, now, tz })}
          className={btn.ghost}
          disabled={!text.trim() || busy || assist.phase === "checking" || assist.phase === "running"}
          title="Ask the model to fill in the task's properties"
          data-ai-assist
        >
          <Icon name="zap" size={13} />
          AI Assist
        </button>
        <button type="button" onClick={onCancel} className={btn.ghost}>
          Cancel
        </button>
        <button type="button" disabled={!canSubmit || busy} onClick={() => void submit(true)} className={btn.outline}>
          Add Another
        </button>
        <button type="submit" disabled={!canSubmit || busy} className={btn.primary}>
          Create Task
        </button>
      </div>
    </form>
  );
}

/** An attached issue where there is no app to open it in (the Quick Add panel). */
function PlainLink({ n, title }: { n: number; title?: string }) {
  return (
    <span title={title ? `#${n} ${title}` : `#${n}`} className="inline-flex h-5 max-w-[16rem] items-center gap-1 rounded-full border border-line px-1.5 text-dxs text-muted">
      <Icon name="link" size={11} />
      <span className="tabular-nums">#{n}</span>
      <span className="truncate">{title}</span>
    </span>
  );
}

function TokenChip({ token, today, onRevert }: { token: Token; today: string; onRevert: () => void }) {
  const text = () => {
    switch (token.kind) {
      case "date":
        return dueLabel(token.date, today).text;
      case "time":
        return token.time;
      case "duration":
        return durationLabel(token.minutes);
      case "recurrence":
        return token.label;
      case "priority":
        return priorityLabel(token.priority);
      case "label":
      case "project":
        return token.name;
      case "link":
        return `#${token.number}`;
    }
  };
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-full border border-line bg-surface pl-2 pr-0.5 text-dxs text-muted">
      <Icon name={TOKEN_ICON[token.kind]} size={12} className="text-faint" />
      {text()}
      <button type="button" onClick={onRevert} aria-label={`Keep "${token.text}" as text`} title="Keep as text" className="grid size-5 place-items-center rounded-full text-faint hover:bg-hover active:bg-active hover:text-fg">
        <Icon name="x" size={11} />
      </button>
    </span>
  );
}
