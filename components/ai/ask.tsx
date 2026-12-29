"use client";

// "Ask" (SPEC §4.9, AI4): a free-form question about one issue (the issue panel)
// or about the issues of a list ("Ask About This List", in a side panel). The answer is text with
// issue references: a reference opens inside Deska, and nothing is ever applied, so
// there is no Accept. AI runs only when the user asks; a stored answer stays
// readable with AI off. An answer can be copied (its markdown) or kept as a local
// task: the question is the title, the answer the description. "Save as Checklist"
// adds one sub-task per issue the answer names, to tick off one by one.
import { problemText, requestProblem } from "@/lib/client/problem";
import { useSearchParams } from "next/navigation";
import { Spinner } from "../ui/spinner";
import { SettingsLink } from "../settings/settings-link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Job } from "@/lib/ai/runner";
import { longAgo, pluralize } from "@/lib/client/format";
import { CHECKLIST_MAX, DESCRIPTION_MAX, TITLE_MAX, type Task } from "@/lib/tasks/model";
import type { ClientIssue } from "@/lib/client/types";
import { useAppData } from "../app/provider";
import { Elapsed } from "./elapsed";
import { SuggestionMark } from "./suggestion-mark";
import { useAiJob } from "./use-ai-job";
import { AI_READY_EVENT } from "./use-ai-ready";
import { useOpenIssue } from "../app/open-issue";
import { useOpenIssueInTab } from "../app/tabs";
import { Icon } from "../icons";
import { openTask } from "../tasks/open-task";
import { useTasks } from "../tasks/store";
import { SidePanel } from "../ui/side-panel";
import { btn } from "../ui/popover";
import { Skeleton } from "../ui/skeleton";
import { useToast } from "../ui/toast";

/** The list's numbers a question may name: the server sends at most this many (SPEC §4.9). */
export const ASK_LIST_MAX = 200;

/** The stored answer, as the GET routes return it (SPEC §4.9, AI4). */
type AnswerView = {
  /** The `ai_results` id, null without a database (demo and tests). */
  id: string | null;
  question: string;
  /** Markdown source. */
  answer: string;
  /** Already sanitized: only `https://github.com/…` links are anchors. */
  answerHtml: string;
  /** Issue numbers the answer names. */
  references: number[];
  provider: string;
  model: string;
  createdAt: string;
  /** False once the issue or the list changed: "Outdated · Run again". */
  fresh: boolean;
};
type AiStatus = { ready: boolean; reason: string | null };
type AskView = { answer: AnswerView | null; ai: AiStatus };

/** The issue links the answer may contain: they open inside Deska (SPEC §4.9). */
const ISSUE_LINK = /^https:\/\/github\.com\/[^/?#]+\/[^/?#]+\/issues\/(\d+)(?:[/?#].*)?$/;

async function call(url: string, method: "GET" | "POST", body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, cache: "no-store", headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : requestProblem(res.status));
  return out;
}

const errorText = (e: unknown) => (problemText(e));

/**
 * The one job a surface may have running: POST it, poll it, cancel it. On "done"
 * the stored answer is read again (the answer carries the question, its HTML, the
 * references and the model), so a surface never shows a job's raw result.
 */
