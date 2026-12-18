"use client";

import { useSearchParams } from "next/navigation";
import { createContext, Suspense, useContext, type ReactNode } from "react";
import { TASK_PARAM } from "./open-task";

const ActiveTaskContext = createContext<string | null>(null);

function ActiveTaskSync({ children }: { children: ReactNode }) {
  const activeId = useSearchParams().get(TASK_PARAM);
  return <ActiveTaskContext.Provider value={activeId}>{children}</ActiveTaskContext.Provider>;
}

/**
 * Reads `?task=` once for the whole shell so unrelated query changes (`?issue=`, `?s=`)
 * do not re-render every memoized `TaskRow`.
 */
export function ActiveTaskProvider({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<ActiveTaskContext.Provider value={null}>{children}</ActiveTaskContext.Provider>}>
      <ActiveTaskSync>{children}</ActiveTaskSync>
    </Suspense>
  );
}

export function useActiveTaskId(): string | null {
  return useContext(ActiveTaskContext);
}
