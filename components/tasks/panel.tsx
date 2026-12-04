"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatDate, longAgo } from "@/lib/client/format";
import { labelNameOf } from "@/lib/client/task-optimistic";
import type { Task } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { EmptyHint } from "../props";
import { Dialog } from "../ui/dialog";
import { ErrorBoundary, PanelError } from "../ui/error-boundary";
import { btn } from "../ui/popover";
import { Skeleton } from "../ui/skeleton";
import { DueChip, DueInput, PriorityPicker, TaskCheck, TaskErrorBanner } from "./bits";
import { TaskComments } from "./comments";
import { AddLinkButton, LinkChip } from "./links";
import { AddMeetingButton, MeetingChip } from "../calendar/meeting-links";
import { meetingKey, meetingRefs } from "@/lib/calendar/meeting-link";
import { RemindersEditor } from "./schedule";
import { useToday } from "./notifications";
import { LabelPicker, ProjectPicker } from "./organize";
import { SectionPicker } from "./sections";
import { closeTask, openTask, TASK_PARAM } from "./open-task";
import { useTasks } from "./store";
import { usePanelFocus } from "../app/panel-focus";
import { usePresence } from "../ui/presence";
import { useAutosave, type AutosaveState } from "@/lib/client/autosave";
import { getTaskDraft, setTaskDraft, settleTaskDraft } from "@/lib/client/task-drafts";
import { useTasksOnly } from "../app/tasks-only";

/**
 * Side panel for `?task=<id>`, over the right of the content like the issue
 * panel, and like it sliding out after it closes: a still copy, the task's
 * own panel already unmounted, so its text is on its way to the server.
 */
export function TaskPeek() {
  const params = useSearchParams();
  const id = params.get(TASK_PARAM);
  const panel = useRef<HTMLElement>(null);
  const shown = useRef(id);
  shown.current = id;
  const { mounted, closing } = usePresence(!!id, "--dur-2", panel);
  usePanelFocus(panel, !!id, () => (shown.current ? `[data-task-row="${shown.current}"]` : null));

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (document.querySelector('[role="dialog"]')) return;
      closeTask();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id]);

  if (!mounted) return null;
  return (
    <aside
      ref={panel}
      role={closing ? undefined : "complementary"}
      data-side-panel={closing ? undefined : ""}
      data-closing={closing ? "" : undefined}
      aria-label={closing ? undefined : "Task"}
      aria-hidden={closing || undefined}
      inert={closing}
      // A panel on its way out sits under the one coming in (task → issue, issue → task).
      className={`${closing ? "anim-slide-out pointer-events-none z-[29]" : "anim-slide z-30"} fixed inset-0 flex flex-col bg-surface md:bottom-3 md:top-[calc(0.75rem+var(--tab-strip-h,0px))] md:left-auto md:right-3 md:w-[min(40rem,calc(100vw-260px))] md:rounded-xl md:border md:border-line md:shadow-modal md:before:pointer-events-none md:before:absolute md:before:inset-y-0 md:before:-left-4 md:before:w-4 md:before:bg-gradient-to-l md:before:from-black/20 md:before:to-transparent md:before:content-['']`}
    >
      {/* A broken task shows a message in the panel; the list behind it keeps working. */}
      {id && (
        <ErrorBoundary key={id} fallback={(retry) => <PanelError onRetry={retry} onClose={closeTask} />}>
          <TaskPanel id={id} />
        </ErrorBoundary>
      )}
    </aside>
  );
}

const SAVE_HINT: Record<AutosaveState, string> = {
  idle: "Saves as you type",
  pending: "Saving…",
  saving: "Saving…",
  saved: "Saved",
  failed: "Not saved",
};

function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <dt className="w-[5.5rem] shrink-0 text-dsm text-faint">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-dsm">{children}</dd>
    </div>
  );
}