function useAsk(loadView: () => Promise<AskView>, askQuestion: (question: string) => Promise<Job>) {
  const { toast } = useToast();
  const [view, setView] = useState<AskView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A GET started before the newest one must not fill the surface.
  const seq = useRef(0);
  // What Retry asks again: the last question sent, also when the input changed since.
  const lastQuestion = useRef<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const my = ++seq.current;
      setLoadError(null);
      try {
        const body = await loadView();
        if (signal?.aborted || my !== seq.current) return;
        setView(body);
      } catch (e) {
        if (signal?.aborted || my !== seq.current) return;
        setLoadError(errorText(e));
      }
    },
    [loadView],
  );

  // The answer is stored server-side: when the job is done, read it again (SPEC §4.9).
  const loadRef = useRef(load);
  loadRef.current = load;
  const ai = useAiJob((j) => {
    if (j.state === "done") void loadRef.current();
  });
  const { job, busy, running, error: runError, reset: resetJob, start, cancel } = ai;

  /** Forget the surface; a job still running is cancelled (closing or switching issues). */
  const reset = useCallback(() => {
    seq.current++;
    resetJob();
    setView(null);
    setLoadError(null);
  }, [resetJob]);

  /** The one action that sends the issue or the list to the model. */
  const run = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || running || busy) return;
      lastQuestion.current = q;
      seq.current++;
      setLoadError(null);
      await start(async () => askQuestion(q));
    },
    [askQuestion, busy, running, start],
  );

  /** Ask the last question again (the error's Retry). */
  const retry = useCallback(() => {
    const q = lastQuestion.current;
    if (q) void run(q);
  }, [run]);

  /** Record the answer dismissed and drop it; returns its question for the form. */
  const dismiss = useCallback(async (): Promise<string | null> => {
    const answer = view?.answer;
    if (!answer) return null;
    if (answer.id) {
      try {
        await call(`/api/ai/results/${answer.id}/outcome`, "POST", { outcome: "dismissed" });
      } catch (e) {
        toast({ message: errorText(e) });
        return null;
      }
    }
    seq.current++;
    setView((v) => (v ? { ...v, answer: null } : v));
    return answer.question;
  }, [toast, view]);

  return { view, loadError, job, runError, busy, running, load, reset, run, retry, cancel, dismiss };
}

/** The question input, shared by the issue panel and the list's panel. */
function AskForm({
  question,
  onQuestion,
  onAsk,
  disabled,
  placeholder,
  hint,
  autoFocus,
}: {
  question: string;
  onQuestion: (question: string) => void;
  onAsk: () => void;
  /** A job runs (or is being queued): the form is disabled until it ends. */
  disabled: boolean;
  placeholder: string;
  hint: ReactNode;
  autoFocus?: boolean;
}) {
  const empty = question.trim() === "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!empty && !disabled) onAsk();
      }}
      className="space-y-1.5"
    >
      <div className="flex items-center gap-1.5">
        <input
          value={question}
          onChange={(e) => onQuestion(e.target.value)}
          aria-label="Your question"
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={disabled}
          className="h-7 min-w-0 flex-1 rounded-md border border-line bg-field px-2 text-dsm text-fg outline-none placeholder:text-faint focus:border-focus disabled:opacity-50"
        />
        <button type="submit" className={btn.outline} disabled={empty || disabled} data-ask-run>
          <Icon name="message" size={13} />
          Ask
        </button>
      </div>
      <p className="text-dxs text-faint">{hint}</p>
    </form>
  );
}

/**
 * The answer, shared by the issue panel and the list's panel (SPEC §4.9, AI4).
 * `onOpenIssue` and `onOpenTask` let the list's panel close itself first (the side
 * panel opens behind a modal otherwise); the issue panel navigates to the issue's
 * page. Copy, "Save to Task" and "Save as Checklist" send nothing to the model or
 * to GitHub.
 */
