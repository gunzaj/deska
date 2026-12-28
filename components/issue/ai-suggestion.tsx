"use client";

// AI triage suggestion in the issue panel (SPEC §4.9, AI1): run it when the
// user asks, show the suggestion, Accept / Edit / Dismiss. The model only
// suggests: Accept writes to GitHub through the write gate (W1), so while writes
// are off it is disabled with the reason. Nothing is sent until AI is on and
// "Test Connection" passed; a changed issue marks the suggestion outdated.
import { problemText, requestProblem } from "@/lib/client/problem";
import { SuggestionMark } from "../ai/suggestion-mark";
import { Spinner } from "../ui/spinner";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Job } from "@/lib/ai/runner";
import type { TriageFlag, TriageSuggestion } from "@/lib/ai/triage";
import { EDITING_OFF } from "@/lib/client/edit";

/** Why Accept and Edit are off on a suggestion made for an older version of the issue. */
const OUTDATED = "The issue changed since this suggestion was made. Run it again.";
import { longAgo, plainName } from "@/lib/client/format";
import { Elapsed } from "../ai/elapsed";
import { useAiJob } from "../ai/use-ai-job";
import { AI_READY_EVENT } from "../ai/use-ai-ready";
import { useAppData } from "../app/provider";
import { useOpenIssue } from "../app/open-issue";
import { Icon } from "../icons";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { useToast } from "../ui/toast";

/** The free key in triage mode (SPEC §4.9, AI1): asks for a suggestion for the issue on screen. */
export const AI_TRIAGE_EVENT = "deska:ai-triage";

/** A suggestion asked for by issue number, kept for a moment in case that issue's section is not on screen yet. */
let wanted: { number: number; at: number } | null = null;
const WANTED_MS = 5000;
/** Ask for a suggestion on this issue: now when its section is loaded, else as soon as it is (Issue › Suggest Labels and Priority). */
export function requestAiTriage(number: number) {
  wanted = { number, at: Date.now() };
  window.dispatchEvent(new CustomEvent(AI_TRIAGE_EVENT, { detail: { number } }));
}

type Suggestion = {
  /** The `ai_results` id, null without a database (demo and tests). */
  id: string | null;
  result: TriageSuggestion;
  provider: string;
  model: string;
  createdAt: string;
  acceptedAt: string | null;
  dismissedAt: string | null;
  /** False once the issue changed on GitHub: "Outdated · Run again". */
  fresh: boolean;
};
type View = { suggestion: Suggestion | null; ai: { ready: boolean; reason: string | null } };

/** The suggestion parts the model actually proposed (SPEC §4.9). */
function suggestedParts(result: TriageSuggestion, hasSprint: boolean): string[] {
  return [
    ...(result.status ? ["status"] : []),
    ...(result.priority ? ["priority"] : []),
    ...(result.dimension ? ["dimension"] : []),
    ...(result.sprint && hasSprint ? ["sprint"] : []),
    ...(result.labels?.length ? ["labels"] : []),
  ];
}

const CONFIDENCE: Record<string, string> = { low: "low confidence", medium: "medium confidence", high: "high confidence" };
const FLAG: Record<TriageFlag["flag"], string> = { needs_info: "Needs info", probably_fixed: "Probably fixed", stale: "Stale" };

