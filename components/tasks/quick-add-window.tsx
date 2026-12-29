"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepsDraft } from "@/desktop/quick-add-panel";
import { localTime, localToday } from "@/lib/tasks/dates";
import type { Prefs, TaskLabel, TaskProject, TaskSection } from "@/lib/tasks/model";
import type { WireData } from "@/lib/client/types";
import { ComposeForm, type ComposeIssues } from "./compose";
import type { CreateInput } from "./store";
import { TASKS_CHANGED } from "./store";

function browserTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Main clamps the window to 160–480 px of content height. */
const MAX_HEIGHT = 480;

/** A read that takes longer than this is given up: `#1234` is then plain text, and the task can be saved. */
const ISSUES_TIMEOUT_MS = 8_000;

/**
 * The cached issues, as little of each as a link needs. The payload is
 * revalidated by its ETag, and one already read is not parsed again. `issues` is
 * null when there are none (tasks only, no token, or the read failed).
 */
function useLinkableIssues() {
  const [state, setState] = useState<{ issues: ComposeIssues | null; loading: boolean }>({ issues: null, loading: true });
  const etag = useRef<string | null>(null);
  const read = useCallback(async () => {
    try {
      const res = await fetch("/api/data", { signal: AbortSignal.timeout(ISSUES_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const tag = res.headers.get("etag");
      if (tag && tag === etag.current) return;
      const { meta, issues } = (await res.json()) as WireData;
      const labels = new Map(meta.labels.map((l) => [l.id, l.name]));
      const list = issues.map((w) => ({ number: w.n, title: w.t, state: w.o ? ("open" as const) : ("closed" as const), updatedAt: w.u, labelNames: (w.lb ?? []).map((id) => labels.get(id) ?? id) }));
      etag.current = tag;
      setState({ issues: list.length ? { repo: meta.repo, list, byNumber: new Map(list.map((i) => [i.number, i])) } : null, loading: false });
    } catch {
      // What was read before still holds; the next open reads again.
      setState((s) => ({ ...s, loading: false }));
    }
  }, []);
  return { ...state, read };
}

const close = () => void window.deska?.quickAdd?.close();

/**
 * The Quick Add panel (SPEC §4.6, DESIGN-PASS-2 §7.1): the same form as the
 * in-app quick add (the sidebar's +), pickers included, so a property can be
 * typed or set with the mouse. Enter saves and hides, Esc hides. The panel is
 * hidden, not closed: it opens at once the next time, and text typed and not
 * added is still there for ten minutes. It reads the cached issues beside the
 * form, so `#1234`, a pasted issue URL and "Link Issue" work as in the app.
 */
export function QuickAddWindow({ text = "" }: { text?: string }) {
  // From a `deska://add` link (DESIGN-PASS-2 §10): the line is typed in, and Enter is still the user's.
  const prefill = useMemo(() => (text ? { text } : undefined), [text]);
  const [projects, setProjects] = useState<TaskProject[]>([]);
  const [labels, setLabels] = useState<TaskLabel[]>([]);
  const [sections, setSections] = useState<TaskSection[]>([]);
  const [tz, setTz] = useState(browserTz);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const { issues, loading: issuesLoading, read: readIssues } = useLinkableIssues();
  const box = useRef<HTMLDivElement>(null);
  /** A new number is a new, empty form. */
  const [draft, setDraft] = useState(0);
  const hiddenAt = useRef<number | null>(null);

  const load = useCallback(async () => {
    void readIssues();
    const [t, p] = await Promise.all([
      fetch("/api/tasks", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null), () => null),
      fetch("/api/me/prefs", { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<Prefs>) : null), () => null),
    ]);
    if (t) {
      setProjects((t.projects as TaskProject[]).filter((x) => !x.archived));
      setLabels((t.labels as TaskLabel[] | undefined) ?? []);
      setSections((t.sections as TaskSection[] | undefined) ?? []);
    }
    if (p?.tz) setTz(p.tz);
  }, [readIssues]);
  useEffect(() => void load(), [load]);

  // The panel is hidden and shown, never reloaded: each time it comes back it
  // reads the projects again, drops a draft older than ten minutes, and the
  // keyboard is in the field.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        return;
      }
      if (!keepsDraft(hiddenAt.current, Date.now())) setDraft((d) => d + 1);
      hiddenAt.current = null;
      setState("idle");
      setError(null);
      void load();
      box.current?.querySelector<HTMLElement>('[role="combobox"], input, textarea')?.focus();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [load]);

  // Esc closes, wherever the focus is (an open picker or suggestion list takes it
  // first, and so does an input method: there it takes back the word being composed).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The window is as tall as the form, plus the open suggestion list. An open
  // picker (a popover in a portal) gets the full height: the popover re-places
  // itself on the window's resize, below its button.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let last = 0;
    const fit = () => {
      const picker = [...document.body.children].some((c) => c.getAttribute("role") === "dialog");
      let h = el.offsetHeight;
      for (const list of el.querySelectorAll<HTMLElement>('[role="listbox"]')) h = Math.max(h, list.getBoundingClientRect().bottom + 8);
      const want = Math.ceil(picker ? MAX_HEIGHT : h);
      if (want === last) return;
      last = want;
      void window.deska?.quickAdd?.resize?.(want);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const mo = new MutationObserver(fit);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  const create = async (input: CreateInput): Promise<{ id: string } | null> => {
    setState("saving");
    setError(null);
    const res = await fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }).catch(() => null);
    if (res?.ok) {
      const body = (await res.json().catch(() => null)) as { task?: { id: string } } | null;
      setState("saved");
      try {
        const ch = new BroadcastChannel(TASKS_CHANGED);
        ch.postMessage("created");
        ch.close();
      } catch {
        // No channel: the main window finds the task on its next refresh.
      }
      return { id: body?.task?.id ?? "" };
    }
    setState("idle");
    setError(
      !res
        ? "Could not reach Deska."
        : res.status === 401
          ? "Connect GitHub in Deska first."
          : ((await res.json().catch(() => null))?.error ?? `Could not save (HTTP ${res.status}).`),
    );
    return null;
  };

  const at = new Date();
  return (
    <main className="h-screen overflow-hidden bg-popover" data-quick-add data-state={state}>
      <div ref={box}>
        <ComposeForm
          key={draft}
          footerHint="Deska stays in the background"
          prefill={draft === 0 ? prefill : undefined}
          projects={projects}
          labels={labels}
          sections={sections}
          issues={issues}
          issuesLoading={issuesLoading}
          canAddLinks
          clock={{ today: localToday(at, tz), now: localTime(at, tz), tz }}
          onCreate={create}
          onCancel={close}
          onCreated={() => {
            // Added: the next open starts empty.
            setDraft((d) => d + 1);
            close();
          }}
          error={error}
        />
      </div>
    </main>
  );
}
