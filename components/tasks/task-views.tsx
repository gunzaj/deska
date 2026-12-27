"use client";

// "Save View" and "Edit View" on Tasks (item 12): a name and the task filters a saved view
// keeps — project (any, Inbox, or one), label, priority and due window. The view
// is stored locally; opening it renders the Tasks list with those filters.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PRIORITIES, type Priority } from "@/lib/tasks/model";
import { TASK_DUE_WINDOWS, TASK_VIEW_LIMITS, type TaskDueWindow, type TaskView, type TaskViewFilter } from "@/lib/tasks/views";
import { useAppViews } from "../app/provider";
import { Icon } from "../icons";
import { Dialog } from "../ui/dialog";
import { fieldClass } from "../ui/button";
import { btn } from "../ui/popover";
import { useToast } from "../ui/toast";
import { useTasks } from "./store";

const field = fieldClass("md", "w-full");

export const DUE_LABEL: Record<TaskDueWindow, string> = {
  any: "Any time",
  overdue: "Overdue",
  today: "Today",
  upcoming: "Next 14 days",
  none: "No date",
};

/** Save a new task view, or change `view`: its name and its filters. */
export function SaveTaskViewDialog({ open, onClose, view }: { open: boolean; onClose: () => void; view?: TaskView }) {
  return (
    <Dialog open={open} onClose={onClose} label={view ? "Edit View" : "Save View"} width={460}>
      {/* Mounted on open: each time it starts from the view as it is saved. */}
      {open && <TaskViewForm view={view} onClose={onClose} />}
    </Dialog>
  );
}

function TaskViewForm({ view, onClose }: { view?: TaskView; onClose: () => void }) {
  const { projects, labels } = useTasks();
  const { upsertTaskView } = useAppViews();
  const router = useRouter();
  const { toast } = useToast();
  const [name, setName] = useState(view?.name ?? "");
  const [project, setProject] = useState(view?.filter.projectId ?? "");
  const [label, setLabel] = useState(view?.filter.labelId ?? "");
  const [priority, setPriority] = useState(view?.filter.priority ? String(view.filter.priority) : "");
  const [due, setDue] = useState<TaskDueWindow>(view?.filter.due ?? "any");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A view may filter by something archived or deleted since: it stays the choice until another is made.
  const shownProjects = projects.filter((p) => !p.archived || p.id === project);
  const projectGone = project !== "" && project !== "none" && !projects.some((p) => p.id === project);
  const labelGone = label !== "" && !labels.some((l) => l.id === label);

  const save = async () => {
    const filter: TaskViewFilter = {
      ...(project ? { projectId: project } : {}),
      ...(label ? { labelId: label } : {}),
      ...(priority ? { priority: Number(priority) as Priority } : {}),
      ...(due !== "any" ? { due } : {}),
    };
    setBusy(true);
    setError(null);
    const saved = await upsertTaskView({ ...(view ? { id: view.id } : {}), name: name.trim(), filter });
    setBusy(false);
    if (!saved) {
      setError("Could not save the view.");
      return;
    }
    onClose();
    toast({ message: `Saved “${saved.name}”` });
    if (!view) router.push(`/tasks/views/${saved.id}`);
  };

  return (
    <form
      className="space-y-3 p-4"
      data-save-task-view
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && name.trim()) void save();
      }}
    >
      <p className="text-dmd font-semibold">{view ? "Edit View" : "Save View"}</p>
      <p className="text-dxs text-faint">{view ? "Your tasks don't change; only what this view shows." : "Keep the task filters you use most in the Tasks section of the sidebar."}</p>
      {error && (
        <p role="alert" className="text-dsm font-medium text-critical">
          {error}
        </p>
      )}
      <label className="block text-dsm font-medium">
        View name
        <input
          autoFocus
          aria-label="View name"
          value={name}
          maxLength={TASK_VIEW_LIMITS.name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          className={`mt-1 ${field}`}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-dsm font-medium">
          Project
          <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)} className={`mt-1 ${field}`}>
            <option value="">Any project</option>
            <option value="none">Inbox (no project)</option>
            {shownProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.archived ? `${p.name} (archived)` : p.name}
              </option>
            ))}
            {projectGone && <option value={project}>Deleted project</option>}
          </select>
        </label>
        <label className="block text-dsm font-medium">
          Label
          <select aria-label="Label" value={label} onChange={(e) => setLabel(e.target.value)} className={`mt-1 ${field}`}>
            <option value="">Any label</option>
            {labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            {labelGone && <option value={label}>Deleted label</option>}
          </select>
        </label>
        <label className="block text-dsm font-medium">
          Priority
          <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} className={`mt-1 ${field}`}>
            <option value="">Any priority</option>
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.short} · {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-dsm font-medium">
          Due
          <select aria-label="Due" value={due} onChange={(e) => setDue(e.target.value as TaskDueWindow)} className={`mt-1 ${field}`}>
            {TASK_DUE_WINDOWS.map((d) => (
              <option key={d} value={d}>
                {DUE_LABEL[d]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex justify-end gap-1.5 border-t border-line-soft pt-3">
        <button type="button" onClick={onClose} className={btn.ghost}>
          Cancel
        </button>
        <button type="submit" disabled={busy || !name.trim()} className={btn.outline} data-save-task-view-submit>
          <Icon name="check" size={13} />
          {busy ? "Saving…" : view ? "Save Changes" : "Save View"}
        </button>
      </div>
    </form>
  );
}
