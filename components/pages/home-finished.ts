"use client";

// A finished day on Home (SPEC §4.10): nothing left on the Today page, and
// something was done today. It asks for the completions only then, so the count
// is the one the Completed page shows under Today.
import { useEffect, useRef, useState } from "react";
import { groupByDay } from "@/lib/client/completed";
import { todayTasks } from "@/lib/client/home";
import type { CompletedItem } from "@/lib/tasks/model";
import { useToday } from "../tasks/notifications";
import { useTasks } from "../tasks/store";

/** `live`: the day was finished while Home was open, not before it was opened. */
export type FinishedDay = { titles: string[]; live: boolean };
const UNFINISHED: FinishedDay = { titles: [], live: false };

export function useFinishedDay(): FinishedDay {
  const { tasks, projects, loaded } = useTasks();
  const { today, tz } = useToday();
  const clear = loaded && todayTasks(tasks, projects, today).length === 0;
  // An open task was here on this visit: its completion is what finished the day.
  const sawOpen = useRef(false);
  if (loaded && !clear) sawOpen.current = true;
  const [result, setResult] = useState<{ today: string; titles: string[] } | null>(null);
  useEffect(() => {
    if (!clear) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    // A completion and its server acknowledgement both change the list: ask once
    // for the two, and never let a slow answer replace a newer one.
    const read = async () => {
      try {
        const res = await fetch("/api/tasks/completed", { signal: controller.signal, cache: "no-store" });
        if (!res.ok) return;
        const { items } = (await res.json()) as { items: CompletedItem[] };
        const done = groupByDay(items, tz, today).find((d) => d.day === today)?.items ?? [];
        if (!controller.signal.aborted) setResult({ today, titles: done.map((i) => i.task.title) });
      } catch {
        // A failed read says nothing about the day: Home keeps "Nothing due today".
      }
    };
    const timer = window.setTimeout(() => void read(), 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [clear, tasks, today, tz]);
  if (!clear || result?.today !== today || !result.titles.length) return UNFINISHED;
  return { titles: result.titles, live: sawOpen.current };
}
