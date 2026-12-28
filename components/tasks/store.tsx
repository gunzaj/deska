"use client";

import { problemText } from "@/lib/client/problem";
import { fetchPreloaded } from "@/lib/client/preload";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isUnauthorized } from "@/lib/client/session";
import { usePoll } from "@/lib/client/poll";
import { mergeServerTask, optimisticFields, takeBack, type Flight } from "@/lib/client/task-optimistic";
import type { CreateTaskInput, MeetingRef, PatchTaskInput, Task, TaskLabel, TaskProject, TaskSection } from "@/lib/tasks/model";
import { Dialog } from "../ui/dialog";
import { useToast } from "../ui/toast";
import { btn } from "../ui/popover";

/** What quick add opens with: the issue it came from, the view's project or date (§12.4). */
export type ComposePrefill = { /** The line to start from: text dropped on Inbox (DESIGN-PASS-2 §6). */ text?: string; links?: number[]; meetings?: MeetingRef[]; projectId?: string | null; sectionId?: string | null; dueDate?: string | null; dueTime?: string | null; parentId?: string | null };

export type CreateInput = Partial<CreateTaskInput> & { title: string };

/**
 * Browser-side task state. Loads every task the viewer can see once, keeps it
 * fresh while the tab is visible (so tasks assigned by a colleague appear),
 * and applies edits optimistically, rolling back if the server refuses.
 */
type TasksCtx = {
  tasks: Task[];
  projects: TaskProject[];
  labels: TaskLabel[];
  sections: TaskSection[];
  loaded: boolean;
  /** The first load failed (nothing to show yet): the lists show an error state with Retry, not "Loading" forever. */
  loadError: string | null;
  error: string | null;
  clearError: () => void;
  /** `onError`: show the failure there instead of in the banner (quick add covers it). */
  create: (input: CreateInput, onError?: (message: string) => void) => Promise<Task | null>;
  update: (id: string, patch: PatchTaskInput) => Promise<{ task: Task; descriptionHtml: string } | null>;
  /** Complete or reopen; asks first when completing a parent with open sub-tasks (§12.1). */
  toggleComplete: (task: Task) => void;
  remove: (id: string) => Promise<boolean>;
  reload: () => Promise<void>;
  /** `onError`: show the failure there instead of in the banner (dialogs). */
  createProject: (name: string, color: string, onError?: (message: string) => void) => Promise<TaskProject | null>;
  updateProject: (id: string, patch: Partial<Omit<TaskProject, "id">>, onError?: (message: string) => void) => Promise<boolean>;
  createSection: (projectId: string, name: string, onError?: (message: string) => void) => Promise<TaskSection | null>;
  updateSection: (id: string, patch: Partial<Pick<TaskSection, "name" | "position" | "collapsed">>, onError?: (message: string) => void) => Promise<boolean>;
  /** Its tasks stay in the project, without a section. */
  deleteSection: (id: string) => Promise<boolean>;
  createLabel: (name: string, color: string, onError?: (message: string) => void) => Promise<TaskLabel | null>;
  updateLabel: (id: string, patch: Partial<Omit<TaskLabel, "id">>, onError?: (message: string) => void) => Promise<boolean>;
  deleteLabel: (id: string) => Promise<boolean>;
  /**
   * Both are stable; the compose dialog's own state is in `useComposeState` so opening it re-renders no task list.
   * With no prefill it starts from what the page on screen says a new task there has (`useComposeDefaults`).
   */
  openCompose: (prefill?: ComposePrefill) => void;
  closeCompose: () => void;
  /** Where the page keeps what a new task made on it starts with. Read by `openCompose`, written by `useComposeDefaults`. */
  composeDefaults: { current: ComposePrefill | null };
};

/** The compose dialog's state: only the dialog reads it (v5 3.10). */
type ComposeState = { composeOpen: boolean; composePrefill: ComposePrefill };

/** Narrow slice for memoized TaskRow: changes only when labels change, not on every task edit. */
type TaskRowDeps = {
  toggleComplete: (task: Task) => void;
  labelsById: Map<string, TaskLabel>;
};

const Ctx = createContext<TasksCtx | null>(null);
const ComposeContext = createContext<ComposeState | null>(null);
const TaskRowContext = createContext<TaskRowDeps | null>(null);

