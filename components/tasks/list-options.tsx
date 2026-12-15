"use client";

import { useEffect, useRef, useState } from "react";
import { setUiState, uiState } from "@/lib/client/ui-state";
import { Icon } from "../icons";
import { btn, Popover } from "../ui/popover";
import { useToday } from "./notifications";
import { useTasks } from "./store";

export type ProgressScope = "today" | { projectId: string };

export function useListOptions(scope?: ProgressScope) {
  const [compact, setCompact] = useState(() => Boolean(uiState().compactTasks));
  const [daily, setDaily] = useState(() => !uiState().hideDailyProgress);
  const [projects, setProjects] = useState(() => uiState().progressProjects ?? []);
  const progress = scope === "today" ? daily : !!scope && projects.includes(scope.projectId);
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  function toggleProgress() {
    if (!scope) return;
    if (scope === "today") {
      setDaily(!daily);
      setUiState({ hideDailyProgress: daily });
    } else {
      const ids = uiState().progressProjects ?? [];
      const next = ids.filter((id) => id !== scope.projectId);
      if (!progress) next.unshift(scope.projectId);
      setProjects(next.slice(0, 500));
      setUiState({ progressProjects: next.slice(0, 500) });
    }
  }

  const controls = (
    <>
      <button ref={anchor} type="button" data-list-appearance className={btn.icon} title="List appearance" aria-label="List appearance" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="sliders" size={15} />
      </button>
      <Popover anchor={anchor} open={open} align="end" onClose={() => setOpen(false)} label="List appearance" width={220}>
        <div className="p-2 text-dsm">
          <fieldset>
            <legend className="px-2 py-1 text-dxs font-semibold text-muted">Task density</legend>
            {["Comfortable", "Compact"].map((label) => (
              <label key={label} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
                <input type="radio" name="task-density" checked={compact === (label === "Compact")} onChange={() => {
                  setCompact(!compact);
                  setUiState({ compactTasks: !compact });
                }} />
                {label}
              </label>
            ))}
          </fieldset>
          {scope && (
            <label className="mt-1 flex cursor-pointer items-center gap-2 border-t border-line px-2 pt-2 pb-1">
              <input type="checkbox" checked={progress} onChange={toggleProgress} />
              {scope === "today" ? "Show daily progress" : "Track this project"}
            </label>
          )}
        </div>
      </Popover>
    </>
  );
  return { compact, progress, controls };
}

/** The ordinary task payload is capped at 200 completed tasks and excludes
 * recurring occurrences. Only a visible progress strip needs an exact count. */
export function TaskProgress({ scope, open }: { scope: ProgressScope; open: number }) {
  const { today, tz } = useToday();
  const { tasks, projects } = useTasks();
  const query = new URLSearchParams(scope === "today" ? { today, tz } : scope).toString();
  const [result, setResult] = useState<{ query: string; done: number } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    // A completion, its server acknowledgement and an immediate Undo can
    // arrive together. Never let a slow count replace a newer one.
    const refresh = async () => {
      try {
        const res = await fetch(`/api/tasks/progress?${query}`, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const { done } = await res.json();
        if (!controller.signal.aborted && Number.isSafeInteger(done)) setResult({ query, done });
      } catch {
        if (!controller.signal.aborted) setResult(null);
      }
    };
    const timer = window.setTimeout(() => void refresh(), 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, tasks, projects]);
  if (result?.query !== query || open + result.done === 0) return null;
  const { done } = result;
  const total = open + done;
  const label = scope === "today" ? "Daily progress" : "Project progress";
  return (
    <div className="flex items-center gap-3 border-b border-line-soft px-4 py-2.5 text-dxs text-muted">
      <span className="font-medium">{label}</span>
      <div role="progressbar" aria-label={label} aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} className="h-1.5 max-w-56 flex-1 overflow-hidden rounded-full bg-active">
        <div className="h-full rounded-full bg-ok motion-safe:transition-[width]" style={{ width: `${100 * done / total}%` }} />
      </div>
      <span className="tabular-nums">{done} of {total} done</span>
    </div>
  );
}