function AskAnswer({
  view,
  taskLinks,
  onRunAgain,
  onDismiss,
  onOpenIssue,
  onOpenTask,
}: {
  view: AnswerView;
  /** Issues the saved task links: the issue panel's own issue. A list's answer names its issues in the text. */
  taskLinks?: number[];
  onRunAgain: () => void;
  onDismiss: () => void;
  onOpenIssue?: (number: number) => void;
  onOpenTask?: (id: string) => void;
}) {
  const { byNumber } = useAppData();
  const { create, remove, reload } = useTasks();
  const { toast } = useToast();
  const openSaved = onOpenTask ?? openTask;
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (copiedTimer.current && clearTimeout(copiedTimer.current)), []);
  /** The answer's markdown goes to the clipboard, so it pastes with its lists and issue numbers. */
  const copy = useCallback(() => {
    const failed = () => toast({ message: "Could not copy the answer", kind: "error" });
    const written = navigator.clipboard?.writeText(view.answer);
    if (written === undefined) return void failed();
    written.then(() => {
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1500);
    }, failed);
  }, [toast, view.answer]);

  // The task this answer was saved to: the button then opens it instead of saving twice.
  const [savedTask, setSavedTask] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** A normal local task with Undo: the question is its title, the answer its description. */
  const save = useCallback(async () => {
    if (saving || savedTask) return;
    setSaving(true);
    const created = await create({ title: view.question.slice(0, TITLE_MAX), description: view.answer.slice(0, DESCRIPTION_MAX), links: taskLinks });
    setSaving(false);
    if (!created) return; // the store's error banner says why
    setSavedTask(created.id);
    toast({
      message: "Saved the answer to a task",
      open: { title: "Open the task", run: () => openSaved(created.id) },
      action: {
        label: "Undo",
        name: "Save Answer to Task",
        run: async () => {
          if (await remove(created.id)) setSavedTask(null);
        },
      },
    });
  }, [create, openSaved, remove, saving, savedTask, taskLinks, toast, view.answer, view.question]);

  // The checklist: one parent task (the question and the answer, no link) and one
  // sub-task per issue the answer names, in the answer's order, each linking its issue.
  const [savedChecklist, setSavedChecklist] = useState<string | null>(null);
  // One key per save: a retry after a lost answer finds the first request's tasks.
  const checklistKey = useRef<string | null>(null);
  const checklistCut = view.references.length > CHECKLIST_MAX;
  const saveChecklist = useCallback(async () => {
    if (saving || savedChecklist) return;
    const numbers = view.references.slice(0, CHECKLIST_MAX);
    if (!numbers.length) return;
    setSaving(true);
    checklistKey.current ??= crypto.randomUUID();
    let parent: Task | undefined;
    try {
      const body = await call("/api/tasks/batch", "POST", {
        idempotencyKey: checklistKey.current,
        nested: true,
        tasks: [
          { title: view.question.slice(0, TITLE_MAX), description: view.answer.slice(0, DESCRIPTION_MAX) },
          ...numbers.map((n) => ({ title: `#${n} ${byNumber.get(n)?.title ?? ""}`.trim().slice(0, TITLE_MAX), links: [n] })),
        ],
      });
      parent = (body.tasks as Task[] | undefined)?.[0];
      if (!parent) throw new Error("The tasks were not created.");
    } catch (e) {
      toast({ message: `Could not save the checklist: ${errorText(e)}`, kind: "error" });
      return;
    } finally {
      setSaving(false);
    }
    const id = parent.id;
    checklistKey.current = null;
    setSavedChecklist(id);
    await reload();
    toast({
      message: checklistCut ? `Saved a checklist of the first ${numbers.length} of ${pluralize(view.references.length, "issue")}` : `Saved a checklist of ${pluralize(numbers.length, "issue")}`,
      open: { title: "Open the checklist", run: () => openSaved(id) },
      action: {
        label: "Undo",
        name: "Save Checklist",
        // Deleting the parent takes its sub-tasks with it.
        run: async () => {
          if (await remove(id)) setSavedChecklist(null);
        },
      },
    });
  }, [byNumber, checklistCut, openSaved, reload, remove, saving, savedChecklist, toast, view.answer, view.question, view.references]);
  const openIssue = useOpenIssue();
  const open = onOpenIssue ?? openIssue;
  const openInTab = useOpenIssueInTab();
  // The only clickable links are https://github.com/…: an issue link opens inside
  // Deska instead of a browser tab (SPEC §4.9, AI4).
  // ⌘-click or middle-click opens it in a tab instead (⌘⇧ switches to it).
  const onClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.button !== 1) return;
      const anchor = (e.target as Element | null)?.closest?.("a");
      const match = anchor ? ISSUE_LINK.exec(anchor.getAttribute("href") ?? "") : null;
      if (!match) return;
      e.preventDefault();
      if (e.button === 1 || e.metaKey || e.ctrlKey) openInTab(Number(match[1]), e.shiftKey);
      else open(Number(match[1]));
    },
    [open, openInTab],
  );
  return (
    <div className="space-y-2">
      <p className="text-dsm text-muted" data-ask-question>
        {view.question}
      </p>
      <div className="gh-markdown" data-ask-answer onClick={onClick} onAuxClick={onClick} dangerouslySetInnerHTML={{ __html: view.answerHtml }} />
      {view.references.length > 0 && (
        <div data-ask-references aria-label="Issues in this answer" className="flex flex-wrap items-center gap-1.5">
          {view.references.map((n) => {
            const issue = byNumber.get(n);
            return (
              <button
                key={n}
                type="button"
                data-tab-issue={n}
                onClick={() => open(n)}
                title={issue ? `Open #${n}: ${issue.title}` : `Open #${n} in Deska`}
                className="inline-flex h-6 max-w-full items-center rounded-full border border-line bg-surface px-2 text-dxs text-muted transition-colors hover:bg-hover active:bg-active hover:text-fg"
              >
                <span className="truncate">
                  <span className="font-medium text-faint">#{n}</span>
                  {issue ? ` ${issue.title}` : ""}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <p className="flex flex-wrap items-center gap-1.5 text-dxs text-faint" data-ask-meta>
        <SuggestionMark provider={view.provider} model={view.model} label="AI Answer" />
        <span>
          {view.provider || "AI"}
          {view.model ? ` · ${view.model}` : ""} · {longAgo(view.createdAt)}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={copy} className={btn.ghost} title="Copy the answer as markdown" data-ask-copy>
          <Icon name={copied ? "check" : "copy"} size={13} />
          {copied ? "Copied" : "Copy"}
        </button>
        {savedTask ? (
          <button type="button" onClick={() => openSaved(savedTask)} className={btn.ghost} data-ask-open-task>
            <Icon name="check" size={13} />
            Open Task
          </button>
        ) : (
          <button type="button" onClick={() => void save()} className={btn.ghost} disabled={saving} title="Create a local task with this question and answer" data-ask-save-task>
            <Icon name="plus" size={13} />
            Save to Task
          </button>
        )}
        {view.references.length > 0 &&
          (savedChecklist ? (
            <button type="button" onClick={() => openSaved(savedChecklist)} className={btn.ghost} data-ask-open-checklist>
              <Icon name="check" size={13} />
              Open Checklist
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void saveChecklist()}
              className={btn.ghost}
              disabled={saving}
              title={checklistCut ? `Create a task with a sub-task for each of the first ${CHECKLIST_MAX} of ${view.references.length} issues` : "Create a task with a sub-task for each issue in this answer"}
              data-ask-save-checklist
            >
              <Icon name="list" size={13} />
              Save as Checklist
            </button>
          ))}
        {!view.fresh && (
          <>
            <span className="text-dxs font-medium text-warning" data-ask-outdated>
              Outdated · Run again
            </span>
            <button type="button" onClick={onRunAgain} className={btn.ghost} data-ask-run-again>
              <Icon name="refresh" size={13} />
              Run Again
            </button>
          </>
        )}
        <button type="button" onClick={onDismiss} className={btn.ghost} data-ask-dismiss>
          <Icon name="x" size={13} />
          Dismiss
        </button>
      </div>
    </div>
  );
}

const answerKey = (a: AnswerView) => a.id ?? a.createdAt;

/** The running / error / answer block below a form. */
function AskBody({
  job,
  runError,
  answer,
  taskLinks,
  onRetry,
  onCancel,
  onRunAgain,
  onDismiss,
  onOpenIssue,
  onOpenTask,
}: {
  job: Job | null;
  runError: string | null;
  answer: AnswerView | null;
  taskLinks?: number[];
  onRetry: () => void;
  onCancel: () => void;
  onRunAgain: () => void;
  onDismiss: () => void;
  onOpenIssue?: (number: number) => void;
  onOpenTask?: (id: string) => void;
}) {
  const running = !!job && (job.state === "queued" || job.state === "running");
  const error = runError ?? (job?.state === "error" ? (job.error?.message ?? "The question failed.") : null);
  if (running) {
    return (
      <div className="flex items-center gap-2 text-dsm text-muted" role="status">
        <Spinner label="Asking the model" />
        Asking the model…
        <Elapsed since={job?.createdAt ?? null} />
        <button type="button" onClick={onCancel} className={btn.ghost} data-ask-cancel>
          Cancel
        </button>
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-1.5">
        <p role="alert" className="text-dsm text-critical">
          {error}
        </p>
        <button type="button" onClick={onRetry} className={btn.outline} data-ask-retry>
          <Icon name="refresh" size={13} />
          Retry
        </button>
      </div>
    );
  }
  // Keyed by the answer: "Copied" and the saved task belong to one answer, not to the next one.
  return answer ? <AskAnswer key={answerKey(answer)} view={answer} taskLinks={taskLinks} onRunAgain={onRunAgain} onDismiss={onDismiss} onOpenIssue={onOpenIssue} onOpenTask={onOpenTask} /> : null;
}

/** The AI-off reason and the way to Settings → AI; nothing is sent (SPEC §4.9). */
function AiOff({ reason }: { reason: string | null }) {
  return (
    <div className="space-y-2">
      <p role="alert" className="text-dsm text-critical">
        {reason ?? "AI assist is off. Choose a provider in Settings → AI."}
      </p>
      <SettingsLink page="ai" className="text-dsm font-medium text-brand hover:underline">
        Settings → AI
      </SettingsLink>
    </div>
  );
}

/** The stored answer could not be read: on opening, or once the job that wrote it was done. */
function AnswerUnread({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert" className="text-dsm text-critical">
        Could not read the answer: {error}
      </p>
      <button type="button" onClick={onRetry} className={btn.outline} data-ask-retry>
        <Icon name="refresh" size={13} />
        Try Again
      </button>
    </div>
  );
}

/** "Ask about this issue": the issue panel's section (SPEC §4.9, AI4). */
export function IssueAsk({ number }: { number: number }) {
  const loadView = useCallback(async () => (await call(`/api/issues/${number}/ask`, "GET")) as unknown as AskView, [number]);
  const askQuestion = useCallback(async (question: string) => ((await call(`/api/issues/${number}/ask`, "POST", { question })) as unknown as { job: Job }).job, [number]);
  const { view, loadError, job, runError, busy, running, load, reset, run, retry, cancel, dismiss } = useAsk(loadView, askQuestion);
  const [question, setQuestion] = useState("");
  const answer = view?.answer ?? null;
  const ready = view?.ai.ready ?? false;
  const taskLinks = useMemo(() => [number], [number]);

  useEffect(() => {
    const ctrl = new AbortController();
    setQuestion("");
    reset();
    void load(ctrl.signal);
    // Settings is a dialog over this panel: AI turned on or off there shows here at once.
    const onReady = () => void load(ctrl.signal);
    window.addEventListener(AI_READY_EVENT, onReady);
    return () => {
      ctrl.abort();
      window.removeEventListener(AI_READY_EVENT, onReady);
    };
  }, [load, reset]);

  // Loading, or AI off with nothing stored: the issue panel stays clean.
  if (!view) {
    return loadError ? <p className="text-dsm text-critical">Could not load the answer: {loadError}</p> : null;
  }
  if (!ready && !answer) return null;

  return (
    <section aria-label="Ask about this issue" data-ask-issue className="space-y-2">
      <h3 className="text-dsm font-semibold text-muted">Ask about this issue</h3>
      {ready && (
        <AskForm
          question={question}
          onQuestion={setQuestion}
          onAsk={() => void run(question)}
          disabled={running || busy}
          placeholder="Ask a question about this issue…"
          hint="Sends this issue, its comments and your question to the model you chose. Nothing changes."
        />
      )}
      {loadError && <AnswerUnread error={loadError} onRetry={() => void load()} />}
      {ready ? (
        <AskBody
          job={job}
          runError={runError}
          answer={answer}
          taskLinks={taskLinks}
          onRetry={retry}
          onCancel={() => void cancel()}
          onRunAgain={() => answer && void run(answer.question)}
          onDismiss={() => void dismiss().then((q) => q !== null && setQuestion(q))}
        />
      ) : (
        answer && <AskAnswer key={answerKey(answer)} view={answer} taskLinks={taskLinks} onRunAgain={() => void run(answer.question)} onDismiss={() => void dismiss().then((q) => q !== null && setQuestion(q))} />
      )}
    </section>
  );
}

/** One list's subject: at most 200 numbers in display order, and the full row count. */
type ListSubject = { numbers: number[]; total: number };

const subjectOf = (rows: ClientIssue[]): ListSubject => ({ numbers: rows.slice(0, ASK_LIST_MAX).map((r) => r.number), total: rows.length });

/** "Ask About This List": the list toolbar's button and its side panel (SPEC §4.9, AI4). */
export function AskList({ rows }: { rows: ClientIssue[] }) {
  const [open, setOpen] = useState(false);
  // The subject is fixed when the panel opens, so the answer's GET and the run's POST
  // always name the same list (the list beside it can refresh while the panel is open).
  const [subject, setSubject] = useState<ListSubject | null>(null);
  const subjectRef = useRef<ListSubject | null>(null);
  const [question, setQuestion] = useState("");
  const loadView = useCallback(async () => {
    const s = subjectRef.current;
    if (!s) throw new Error("There is no list to ask about.");
    return (await call(`/api/ai/ask?numbers=${s.numbers.join(",")}&total=${s.total}`, "GET")) as unknown as AskView;
  }, []);
  const askQuestion = useCallback(async (question: string) => {
    const s = subjectRef.current;
    if (!s) throw new Error("There is no list to ask about.");
    return ((await call("/api/ai/ask", "POST", { question, numbers: s.numbers, total: s.total })) as unknown as { job: Job }).job;
  }, []);
  const { view, loadError, job, runError, busy, running, load, reset, run, retry, cancel, dismiss } = useAsk(loadView, askQuestion);
  const answer = view?.answer ?? null;
  const ready = view?.ai.ready ?? false;
  const openIssue = useOpenIssue();

  const openPanel = useCallback(() => {
    const next = subjectOf(rows);
    subjectRef.current = next;
    setSubject(next);
    setQuestion("");
    reset();
    setOpen(true);
    void load();
  }, [load, reset, rows]);

  const close = useCallback(() => {
    setOpen(false);
    subjectRef.current = null;
    setSubject(null);
    reset();
  }, [reset]);

  /** A reference opens the issue panel: this one steps out of its way first (Tidy Inbox does the same). */
  const openReference = useCallback(
    (number: number) => {
      close();
      openIssue(number);
    },
    [close, openIssue],
  );

  /** The saved task opens in the task panel: this one steps out of its way too. */
  const openSavedTask = useCallback(
    (id: string) => {
      close();
      openTask(id);
    },
    [close],
  );

  // An issue or a task opened from the list takes the panel's place.
  const params = useSearchParams();
  const otherPanel = params.has("issue") || params.has("task");
  useEffect(() => {
    if (otherPanel) close();
  }, [otherPanel, close]);

  const total = subject?.total ?? rows.length;

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        className={btn.outline}
        disabled={rows.length === 0}
        title={rows.length === 0 ? "This list is empty" : "Ask the model a question about this list"}
        data-ask-list
      >
        <Icon name="message" size={13} />
        Ask About This List
      </button>
      {/* Beside the list, not over it: the list it answers about stays in sight (DESIGN-PASS-2 §9). */}
      <SidePanel open={open} onClose={close} label="Ask About This List" returnTo="[data-ask-list]">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" data-ask-list-panel>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-dmd font-semibold outline-none">Ask About This List</h2>
              <p className="text-dxs text-faint">{pluralize(total, "issue")}</p>
            </div>
            <button type="button" onClick={close} aria-label="Close" className={btn.icon}>
              <Icon name="x" size={15} />
            </button>
          </div>

          {subject && subject.total > ASK_LIST_MAX && (
            <p className="rounded-lg bg-banner-warning px-3 py-2 text-dsm text-warning" data-ask-limit>
              Only the first {ASK_LIST_MAX} of {subject.total} issues are sent.
            </p>
          )}

          {!view ? (
            loadError ? (
              <AnswerUnread error={loadError} onRetry={() => void load()} />
            ) : (
              <div role="status" aria-busy="true" className="space-y-2" data-ask-loading>
                <span className="sr-only">Reading the stored answer…</span>
                <Skeleton className="h-3 w-11/12" />
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            )
          ) : !ready && !answer ? (
            <AiOff reason={view.ai.reason} />
          ) : (
            <>
              {ready && (
                <AskForm
                  question={question}
                  onQuestion={setQuestion}
                  onAsk={() => void run(question)}
                  disabled={running || busy}
                  placeholder="Ask a question about this list…"
                  hint="Sends these issues and your question to the model you chose. Nothing changes."
                  autoFocus
                />
              )}
              {loadError && <AnswerUnread error={loadError} onRetry={() => void load()} />}
              <AskBody
                job={job}
                runError={runError}
                answer={answer}
                onRetry={retry}
                onCancel={() => void cancel()}
                onRunAgain={() => answer && void run(answer.question)}
                onDismiss={() => void dismiss().then((q) => q !== null && setQuestion(q))}
                onOpenIssue={openReference}
                onOpenTask={openSavedTask}
              />
            </>
          )}
        </div>
      </SidePanel>
    </>
  );
}