export function useComposeState(): ComposeState {
  const c = useContext(ComposeContext);
  if (!c) throw new Error("useComposeState outside TasksProvider");
  return c;
}

export function useTaskRowDeps(): TaskRowDeps {
  const c = useContext(TaskRowContext);
  if (!c) throw new Error("useTaskRowDeps outside TasksProvider");
  return c;
}

export function useTasks(): TasksCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useTasks outside TasksProvider");
  return c;
}

/**
 * What a new task made on this page starts with (its project, today's date).
 * Quick Add opened with no prefill of its own reads it: the New button, `Q` and ⌘N.
 */
export function useComposeDefaults(prefill: ComposePrefill): void {
  const { composeDefaults } = useTasks();
  const key = JSON.stringify(prefill);
  useEffect(() => {
    const mine = JSON.parse(key) as ComposePrefill;
    composeDefaults.current = mine;
    return () => {
      if (composeDefaults.current === mine) composeDefaults.current = null;
    };
  }, [key, composeDefaults]);
}

const REFRESH_MS = 60_000;
/** Channel the quick-add window uses to tell the main window a task was saved. */
export const TASKS_CHANGED = "deska:tasks-changed";

async function errorOf(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error ?? `HTTP ${res.status}`;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/**
 * Let a small save outlive the page: text autosaved as the window closes or
 * reloads still reaches the server. The browser caps what such requests may
 * carry in total (64 KB), so a long description goes out the normal way.
 */
const keepSmall = (init: RequestInit): RequestInit => (typeof init.body === "string" && init.body.length <= 8_000 ? { ...init, keepalive: true } : init);

export function TasksProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<TaskProject[]>([]);
  const [labels, setLabels] = useState<TaskLabel[]>([]);
  const [sections, setSections] = useState<TaskSection[]>([]);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composePrefill, setComposePrefill] = useState<ComposePrefill>({});
  const [confirmParent, setConfirmParent] = useState<{ task: Task; open: number } | null>(null);
  const { toast, retract } = useToast();
  const lastLoad = useRef(0);
  // Latest committed list, so callbacks stay stable and never act on a stale closure.
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  // Edits in flight: a reload that lands meanwhile must not overwrite them, so
  // it is dropped and repeated once the last edit settles.
  const pending = useRef(0);
  const stale = useRef(false);
  // Each load gets a number; only the newest may apply. An edit bumps it too,
  // since a load sent before the edit reached the server may predate it.
  const loadSeq = useRef(0);
  const loading = useRef(false);

  const reload = useCallback(async () => {
    // Read while an edit is on its way, the list may predate it and land after
    // it settled, putting the old value back: settle() reads it instead.
    if (pending.current > 0) {
      stale.current = true;
      return;
    }
    const seq = ++loadSeq.current;
    loading.current = true;
    try {
      const res = await fetchPreloaded("/api/tasks", { cache: "no-store" });
      if (isUnauthorized(res)) return;
      if (!res.ok) throw new Error(await errorOf(res));
      const body = (await res.json()) as { tasks: Task[]; projects: TaskProject[]; labels: TaskLabel[]; sections: TaskSection[] };
      if (seq !== loadSeq.current) return;
      lastLoad.current = Date.now();
      setTasks(body.tasks);
      setProjects(body.projects);
      setLabels(body.labels);
      setSections(body.sections ?? []);
      setLoaded(true);
      loadedRef.current = true;
      setLoadError(null);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      const message = problemText(e);
      // Before anything loaded, the list itself shows the failure; after that, a
      // failed refresh keeps the tasks on screen and reports it in the banner.
      if (loadedRef.current) setError(`Could not load tasks: ${message}`);
      else setLoadError(message);
    } finally {
      if (seq === loadSeq.current) loading.current = false;
    }
  }, []);

  usePoll(reload, { every: 15_000, minGap: REFRESH_MS, lastRun: lastLoad });

  // The floating quick-add window is another window with its own page: it says
  // so when it saves, instead of leaving this one to find the task on the poll.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(TASKS_CHANGED);
    ch.onmessage = () => void reload();
    return () => ch.close();
  }, [reload]);

  const settle = useCallback(() => {
    pending.current--;
    if (pending.current === 0 && stale.current) {
      stale.current = false;
      void reload();
    }
  }, [reload]);

  /**
   * Run a request that changes task data; reports failures in the error
   * banner, or to `onError` when given (a dialog shows its own). A 409 goes to
   * `onConflict` instead, when given (S9).
   */
  const send = useCallback(
    async <T,>(url: string, init: RequestInit, what: string, onConflict?: (body: unknown) => void, onError?: (message: string) => void): Promise<T | null> => {
      pending.current++;
      if (loading.current) {
        // Drop the load already on its way; settle() reloads after this edit.
        loadSeq.current++;
        loading.current = false;
        stale.current = true;
      }
      try {
        const res = await fetch(url, init);
        if (isUnauthorized(res)) return null;
        if (res.status === 409 && onConflict) {
          onConflict(await res.json().catch(() => null));
          return null;
        }
        if (!res.ok) throw new Error(await errorOf(res));
        return (await res.json()) as T;
      } catch (e) {
        // A dialog that shows the failure itself passes `onError`: the banner sits behind it.
        const message = problemText(e);
        if (onError) onError(message);
        else setError(`Could not ${what}: ${message}`);
        return null;
      } finally {
        settle();
      }
    },
    [settle],
  );

  /**
   * Put the server's copy of a task in the list, unless a newer write already
   * landed. Only a create or a restore may add a task that isn't there: a late
   * answer for one that was deleted meanwhile must not bring it back (T-15).
   */
  const replace = useCallback(
    (task: Task, insert = false) => setTasks((prev) => mergeServerTask(prev, task, insert)),
    [],
  );

  /** Merge fields into tasks by ID; later optimistic edits to other fields survive. */
  const patchLocal = useCallback((changes: Map<string, Partial<Task>>) => {
    if (changes.size) setTasks((prev) => prev.map((t) => (changes.has(t.id) ? { ...t, ...changes.get(t.id) } : t)));
  }, []);

  // A task write can create labels on the fly (`+label`); pick them up.
  const refreshLabels = useCallback(
    (names: string[] | undefined) => {
      if (names?.length) void reload();
    },
    [reload],
  );

  const create = useCallback(
    async (input: CreateInput, onError?: (message: string) => void) => {
      const body = await send<{ task: Task }>("/api/tasks", json("POST", input), "create task", undefined, onError);
      if (!body) return null;
      replace(body.task, true);
      refreshLabels(input.labels);
      return body.task;
    },
    [send, replace, refreshLabels],
  );

  // PATCHes to one task go out one at a time (S9). Each carries the task's
  // updatedAt the edit was based on; when an earlier edit from this tab moved
  // it on, a different edit is rebased onto the new version, since our own
  // change is not a conflict. An identical edit (a double-click) is not, so
  // the server refuses the second one with 409.
  const queues = useRef(new Map<string, Promise<unknown>>());
  // Optimistic edits not answered yet, oldest first: a failed one is taken back past the later ones.
  const flights = useRef<Flight[]>([]);
  const applied = useRef(new Map<string, { from: string; to: string; patch: string }[]>());

  const update = useCallback(
    async (id: string, patch: PatchTaskInput) => {
      const before = tasksRef.current.find((t) => t.id === id);
      const basedOn = before?.updatedAt;
      // Only the fields this patch touches are applied and rolled back, so two
      // quick edits (e.g. clearing date and time) don't undo each other.
      const optimistic = new Map<string, Partial<Task>>();
      const rollback: Flight = new Map();
      const recurs = Boolean(patch.completed && before?.recurrence && !patch.endRecurrence);
      if (before) {
        const o = optimisticFields(before, patch, labelsRef.current);
        // A recurring task doesn't close: the server moves its date instead (§12.5).
        if (patch.completed !== undefined && !recurs) o.completedAt = patch.completed ? new Date().toISOString() : null;
        optimistic.set(id, o);
        rollback.set(id, Object.fromEntries(Object.keys(o).map((k) => [k, before[k as keyof Task]])) as Partial<Task>);
        if (patch.cascade && patch.completed) {
          const now = new Date().toISOString();
          for (const c of tasksRef.current) {
            if (c.parentId !== id || c.completedAt) continue;
            optimistic.set(c.id, { completedAt: now });
            rollback.set(c.id, { completedAt: null });
          }
        }
        patchLocal(optimistic);
        flights.current.push(rollback);
      }
      const patchKey = JSON.stringify(patch);
      const run = async () => {
        let expected = basedOn;
        for (const step of applied.current.get(id) ?? []) if (expected === step.from && step.patch !== patchKey) expected = step.to;
        let conflict: { task: Task } | null = null;
        const res = await send<{ task: Task; descriptionHtml: string }>(
          `/api/tasks/${id}`,
          keepSmall(json("PATCH", expected ? { ...patch, expectedUpdatedAt: expected } : patch)),
          "save task",
          (b) => (conflict = (b as { current?: { task: Task } } | null)?.current ?? null),
        );
        if (res && expected) applied.current.set(id, [...(applied.current.get(id) ?? []).slice(-9), { from: expected, to: res.task.updatedAt, patch: patchKey }]);
        return { res, conflict: conflict as { task: Task } | null };
      };
      const queued = (queues.current.get(id) ?? Promise.resolve()).then(run, run);
      queues.current.set(id, queued);
      const { res: body, conflict } = await queued;
      if (queues.current.get(id) === queued) queues.current.delete(id);
      if (!body) patchLocal(takeBack(flights.current, rollback));
      flights.current = flights.current.filter((f) => f !== rollback);
      if (!body) {
        if (conflict) {
          // Changed in another tab or by someone else: show their version. A
          // repeat of this tab's own last edit (a double-click) is not news.
          const repeat = (applied.current.get(id) ?? []).some((st) => st.from === basedOn && st.patch === patchKey);
          // Overwrite only the fields this edit touched: other optimistic
          // edits the user has since made must survive.
          const changed = optimistic.get(id);
          const server = conflict!.task as unknown as Record<string, unknown>;
          setTasks((prev) =>
            prev.map((t) => {
              if (t.id !== id) return t;
              if (!changed) return conflict!.task;
              const merged = { ...t } as unknown as Record<string, unknown>;
              for (const k of Object.keys(changed)) merged[k] = server[k];
              return merged as unknown as typeof t;
            }),
          );
          if (!repeat) toast({ message: "Task changed elsewhere. Showing the latest version." });
          void reload();
        }
        return null;
      }
      // Another edit of this task is queued behind this one: its answer carries
      // this edit too, and applying this one now would show the older state.
      // A reopened task the store didn't hold (an old completion) joins the list.
      if (queues.current.get(id) === undefined) replace(body.task, !before && patch.completed === false);
      // Completing a recurring task also reopens its sub-tasks on the server.
      if (recurs) void reload();
      else refreshLabels(patch.labels);
      return body;
    },
    [send, replace, patchLocal, refreshLabels, reload, toast],
  );

  /**
   * Complete a task and offer Undo (U1). A recurring task's undo puts the
   * date back and drops the logged occurrence; a cascade's undo reopens the
   * sub-tasks it closed.
   */
  const complete = useCallback(
    async (task: Task, cascade?: boolean) => {
      const closedChildren = cascade ? tasksRef.current.filter((t) => t.parentId === task.id && !t.completedAt).map((t) => t.id) : [];
      // Completing a recurring task reopens its done sub-tasks for the next
      // occurrence; Undo must close them again.
      const reopenedChildren = task.recurrence && task.dueDate ? tasksRef.current.filter((t) => t.parentId === task.id && t.completedAt).map((t) => t.id) : [];
      const recurring = Boolean(task.recurrence && task.dueDate);
      const patch = cascade === undefined ? { completed: true } : { completed: true, cascade };
      if (!recurring) {
        // A plain task is done on the click (DESIGN-PASS-2 §8.2): the list
        // changes, the save starts and Undo is offered, all at once. Undo waits
        // for that save; if the save fails, the offer is taken back.
        let saving: ReturnType<typeof update> | null = null;
        const offered = toast({
          message: `Completed “${task.title}”`,
          action: {
            label: "Undo",
            name: "Complete Task",
            // A plain task can be completed again; a cascade asked a question.
            ...(cascade === undefined ? { redo: () => void update(task.id, { completed: true }) } : {}),
            run: async () => {
              await saving;
              await update(task.id, { completed: false });
              for (const id of closedChildren) await update(id, { completed: false });
            },
          },
        });
        saving = update(task.id, patch);
        if (!(await saving)) retract(offered);
        return;
      }
      // A repeating task moves on, and only the server knows to which date.
      const res = await update(task.id, patch);
      if (!res) return;
      // An occurrence another tab had already logged didn't move: nothing to undo.
      if (res.task.dueDate === task.dueDate) return;
      toast({
        message: `Completed “${task.title}”, next on ${res.task.dueDate}`,
        action: {
          label: "Undo",
          name: "Complete Task",
          run: async () => {
            if (await update(task.id, { undoOccurrence: task.dueDate! })) for (const id of reopenedChildren) await update(id, { completed: true });
            for (const id of closedChildren) await update(id, { completed: false });
          },
        },
      });
    },
    [update, toast, retract],
  );

  const toggleComplete = useCallback(
    (task: Task) => {
      if (task.completedAt) {
        void update(task.id, { completed: false });
        return;
      }
      const open = tasksRef.current.filter((t) => t.parentId === task.id && !t.completedAt).length;
      if (open > 0) setConfirmParent({ task, open });
      else void complete(task);
    },
    [update, complete],
  );

  /** Undo a delete (U1): the server brings back the task with its links, labels and sub-tasks. */
  const restore = useCallback(
    async (id: string) => {
      const body = await send<{ task: Task }>(`/api/tasks/${id}/restore`, { method: "POST" }, "restore task");
      if (!body) return false;
      replace(body.task, true);
      // Sub-tasks, placements and labels come back too: reload the lot.
      void reload();
      return true;
    },
    [send, replace, reload],
  );

  const remove = useCallback(
    async (id: string) => {
      const gone = tasksRef.current.filter((t) => t.id === id || t.parentId === id);
      const title = gone.find((t) => t.id === id)?.title ?? "task";
      setTasks((prev) => prev.filter((t) => t.id !== id && t.parentId !== id));
      const ok = await send<{ ok: true }>(`/api/tasks/${id}`, { method: "DELETE" }, "delete task");
      // Put back only what was removed, keeping anything that changed meanwhile.
      if (!ok) setTasks((prev) => [...prev, ...gone.filter((g) => !prev.some((t) => t.id === g.id))]);
      else toast({ message: `Deleted “${title}”`, action: { label: "Undo", name: "Delete Task", run: () => void restore(id) } });
      return Boolean(ok);
    },
    [send, toast, restore],
  );

  const createProject = useCallback(
    async (name: string, color: string, onError?: (message: string) => void) => {
      const p = await send<TaskProject>("/api/task-projects", json("POST", { name, color }), "create project", undefined, onError);
      if (p) setProjects((prev) => [...prev, p]);
      return p;
    },
    [send],
  );

  const updateProject = useCallback(
    async (id: string, patch: Partial<Omit<TaskProject, "id">>, onError?: (message: string) => void) => {
      const p = await send<TaskProject>(`/api/task-projects/${id}`, json("PATCH", patch), "update project", undefined, onError);
      if (p) setProjects((prev) => prev.map((x) => (x.id === id ? p : x)).sort((a, b) => a.position - b.position));
      return Boolean(p);
    },
    [send],
  );

  const createSection = useCallback(
    async (projectId: string, name: string, onError?: (message: string) => void) => {
      const s = await send<TaskSection>("/api/task-sections", json("POST", { projectId, name }), "create section", undefined, onError);
      if (s) setSections((prev) => [...prev, s].sort((a, b) => a.position - b.position));
      return s;
    },
    [send],
  );

  const updateSection = useCallback(
    async (id: string, patch: Partial<Pick<TaskSection, "name" | "position" | "collapsed">>, onError?: (message: string) => void) => {
      // Collapsing and reordering show at once; the server's copy replaces it.
      const before = sectionsRef.current.find((x) => x.id === id);
      setSections((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)).sort((a, b) => a.position - b.position));
      const s = await send<TaskSection>(`/api/task-sections/${id}`, json("PATCH", patch), "update section", undefined, onError);
      if (s) setSections((prev) => prev.map((x) => (x.id === id ? s : x)).sort((a, b) => a.position - b.position));
      else if (before) setSections((prev) => prev.map((x) => (x.id === id ? before : x)).sort((a, b) => a.position - b.position));
      return Boolean(s);
    },
    [send],
  );

  const deleteSection = useCallback(
    async (id: string) => {
      const ok = await send<{ ok: true }>(`/api/task-sections/${id}`, { method: "DELETE" }, "delete section");
      if (ok) {
        setSections((prev) => prev.filter((x) => x.id !== id));
        setTasks((prev) => prev.map((t) => (t.sectionId === id ? { ...t, sectionId: null } : t)));
      }
      return Boolean(ok);
    },
    [send],
  );

  const createLabel = useCallback(
    async (name: string, color: string, onError?: (message: string) => void) => {
      const l = await send<TaskLabel>("/api/task-labels", json("POST", { name, color }), "create label", undefined, onError);
      if (l) setLabels((prev) => [...prev, l].sort((a, b) => a.name.localeCompare(b.name)));
      return l;
    },
    [send],
  );

  const updateLabel = useCallback(
    async (id: string, patch: Partial<Omit<TaskLabel, "id">>, onError?: (message: string) => void) => {
      const l = await send<TaskLabel>(`/api/task-labels/${id}`, json("PATCH", patch), "update label", undefined, onError);
      if (l) setLabels((prev) => prev.map((x) => (x.id === id ? l : x)).sort((a, b) => a.name.localeCompare(b.name)));
      return Boolean(l);
    },
    [send],
  );

  const deleteLabel = useCallback(
    async (id: string) => {
      const ok = await send<{ ok: true }>(`/api/task-labels/${id}`, { method: "DELETE" }, "delete label");
      if (ok) {
        setLabels((prev) => prev.filter((x) => x.id !== id));
        setTasks((prev) => prev.map((t) => (t.labels.includes(id) ? { ...t, labels: t.labels.filter((x) => x !== id) } : t)));
      }
      return Boolean(ok);
    },
    [send],
  );

  const composeDefaults = useRef<ComposePrefill | null>(null);
  const composeOpenRef = useRef(composeOpen);
  composeOpenRef.current = composeOpen;
  const openCompose = useCallback((prefill?: ComposePrefill) => {
    // ⌘N while Quick Add is open: the form on screen, and what is typed in it, stays.
    if (composeOpenRef.current && !prefill) return;
    setComposePrefill(prefill ?? composeDefaults.current ?? {});
    setComposeOpen(true);
  }, []);
  const closeCompose = useCallback(() => setComposeOpen(false), []);
  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<TasksCtx>(
    () => ({
      tasks,
      projects,
      labels,
      sections,
      loaded,
      loadError,
      error,
      clearError,
      create,
      update,
      toggleComplete,
      remove,
      reload,
      createProject,
      updateProject,
      createSection,
      updateSection,
      deleteSection,
      createLabel,
      updateLabel,
      deleteLabel,
      openCompose,
      closeCompose,
      composeDefaults,
    }),
    [tasks, projects, labels, sections, loaded, loadError, error, clearError, create, update, toggleComplete, remove, reload, createProject, updateProject, createSection, updateSection, deleteSection, createLabel, updateLabel, deleteLabel, openCompose, closeCompose],
  );
  const composeValue = useMemo<ComposeState>(() => ({ composeOpen, composePrefill }), [composeOpen, composePrefill]);
  const rowDeps = useMemo<TaskRowDeps>(
    () => ({ toggleComplete, labelsById: new Map(labels.map((l) => [l.id, l])) }),
    [toggleComplete, labels],
  );

  const finish = (cascade: boolean) => {
    if (confirmParent) void complete(confirmParent.task, cascade);
    setConfirmParent(null);
  };

  return (
    <Ctx.Provider value={value}>
      <TaskRowContext.Provider value={rowDeps}>
      <ComposeContext.Provider value={composeValue}>
      {children}
      <Dialog open={confirmParent != null} onClose={() => setConfirmParent(null)} label="Complete Task" width={420}>
        <div className="p-4">
          <p className="text-dmd font-semibold">Complete its sub-tasks too?</p>
          <p className="mt-1 text-muted">
            “{confirmParent?.task.title}” has {confirmParent?.open} open sub-task{confirmParent?.open === 1 ? "" : "s"}.
          </p>
          <div className="mt-4 flex justify-end gap-1.5">
            <button type="button" onClick={() => finish(false)} className={btn.outline}>
              Only This Task
            </button>
            <button type="button" autoFocus onClick={() => finish(true)} className={btn.primary}>
              Complete All
            </button>
          </div>
        </div>
      </Dialog>
      </ComposeContext.Provider>
      </TaskRowContext.Provider>
    </Ctx.Provider>
  );
}
