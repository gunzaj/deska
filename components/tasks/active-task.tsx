"use client";

import { useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { TASK_PARAM } from "./open-task";

const ActiveTaskContext = createContext<string | null>(null);
const SetActiveTaskContext = createContext<((id: string | null) => void) | null>(null);

/**
 * Holds `?task=` once for the whole shell so unrelated query changes (`?issue=`, `?s=`)
 * do not re-render every memoized `TaskRow`. Paired with `<ActiveTaskSync />` inside a
 * `<Suspense>` boundary so the shell tree is never remounted.
 */
export function ActiveTaskProvider({ children }: { children: ReactNode }) {
  const [activeId, setActiveId] = useState<string | null>(null);
  return (
    <SetActiveTaskContext.Provider value={setActiveId}>
      <ActiveTaskContext.Provider value={activeId}>{children}</ActiveTaskContext.Provider>
    </SetActiveTaskContext.Provider>
  );
}

export function ActiveTaskSync() {
  const setActiveId = useContext(SetActiveTaskContext);
  const activeId = useSearchParams().get(TASK_PARAM);
  useEffect(() => {
    setActiveId?.(activeId);
  }, [setActiveId, activeId]);
  return null;
}

export function useActiveTaskId(): string | null {
  return useContext(ActiveTaskContext);
}
