"use client";

import { useRef, useState, type ReactNode } from "react";
import { reschedule, type Reschedule } from "@/lib/client/reschedule";
import { dropOutcome } from "@/lib/client/task-drop";
import { PRIORITIES, type Priority, type Task } from "@/lib/tasks/model";
import { Icon } from "../icons";
import { PickList, Popover } from "../ui/popover";
import { useToast } from "../ui/toast";
import { PriorityFlag, priorityLabel } from "./bits";
import { Scheduler } from "./date-picker";
import { useToday } from "./notifications";
import { ColorDot } from "./organize";
import { useTasks } from "./store";

function RowAction({ label, children, quiet, menu }: {
  label: string;
  children: ReactNode;
  quiet?: boolean;
  menu: (close: () => void) => ReactNode;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-md px-1 text-dxs text-muted transition-colors hover:bg-active hover:text-fg focus-visible:outline-2 focus-visible:outline-focus aria-expanded:bg-active ${quiet && !open ? "[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        {children}
      </button>
      <Popover anchor={anchor} open={open} onClose={close} align="end" width={256} label={label}>
        {/* The portal still bubbles events to the task row. */}
        <div className="flex min-h-0 flex-col" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {open && menu(close)}
        </div>
      </Popover>
    </>
  );
}

export function TaskRowActions({ task, today, hideProject }: { task: Task; today: string; hideProject?: boolean }) {
  const { projects, update } = useTasks();
  const { toast } = useToast();
  const { tz } = useToday();
  const project = projects.find((p) => p.id === task.projectId);
  const showName = project && !hideProject;
  const projectLabel = project ? (
    <>
      <ColorDot color={project.color} size={7} />
      {showName && <span className="max-w-[min(8rem,18vw)] truncate">{project.name}</span>}
    </>
  ) : <Icon name="inbox" size={13} />;

  if (task.completedAt) return (
    <>
      {showName && <span className="inline-flex items-center gap-1 text-dxs text-faint">{projectLabel}</span>}
      {task.priority < 4 && <PriorityFlag priority={task.priority} />}
    </>
  );

  const apply = async (name: string, change: Reschedule) => {
    if (!change) return;
    const { patch, undo, message } = change;
    if (await update(task.id, patch)) {
      toast({
        message: `${message}: “${task.title}”`,
        action: { label: "Undo", name, run: () => void update(task.id, undo), redo: () => void update(task.id, patch) },
      });
    }
  };

  return (
    <>
      {!task.dueDate && (
        <RowAction label="Set due date" quiet menu={(close) => {
          const pick = (date: string | null) => {
            close();
            void apply("Reschedule Task", reschedule(task, date, today, tz));
          };
          return <Scheduler date={null} today={today} onPick={pick} onTyped={(d) => pick(d.date)} />;
        }}>
          <Icon name="calendar" size={13} />
        </RowAction>
      )}
      {!task.parentId && (
        <RowAction label={`Move to project: ${project?.name ?? "Inbox"}`} quiet={!showName} menu={(close) => (
          <PickList
            placeholder="Move to project…"
            items={[
              { id: "__inbox", label: "Inbox", icon: <Icon name="inbox" size={13} />, checked: !task.projectId },
              ...projects.filter((p) => !p.archived).map((p) => ({ id: p.id, label: p.name, icon: <ColorDot color={p.color} />, checked: p.id === task.projectId })),
            ]}
            onPick={(id) => {
              close();
              const target = projects.find((p) => p.id === id);
              void apply("Move Task", dropOutcome(task, [], target ? { kind: "project", id, name: target.name } : { kind: "inbox" }, today));
            }}
          />
        )}>
          {projectLabel}
        </RowAction>
      )}
      <RowAction label={`Set priority: ${priorityLabel(task.priority)}`} quiet={task.priority === 4} menu={(close) => (
        <PickList
          placeholder="Priority…"
          items={PRIORITIES.map((p) => ({ id: String(p.value), label: `${p.short} · ${p.label}`, icon: <PriorityFlag priority={p.value} />, checked: p.value === task.priority }))}
          onPick={(id) => {
            close();
            const priority = Number(id) as Priority;
            if (priority !== task.priority) void apply("Change Priority", { patch: { priority }, undo: { priority: task.priority }, message: priorityLabel(priority) });
          }}
        />
      )}>
        <PriorityFlag priority={task.priority} />
      </RowAction>
    </>
  );
}
