"use client";

import { useEffect, useState } from "react";

/** Whether AI may run: what needs it is hidden or greyed while it is off. A local read; nothing is sent to a model. */
export function useAiReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/ai/status", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ ready: boolean }>) : null))
      .then((s) => live && setReady(Boolean(s?.ready)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return ready;
}