async function call(url: string, method: "GET" | "POST", body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, cache: "no-store", headers: body === undefined ? undefined : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : requestProblem(res.status));
  return out;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-dsm">
      <span className="w-[4.5rem] shrink-0 text-dsm text-faint">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function IssueAiSuggestion({ number }: { number: number }) {
  const { data, byNumber, option, release, refresh } = useAppData();
  const open = useOpenIssue();
  const { toast } = useToast();
  const [view, setView] = useState<View | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const ai = useAiJob();
  const { job, busy, error } = ai;
  /** The parts the Edit dialog keeps checked; null = the dialog is closed. */
  const [editing, setEditing] = useState<Set<string> | null>(null);
  const meta = data.meta;
  // Another issue in the same panel: the previous job is of no use here.
  const reset = useRef(ai.reset);
  reset.current = ai.reset;
  useEffect(() => {
    reset.current();
    return () => reset.current();
  }, [number]);

  const load = useCallback(async (signal: AbortSignal) => {
    const body = (await call(`/api/issues/${number}/ai`, "GET")) as unknown as View;
    if (!signal.aborted) setView(body);
  }, [number]);

  useEffect(() => {
    const ctrl = new AbortController();
    setView(null);
    setLoadError(null);
    load(ctrl.signal).catch((e) => {
      if (!ctrl.signal.aborted) setLoadError(problemText(e));
    });
    // AI was turned on or off in Settings, over this issue: show or hide the button now.
    const onReady = () =>
      void load(ctrl.signal).then(
        () => !ctrl.signal.aborted && setLoadError(null),
        () => null, // what is on screen stays
      );
    window.addEventListener(AI_READY_EVENT, onReady);
    return () => {
      ctrl.abort();
      window.removeEventListener(AI_READY_EVENT, onReady);
    };
  }, [load]);

  const { running, start, cancel, clear } = ai;
  const run = useCallback(async () => {
    if (running || busy) return;
    if (!view?.ai.ready) {
      // Nothing is sent when AI can't run: say why (SPEC §4.9).
      if (view?.ai.reason) toast({ message: view.ai.reason });
      return;
    }
    await start(async () => ((await call(`/api/issues/${number}/ai`, "POST")) as unknown as { job: Job }).job);
  }, [number, running, busy, start, toast, view?.ai.ready, view?.ai.reason]);

  // The free key in triage mode asks the same thing as the button (AI1).
  const runRef = useRef(run);
  runRef.current = run;
  const loaded = view != null;
  useEffect(() => {
    const onRun = (e: Event) => {
      // Triage mode's free key asks whichever issue is shown; the menu asks for one by number.
      const asked = (e as CustomEvent<{ number?: number } | null>).detail?.number;
      if (asked != null) {
        if (asked !== number || !loaded) return;
        wanted = null;
      }
      void runRef.current();
    };
    window.addEventListener(AI_TRIAGE_EVENT, onRun);
    // Asked for while this section was still loading.
    if (loaded && wanted?.number === number && Date.now() - wanted.at < WANTED_MS) {
      wanted = null;
      void runRef.current();
    }
    return () => window.removeEventListener(AI_TRIAGE_EVENT, onRun);
  }, [number, loaded]);

  const fromJob: Suggestion | null =
    job?.state === "done" && job.result != null
      ? { id: job.resultId, result: job.result as TriageSuggestion, provider: job.provider ?? "", model: job.model ?? "", createdAt: job.finishedAt ?? job.createdAt, acceptedAt: null, dismissedAt: null, fresh: true }
      : null;
  const suggestion = fromJob ?? view?.suggestion ?? null;

  const dismiss = useCallback(async () => {
    const id = suggestion?.id;
    try {
      if (id) await call(`/api/ai/results/${id}/outcome`, "POST", { outcome: "dismissed" });
    } catch (e) {
      toast({ message: problemText(e) });
      return;
    }
    clear();
    setView((v) => (v ? { ...v, suggestion: null } : v));
  }, [clear, suggestion?.id, toast]);

  const accept = useCallback(
    async (parts?: string[]) => {
      const id = suggestion?.id;
      if (!id) return;
      try {
        const out = await call(`/api/ai/results/${id}/outcome`, "POST", { outcome: "accepted", ...(parts ? { parts } : {}) });
        clear();
        setView((v) => (v ? { ...v, suggestion: null } : v));
        // The outbox re-read the issue; pull the new values into the page.
        await refresh();
        const applied = (out.applied as string[] | undefined) ?? [];
        toast({ message: applied.length ? `Accepted: ${applied.join(", ")}.` : "Accepted; nothing had to change." });
      } catch (e) {
        toast({ message: problemText(e) });
      }
    },
    [clear, suggestion?.id, toast, refresh],
  );

  // Loading, or AI off with nothing to show: the issue panel stays clean.
  if (!view) {
    return loadError ? <p className="text-dsm text-critical">Could not load the AI suggestion: {loadError}</p> : null;
  }

  const suggestionField = (label: string, s: TriageSuggestion["status"], value: string | undefined) =>
    s ? (
      <Row label={label}>
        <span className="font-medium">{value ?? "missing option"}</span>
        <span className="text-faint"> · {CONFIDENCE[s.confidence] ?? s.confidence}</span>
        <p className="text-dxs text-muted">{s.reason}</p>
      </Row>
    ) : null;

  const dim = meta.dimensions[0];
  const labelName = (id: string) => meta.labels.find((l) => l.id === id)?.name ?? "missing label";
  const duplicate = suggestion?.result.duplicateOf != null ? byNumber.get(Number(suggestion.result.duplicateOf)) : undefined;

  if (!suggestion && !running && !busy && !error) {
    if (!view.ai.ready) return null;
    return (
      <section aria-label="AI suggestion" data-ai-suggestion className="space-y-1.5">
        <h3 className="text-dsm font-semibold text-muted">AI suggestion</h3>
        <button type="button" onClick={() => void run()} className={btn.outline} data-ai-run>
          <Icon name="zap" size={13} />
          Suggest with AI
        </button>
        <p className="text-dxs text-faint">Sends this issue and its comments to the model you chose. Nothing changes until you accept.</p>
      </section>
    );
  }

  return (
    <section aria-label="AI suggestion" data-ai-suggestion className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-dsm font-semibold text-muted">AI suggestion</h3>
        {suggestion && <SuggestionMark provider={suggestion.provider} model={suggestion.model} />}
        {suggestion && !suggestion.fresh && (
          <span className="text-dxs font-medium text-warning" data-ai-outdated>
            Outdated · Run again
          </span>
        )}
      </div>

      {running || busy ? (
        <div className="flex items-center gap-2 text-dsm text-muted" role="status">
          <Spinner label="Asking the model" />
          Asking the model…
          <Elapsed since={job?.createdAt ?? null} />
          <button type="button" onClick={() => void cancel()} className={btn.ghost}>
            Cancel
          </button>
        </div>
      ) : error ? (
        <div className="space-y-1.5">
          <p role="alert" className="text-dsm text-critical">
            {error}
          </p>
          <button type="button" onClick={() => void run()} className={btn.outline} data-ai-retry>
            Retry
          </button>
        </div>
      ) : suggestion ? (
        <>
          <p className="text-dmd">{suggestion.result.summary}</p>
          <div className="space-y-1">
            {suggestionField("Status", suggestion.result.status, suggestion.result.status ? plainName(option("status", suggestion.result.status.id)?.name ?? "") : undefined)}
            {suggestionField("Priority", suggestion.result.priority, suggestion.result.priority ? plainName(option("priority", suggestion.result.priority.id)?.name ?? "") : undefined)}
            {dim ? suggestionField(dim.name, suggestion.result.dimension, suggestion.result.dimension ? plainName(option(dim.key, suggestion.result.dimension.id)?.name ?? "") : undefined) : null}
            {meta.mapping.sprint ? suggestionField("Release", suggestion.result.sprint, suggestion.result.sprint ? release(suggestion.result.sprint.id)?.title : undefined) : null}
            {(suggestion.result.labels?.length ?? 0) > 0 && (
              <Row label="Labels">
                <span>{suggestion.result.labels!.map((l) => labelName(l.id)).join(", ")}</span>
                <ul className="text-dxs text-muted">
                  {suggestion.result.labels!.map((l) => (
                    <li key={l.id}>{l.reason}</li>
                  ))}
                </ul>
              </Row>
            )}
            {duplicate && (
              <Row label="Duplicate">
                <button type="button" data-tab-issue={duplicate.number} onClick={() => open(duplicate.number)} className="truncate text-left hover:underline">
                  <span className="text-faint">#{duplicate.number}</span> {duplicate.title}
                </button>
              </Row>
            )}
            {(suggestion.result.flags?.length ?? 0) > 0 && (
              <Row label="Flags">
                <ul className="space-y-0.5">
                  {suggestion.result.flags!.map((f) => (
                    <li key={f.flag}>
                      <span className="font-medium">{FLAG[f.flag] ?? f.flag}</span>
                      <span className="text-muted"> — {f.reason}</span>
                    </li>
                  ))}
                </ul>
              </Row>
            )}
          </div>
          <p className="text-dxs text-faint">
            {suggestion.provider || "AI"}
            {suggestion.model ? ` · ${suggestion.model}` : ""} · {longAgo(suggestion.createdAt)}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void accept()}
              className={btn.outline}
              disabled={!meta.writeMode || !suggestion.id || !suggestion.fresh}
              title={!meta.writeMode ? (meta.editOffReason ?? EDITING_OFF) : !suggestion.fresh ? OUTDATED : "Apply this suggestion through the write gate"}
              data-ai-accept
            >
              <Icon name="check" size={13} />
              Accept
            </button>
            <button
              type="button"
              onClick={() => setEditing(new Set(suggestedParts(suggestion.result, meta.mapping.sprint != null)))}
              className={btn.outline}
              disabled={!meta.writeMode || !suggestion.id || !suggestion.fresh}
              title={!meta.writeMode ? (meta.editOffReason ?? EDITING_OFF) : !suggestion.fresh ? OUTDATED : "Adjust the suggestion before accepting"}
              data-ai-edit
            >
              <Icon name="sliders" size={13} />
              Edit
            </button>
            <button type="button" onClick={() => void dismiss()} className={btn.ghost} data-ai-dismiss>
              <Icon name="x" size={13} />
              Dismiss
            </button>
            {!suggestion.fresh && (
              <button type="button" onClick={() => void run()} className={btn.ghost} data-ai-run-again>
                <Icon name="refresh" size={13} />
                Run Again
              </button>
            )}
          </div>
          {!meta.writeMode && <p className="text-dxs text-faint">{meta.editOffReason ?? EDITING_OFF}: accepting a GitHub change is off.</p>}
          <Dialog open={editing != null} onClose={() => setEditing(null)} label="Accept Suggestion" width={420}>
            {editing && (
              <div className="space-y-3 p-4">
                <p className="text-dsm font-semibold">Apply which parts?</p>
                <p className="text-dxs text-muted">The suggestion only changes the parts you keep checked; nothing else is touched.</p>
                <ul className="space-y-1.5">
                  {suggestedParts(suggestion.result, meta.mapping.sprint != null).map((part) => (
                    <li key={part}>
                      <label className="flex items-center gap-2 text-dsm">
                        <input
                          type="checkbox"
                          className="size-3.5 accent-brand"
                          checked={editing.has(part)}
                          onChange={(e) =>
                            setEditing((cur) => {
                              const next = new Set(cur ?? []);
                              if (e.target.checked) next.add(part);
                              else next.delete(part);
                              return next;
                            })
                          }
                        />
                        <span className="capitalize">{part}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                <div className="flex justify-end gap-1.5">
                  <button type="button" onClick={() => setEditing(null)} className={btn.ghost}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const parts = [...editing];
                      setEditing(null);
                      void accept(parts);
                    }}
                    className={btn.outline}
                    data-ai-apply
                  >
                    <Icon name="check" size={13} /> Apply
                  </button>
                </div>
              </div>
            )}
          </Dialog>
        </>
      ) : null}
    </section>
  );
}