function TaskPanel({ id }: { id: string }) {
  const { tasks, update, remove } = useTasks();
  // The store holds the newest 200 completed tasks; an older one (opened from
  // Completed) is read from the server instead (T-5).
  const [fetched, setFetched] = useState<Task | null>(null);
  const task = tasks.find((t) => t.id === id) ?? (fetched?.id === id ? fetched : null);
  // Rendered description, tagged with the text it was rendered from: a stale
  // render (a colleague edited it, or an edit is still saving) isn't shown.
  const [rendered, setRendered] = useState<{ from: string; html: string } | null>(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const description = task?.description;
  const latest = useRef({ description, rendered });
  latest.current = { description, rendered };

  // The list has the fields; the rendered description comes from the server.
  useEffect(() => {
    if (description !== undefined && latest.current.rendered?.from === description) return;
    const ctrl = new AbortController();
    fetch(`/api/tasks/${id}`, { cache: "no-store", signal: ctrl.signal })
      .then(async (res) => {
        if (res.status === 404) return setMissing(true);
        if (!res.ok) return setFailed(true);
        const body = (await res.json()) as { task: Task; descriptionHtml: string };
        setFetched(body.task);
        // A save may have rendered the current text while this was on its way.
        setRendered((prev) => (prev && prev.from === latest.current.description ? prev : { from: body.task.description, html: body.descriptionHtml }));
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [id, description]);

  if (!task) {
    return (
      <>
        <PanelTop />
        {missing ? (
          <EmptyHint icon="alert" title="Task not found" hint="It was deleted." />
        ) : failed ? (
          <EmptyHint icon="alert" title="Could not load the task" hint="Check the connection and open it again." />
        ) : (
          <div role="status" aria-busy="true" className="space-y-3 p-5">
            <span className="sr-only">Loading task…</span>
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-2.5 w-1/3" />
            <Skeleton className="mt-4 h-3 w-full" />
            <Skeleton className="h-3 w-5/6" />
          </div>
        )}
      </>
    );
  }
  const html = rendered?.from === task.description ? rendered.html : null;
  // A task the store doesn't hold has no optimistic copy: show the server's answer.
  const save: typeof update = async (tid, patch) => {
    const res = await update(tid, patch);
    if (res && !tasks.some((t) => t.id === tid)) setFetched(res.task);
    return res;
  };
  return <TaskBody task={task} html={html} setRendered={setRendered} update={save} remove={remove} />;
}

function PanelHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-line px-3">
      <Icon name="check" size={14} className="text-faint" />
      <span className="flex-1 text-dsm font-medium text-muted">Task</span>
      {children}
      <button type="button" onClick={closeTask} className={btn.icon} aria-label="Close task" title="Close (Esc)">
        <Icon name="x" size={15} />
      </button>
    </header>
  );
}

/** Header plus the store's error banner, so a failed save shows on any page. */
function PanelTop({ children }: { children?: ReactNode }) {
  return (
    <>
      <PanelHeader>{children}</PanelHeader>
      <TaskErrorBanner />
    </>
  );
}

function TaskBody({
  task,
  html,
  setRendered,
  update,
  remove,
}: {
  task: Task;
  html: string | null;
  setRendered: (r: { from: string; html: string }) => void;
  update: ReturnType<typeof useTasks>["update"];
  remove: ReturnType<typeof useTasks>["remove"];
}) {
  // What is typed wins over the task while it is unsaved: a draft is text a
  // save hasn't confirmed yet (the panel closed mid-save, or the save failed).
  const [title, setTitle] = useState(() => getTaskDraft(task.id, "title") ?? task.title);
  const [desc, setDesc] = useState(() => getTaskDraft(task.id, "description") ?? task.description);
  const [editingDesc, setEditingDesc] = useState(() => desc !== task.description);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleEl = useRef<HTMLTextAreaElement>(null);
  const descEl = useRef<HTMLTextAreaElement>(null);
  const { tasks, labels, sections, toggleComplete } = useTasks();
  const { today, now, tz } = useToday();
  const tasksOnly = useTasksOnly();
  const parent = task.parentId ? tasks.find((t) => t.id === task.parentId) : null;
  const myLabels = task.labels.map((id) => labelNameOf(id, labels)).filter((n): n is string => Boolean(n));
  const done = Boolean(task.completedAt);

  // Title and description save themselves: when typing pauses, when the field
  // loses focus, and when the panel closes or shows another task.
  const titleSave = useAutosave(async (t) => {
    if (!(await update(task.id, { title: t }))) return false;
    settleTaskDraft(task.id, "title", t);
    return true;
  });
  const descSave = useAutosave(async (text) => {
    const r = await update(task.id, { description: text });
    if (!r) return false;
    settleTaskDraft(task.id, "description", text);
    setRendered({ from: r.task.description, html: r.descriptionHtml });
    return true;
  });

  // A draft found on opening still has to reach the server.
  useEffect(() => {
    if (title.trim() && title.trim() !== task.title) titleSave.change(title.trim());
    if (desc !== task.description) descSave.change(desc);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the task this panel opened with
  }, []);

  // A change from elsewhere shows up unless this field holds unsaved text.
  useEffect(() => {
    if (document.activeElement !== titleEl.current && titleSave.pending() === undefined) setTitle(task.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.title]);
  useEffect(() => {
    if (!editingDesc) setDesc(task.description);
  }, [task.description, editingDesc]);

  const typeTitle = (raw: string) => {
    const text = raw.replace(/\n/g, " ");
    setTitle(text);
    const t = text.trim();
    // A task needs a title: an empty one is not saved.
    if (!t || t === task.title) {
      titleSave.drop();
      setTaskDraft(task.id, "title", null);
    } else {
      setTaskDraft(task.id, "title", t);
      titleSave.change(t);
    }
  };
  const leaveTitle = () => {
    if (titleSave.pending() === undefined) {
      // Nothing left to send; while a save is on its way the typed text stays.
      if (titleSave.state() !== "saving") setTitle(task.title);
      return;
    }
    setTitle(title.trim());
    void titleSave.flush();
  };
  const typeDesc = (text: string) => {
    setDesc(text);
    if (text === task.description) {
      descSave.drop();
      setTaskDraft(task.id, "description", null);
    } else {
      setTaskDraft(task.id, "description", text);
      descSave.change(text);
    }
  };
  /** Save and show the rendered text. The editor stays open if the save failed, or if it has the focus again. */
  const closeDesc = async () => {
    if ((await descSave.flush()) && document.activeElement !== descEl.current) setEditingDesc(false);
  };

  return (
    <>
      <PanelTop>
        {task.recurrence && !done && (
          <button type="button" onClick={() => void update(task.id, { completed: true, endRecurrence: true })} className={btn.ghost} title="Stop repeating and complete">
            <Icon name="check" size={13} /> Complete forever
          </button>
        )}
        <button type="button" onClick={() => setConfirmDelete(true)} className={btn.icon} aria-label="Delete task" title="Delete task">
          <Icon name="trash" size={14} />
        </button>
      </PanelTop>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {parent && (
          <button type="button" onClick={() => openTask(parent.id)} className="mb-2 flex max-w-full items-center gap-1 pl-[30px] text-dsm text-muted hover:text-fg" title="Open parent task">
            <span className="truncate">{parent.title}</span>
            <Icon name="chevronRight" size={12} className="shrink-0 text-faint" />
          </button>
        )}
        <div className="contents">
          <div className="flex items-start gap-3">
            <span className="pt-1.5">
              <TaskCheck done={done} priority={task.priority} title={task.title} onToggle={() => toggleComplete(task)} />
            </span>
            <textarea
              ref={titleEl}
              aria-label="Title"
              value={title}
              rows={1}
              onChange={(e) => typeTitle(e.target.value)}
              onBlur={leaveTitle}
              onKeyDown={(e) => {
                if ((e.key === "Enter" && !e.nativeEvent.isComposing) || e.key === "Escape") {
                  e.preventDefault();
                  (e.target as HTMLTextAreaElement).blur();
                }
              }}
              className={`field-sizing-content min-w-0 flex-1 resize-none bg-transparent text-dlg font-semibold outline-none ${done ? "text-muted line-through" : ""}`}
            />
          </div>

          <div className="mt-3 pl-[30px]">
            {editingDesc ? (
              <div>
                <textarea
                  ref={descEl}
                  aria-label="Description"
                  autoFocus
                  value={desc}
                  onChange={(e) => typeDesc(e.target.value)}
                  // Switching to another app keeps the editor open; the text is saved either way.
                  onBlur={() => void (document.hasFocus() ? closeDesc() : descSave.flush())}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
                      e.preventDefault();
                      e.stopPropagation();
                      (e.target as HTMLTextAreaElement).blur();
                    }
                  }}
                  placeholder="Add context, links, acceptance notes… (markdown)"
                  className="min-h-32 w-full resize-y rounded-lg border border-line bg-surface p-2.5 font-mono text-dsm outline-none focus:border-[var(--focus)]"
                />
                <p className="mt-1.5 flex items-center gap-2 text-dxs text-faint">
                  <span>Markdown · Esc to close</span>
                  <span role="status" className={`ml-auto ${descSave.status === "failed" ? "text-critical" : ""}`}>
                    {SAVE_HINT[descSave.status]}
                  </span>
                </p>
              </div>
            ) : task.description ? (
              <button type="button" onClick={() => setEditingDesc(true)} className="block w-full rounded-lg text-left hover:bg-hover active:bg-active" aria-label="Edit description">
                {html != null ? (
                  <div className="gh-markdown px-1 py-1" dangerouslySetInnerHTML={{ __html: html }} />
                ) : (
                  <p className="whitespace-pre-wrap px-1 py-1 text-dmd">{task.description}</p>
                )}
              </button>
            ) : (
              <button type="button" onClick={() => setEditingDesc(true)} className="text-dsm text-faint hover:text-muted">
                Add description…
              </button>
            )}
          </div>

          <section className="mt-4 pl-[30px]" aria-label="Linked issues and meetings">
            {(task.links.length > 0 || task.meetings.length > 0) && (
              <div className="mb-1.5 space-y-1.5">
                {task.links.map((l) => (
                  <LinkChip key={l.nodeId} link={l} onRemove={() => void update(task.id, { links: task.links.filter((x) => x.nodeId !== l.nodeId).map((x) => x.number) })} />
                ))}
                {task.meetings.map((m) => (
                  <MeetingChip key={meetingKey(m)} meeting={m} onRemove={() => void update(task.id, { meetings: meetingRefs(task.meetings.filter((x) => meetingKey(x) !== meetingKey(m))) })} />
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1">
              {!tasksOnly && <AddLinkButton linked={task.links.map((l) => l.number)} onAdd={(n) => void update(task.id, { links: [...task.links.map((l) => l.number), n] })} />}
              <AddMeetingButton linked={task.meetings} onAdd={(m) => void update(task.id, { meetings: [...meetingRefs(task.meetings), m] })} />
            </div>
          </section>

          {!task.parentId && <SubTasks parent={task} />}

          <dl className="mt-5 space-y-0.5 border-t border-line pt-3">
            <Prop label="Due date">
              <DueInput
                value={{ date: task.dueDate, time: task.dueTime, recurrence: task.recurrence }}
                today={today}
                now={now}
                done={done}
                onChange={(p) =>
                  void update(task.id, {
                    ...(p.date !== undefined ? { dueDate: p.date } : {}),
                    ...(p.time !== undefined ? { dueTime: p.time } : {}),
                    ...(p.recurrence !== undefined ? { recurrence: p.recurrence } : {}),
                    // The viewer's zone goes with a time, and with a date on a task that has no zone yet.
                    ...(p.time != null || (p.date != null && !task.dueTz) ? { tz } : {}),
                  })
                }
              />
            </Prop>
            <Prop label="Reminders">
              <RemindersEditor task={task} tz={tz} onChange={(reminders) => void update(task.id, { reminders })} />
            </Prop>
            <Prop label="Priority">
              <PriorityPicker value={task.priority} onChange={(p) => void update(task.id, { priority: p })} />
            </Prop>
            {/* A sub-task lives under its parent; a project page lists only top-level tasks (T-8). */}
            {!task.parentId && (
              <Prop label="Project">
                <ProjectPicker value={task.projectId} onChange={(id) => void update(task.id, { projectId: id })} />
              </Prop>
            )}
            {task.projectId && !task.parentId && sections.some((s) => s.projectId === task.projectId) && (
              <Prop label="Section">
                <SectionPicker projectId={task.projectId} value={task.sectionId} onChange={(id) => void update(task.id, { sectionId: id })} />
              </Prop>
            )}
            <Prop label="Labels">
              <LabelPicker value={myLabels} onChange={(names) => void update(task.id, { labels: names })} />
            </Prop>
            <Prop label="Created">
              <span className="text-faint" title={task.createdAt}>
                {longAgo(task.createdAt)}
              </span>
            </Prop>
            {done && (
              <Prop label="Completed">
                <span>{formatDate(task.completedAt!)}</span>
              </Prop>
            )}
          </dl>
        </div>

        <TaskComments taskId={task.id} />
      </div>

      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} label="Delete task" width={400}>
        <div className="p-4">
          <p className="text-dmd font-semibold">Delete this task?</p>
          <p className="mt-1 text-muted">
            “{task.title}” will be removed.
          </p>
          <div className="mt-4 flex justify-end gap-1.5">
            <button type="button" onClick={() => setConfirmDelete(false)} className={btn.outline}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
                void remove(task.id).then((ok) => {
                  if (ok) closeTask();
                });
              }}
              className="inline-flex h-7 items-center rounded-md bg-[var(--prio-1)] px-2.5 text-dsm font-semibold text-white hover:opacity-90"
            >
              Delete
            </button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

/** One level of sub-tasks (§12.1): full tasks, listed and added inline. */
function SubTasks({ parent }: { parent: Task }) {
  const { tasks, create, toggleComplete } = useTasks();
  // A line typed but not entered comes back when the task is opened again.
  const [title, setTitleText] = useState(() => getTaskDraft(parent.id, "subtask") ?? "");
  const setTitle = (text: string) => {
    setTitleText(text);
    setTaskDraft(parent.id, "subtask", text);
  };
  const { today, now } = useToday();
  const subs = tasks
    .filter((t) => t.parentId === parent.id)
    .sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || a.createdAt.localeCompare(b.createdAt));
  const done = subs.filter((t) => t.completedAt).length;
  const add = async () => {
    const t = title.trim();
    if (!t) return;
    setTitle("");
    // Give the text back if it didn't save (unless something new was typed).
    if (!(await create({ title: t, parentId: parent.id })) && !getTaskDraft(parent.id, "subtask")) setTitle(t);
  };
  return (
    <section className="mt-4 pl-[30px]" aria-label="Sub-tasks">
      <h3 className="mb-1.5 flex items-center gap-2 text-dsm font-semibold text-muted">
        Sub-tasks
        {subs.length > 0 && (
          <span className="font-normal text-faint">
            {done}/{subs.length}
          </span>
        )}
      </h3>
      {subs.length > 0 && (
        <ul className="mb-1.5 divide-y divide-line-soft rounded-lg border border-line">
          {subs.map((t) => {
            const isDone = Boolean(t.completedAt);
            return (
              <li key={t.id} className="flex items-center gap-2.5 px-2.5 py-1.5">
                <TaskCheck done={isDone} priority={t.priority} title={t.title} onToggle={() => toggleComplete(t)} />
                <button type="button" onClick={() => openTask(t.id)} className={`min-w-0 flex-1 truncate text-left text-dsm ${isDone ? "text-faint line-through" : ""}`}>
                  {t.title}
                </button>
                {t.dueDate && <DueChip date={t.dueDate} time={t.dueTime} repeat={Boolean(t.recurrence)} today={today} now={now} done={isDone} />}
              </li>
            );
          })}
        </ul>
      )}
      <input
        aria-label="Add sub-task"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void add();
          }
        }}
        placeholder="+ Add sub-task"
        maxLength={500}
        className="h-8 w-full rounded-md bg-transparent px-1 text-dsm outline-none placeholder:text-faint focus:bg-field"
      />
    </section>
  );
}
