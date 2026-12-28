"use client";

import { useEffect, useState } from "react";

/** Sent by Settings → AI after a save or a test: it is a dialog, so what asked before is still on screen. */
export const AI_READY_EVENT = "deska:ai-ready";

/** Whether AI may run: what needs it is hidden or greyed while it is off. A local read; nothing is sent to a model. */
export function useAiReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let latest = 0;
    const ask = () => {
      const mine = ++latest;
      fetch("/api/ai/status", { cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<{ ready: boolean }>) : null))
        .then((s) => mine === latest && setReady(Boolean(s?.ready)))
        .catch(() => {});
    };
    ask();
    window.addEventListener(AI_READY_EVENT, ask);
    return () => {
      latest = -1;
      window.removeEventListener(AI_READY_EVENT, ask);
    };
  }, []);
  return ready;
}
