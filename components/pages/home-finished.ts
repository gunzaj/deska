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

/** `live`: the last open task was completed while Home was open, not before that, and not moved to another day. */
export type FinishedDay = { titles: string[]; live: boolean };
const UNFINISHED: FinishedDay = { titles: [], live: false };

export function useFinishedDay(): FinishedDay {
  const { tasks, projects, loaded } = useTasks();
  const { today, tz } = useToday();
  const open = todayTasks(tasks, projects, today);
  const clear = loaded && open.length === 0;
  // What was left just before the list was clear.
  const lastOpen = useRef<ReadonlySet<string>>(new Set());
  if (loaded && !clear) lastOpen.current = new Set(open.map((t) => t.id));
  const [result, setResult] = useState<{ today: string; titles: string[]; live: boolean } | null>(null);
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
        if (!controller.signal.aborted) setResult({ today, titles: done.map((i) => i.task.title), live: done.some((i) => lastOpen.current.has(i.task.id)) });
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
  return { titles: result.titles, live: result.live };
}
