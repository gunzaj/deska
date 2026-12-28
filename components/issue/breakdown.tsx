"use client";

// Break Down (SPEC §4.8, §4.9): write several sub-issues of one issue and create
// them in one go. Type them, paste a list, or ask the model for a split; every
// row is editable and nothing is created until the button is pressed. Each ticket
// is its own create job with its own idempotency key, sent in order: when one
// fails the rest wait, the created ones have left the list, and pressing Create
// again continues with what is left.
import { useEffect, useRef, useState } from "react";
import { MAX_BREAKDOWN_NOTE, type BreakdownSuggestion } from "@/lib/ai/breakdown";
import type { Job } from "@/lib/ai/runner";
import { MAX_ROWS, newRow, pasteRows, readyRows, rowsProblem, titlesFrom, withSuggestions, type TicketRow } from "@/lib/client/breakdown";
import { subIssueDefaults } from "@/lib/client/create-defaults";
import { createIssueRequest, fieldList } from "@/lib/client/create-request";
import { plainName, pluralize } from "@/lib/client/format";
import { announceChildrenChanged } from "@/lib/client/issue-events";
import { requestProblem } from "@/lib/client/problem";
import type { ClientIssue } from "@/lib/client/types";
import { ISSUE_BODY_MAX, ISSUE_TITLE_MAX, issueTitle } from "@/lib/issue-text";
import { Elapsed } from "../ai/elapsed";
import { SuggestionMark } from "../ai/suggestion-mark";
import { useAiJob } from "../ai/use-ai-job";
import { useAiReady } from "../ai/use-ai-ready";
import { useAppData } from "../app/provider";
import { useDefaultScope } from "../app/team-scope";
import { Icon } from "../icons";
import { SettingsLink } from "../settings/settings-link";
import { fieldClass } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { useToast } from "../ui/toast";
import { Select, useMappedFields } from "./create-issue";
import { useIssueEdits } from "./edits";

type Plan = { rows: TicketRow[]; questions: string[]; note: string; from: { provider: string | null; model: string | null } | null; typeId: string; milestoneId: string; fields: Record<string, string> };

// Kept outside the component: Escape or another issue never loses half a plan.
const plans = new Map<string, Plan>();

export function BreakdownDialog({ issue, open, onClose }: { issue: ClientIssue; open: boolean; onClose: () => void }) {
  // While tickets are being sent the dialog stays: closing would hide which of them exist.
  const [creating, setCreating] = useState(false);
  return (
    <Dialog open={open} onClose={() => !creating && onClose()} label={`Break Down #${issue.number}`} width={720}>
      <BreakdownForm issue={issue} creating={creating} setCreating={setCreating} onClose={onClose} />
    </Dialog>
  );
}

function BreakdownForm({ issue, creating, setCreating, onClose }: { issue: ClientIssue; creating: boolean; setCreating: (on: boolean) => void; onClose: () => void }) {
  const { data, refresh } = useAppData();
  const meta = data.meta;
  const { toast } = useToast();
  const { disabledReason } = useIssueEdits();
  const { defaultScope } = useDefaultScope();
  const mapped = useMappedFields();
  const aiReady = useAiReady();
  const [plan, setPlanState] = useState<Plan>(() => plans.get(issue.nodeId) ?? { rows: [newRow()], questions: [], note: "", from: null, typeId: "", ...subIssueDefaults(meta, issue, defaultScope) });
  const setPlan = (change: (p: Plan) => Plan) => setPlanState(change);
  useEffect(() => {
    plans.set(issue.nodeId, plan);
  }, [issue.nodeId, plan]);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ n: number; of: number } | null>(null);
  const stop = useRef(false);
  const list = useRef<HTMLOListElement>(null);
  const [focusRow, setFocusRow] = useState<string | null>(null);
  useEffect(() => {
    if (focusRow) list.current?.querySelector<HTMLInputElement>(`[data-ticket="${focusRow}"] input`)?.focus();
  }, [focusRow]);

  const edit = (id: string, patch: Partial<TicketRow>) => setPlan((p) => ({ ...p, rows: p.rows.map((r) => (r.id === id ? { ...r, suggested: false, error: null, ...patch } : r)) }));
  const remove = (id: string) => setPlan((p) => ({ ...p, rows: p.rows.length > 1 ? p.rows.filter((r) => r.id !== id) : [newRow()] }));
  const addAfter = (id?: string) => {
    if (plan.rows.length >= MAX_ROWS) return;
    const row = newRow();
    setPlan((p) => {
      const at = id ? p.rows.findIndex((r) => r.id === id) : p.rows.length - 1;
      return { ...p, rows: [...p.rows.slice(0, at + 1), row, ...p.rows.slice(at + 1)] };
    });
    setFocusRow(row.id);
  };

  const ai = useAiJob((job) => {
    if (job.state !== "done") return;
    const out = job.result as BreakdownSuggestion;
    setPlan((p) => ({ ...p, rows: withSuggestions(p.rows, out.tickets), questions: out.questions, from: { provider: job.provider, model: job.model } }));
    if (!out.tickets.length) setError("The issue says too little to split. Add to its description or write a note, then try again.");
  });
  // Closing the dialog stops a running suggestion unseen.
  const { reset } = ai;
  useEffect(() => reset, [reset]);
  const suggest = () => {
    setError(null);
    void ai.start(async () => {
      const res = await fetch(`/api/issues/${issue.number}/breakdown`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(plan.note.trim() ? { note: plan.note.trim() } : {}) });
      const out = (await res.json().catch(() => null)) as { job?: Job; error?: string } | null;
      if (!res.ok || !out?.job) throw new Error(out?.error ?? requestProblem(res.status));
      return out.job;
    });
  };
  const thinking = ai.busy || ai.running;

  const ready = readyRows(plan.rows);
  const create = async () => {
    const problem = rowsProblem(plan.rows);
    setError(problem);
    if (problem || !ready.length || creating || thinking || disabledReason) return;
    stop.current = false;
    setCreating(true);
    const done: string[] = [];
    let queued = 0;
    let failed = false;
    for (const [i, row] of ready.entries()) {
      if (stop.current) break;
      setProgress({ n: i + 1, of: ready.length });
      const out = await createIssueRequest({
        title: issueTitle(row.title),
        body: row.body.trim(),
        typeId: plan.typeId || null,
        milestoneId: plan.milestoneId || null,
        labelIds: [],
        assigneeLogins: [],
        fields: fieldList(plan.fields),
        parentNodeId: issue.nodeId,
        idempotencyKey: row.id,
      });
      if (out.kind === "failed") {
        // The first failure stops the run: the next ones would mostly fail the
        // same way, and the order of the tickets would be lost.
        setPlan((p) => ({ ...p, rows: p.rows.map((r) => (r.id === row.id ? { ...r, id: out.settled ? crypto.randomUUID() : r.id, error: out.error } : r)) }));
        failed = true;
        break;
      }
      if (out.kind === "queued") queued++;
      else if (out.kind === "partial") done.push(`#${out.number} (not everything was set${out.error ? `: ${out.error}` : ""})`);
      else done.push(out.number ? `#${out.number}` : "one ticket");
      setPlan((p) => ({ ...p, rows: p.rows.filter((r) => r.id !== row.id) }));
    }
    setProgress(null);
    setCreating(false);
    if (done.length) announceChildrenChanged(issue.nodeId);
    if (done.length || queued) await refresh();
    const said = [done.length ? `Created ${done.join(", ")}` : "", queued ? `${queued} queued until GitHub answers` : ""].filter(Boolean).join("; ");
    if (failed || stop.current) {
      setPlan((p) => (p.rows.length ? p : { ...p, rows: [newRow()] }));
      if (said) setMade((m) => [...m, `${said}.`]);
      return;
    }
    // Stored after every change (above); a finished plan must not come back.
    plans.delete(issue.nodeId);
    onClose();
    toast({ message: `${said} under #${issue.number}.` });
  };

  return (
    <form
      data-breakdown
      className="space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void create();
        }
      }}
    >
      <div>
        <p className="text-dmd font-semibold">Break Down #{issue.number}</p>
        <p className="truncate text-dsm text-muted" title={issue.title}>
          {issue.title}
        </p>
      </div>

      {aiReady ? (
        <div className="flex flex-wrap items-center gap-1.5" data-breakdown-ai>
          <input
            aria-label="Note for the suggestion"
            placeholder="Optional: how to split it, e.g. “separate desktop and mobile”"
            value={plan.note}
            maxLength={MAX_BREAKDOWN_NOTE}
            disabled={creating}
            onChange={(e) => setPlan((p) => ({ ...p, note: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.metaKey || e.ctrlKey) return;
              e.preventDefault();
              if (!thinking) suggest();
            }}
            className={fieldClass("sm", "flex-1 basis-56")}
          />
          {thinking ? (
            <span role="status" className="flex items-center gap-1.5 text-dsm text-muted">
              <Spinner label="Thinking" /> Reading the issue… <Elapsed since={ai.job?.createdAt ?? null} />
              <button type="button" onClick={ai.cancel} className={btn.ghost}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" onClick={suggest} disabled={creating} title="Sends the issue, its comments and its sub-issues' titles to your AI provider" className={btn.outline}>
              <Icon name="zap" size={13} /> {plan.from ? "Suggest Again" : "Suggest Tickets"}
            </button>
          )}
        </div>
      ) : (
        <p className="text-dxs text-faint">
          Want a first draft from the epic?{" "}
          <SettingsLink page="ai" className="underline hover:text-muted">
            Set up AI assist
          </SettingsLink>
          .
        </p>
      )}
      {(ai.error || error) && (
        <p role="alert" className="text-dsm font-medium text-critical">
          {ai.error ?? error}
        </p>
      )}
      {made.map((m, i) => (
        <p key={i} role="status" className="text-dsm text-muted" data-breakdown-made>
          {m}
        </p>
      ))}
      {plan.questions.length > 0 && (
        <section aria-label="Open questions" data-breakdown-questions className="rounded-lg bg-bg px-3 py-2 text-dsm">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">The issue leaves open</h3>
            <SuggestionMark provider={plan.from?.provider} model={plan.from?.model} />
            <button type="button" aria-label="Dismiss questions" title="Dismiss" onClick={() => setPlan((p) => ({ ...p, questions: [] }))} className="ml-auto text-faint hover:text-fg">
              <Icon name="x" size={12} />
            </button>
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted">
            {plan.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </section>
      )}

      <ol ref={list} aria-label="Tickets" className="space-y-1.5" inert={creating}>
        {plan.rows.map((r, i) => (
          <Ticket
            key={r.id}
            n={i + 1}
            row={r}
            from={plan.from}
            onEdit={(patch) => edit(r.id, patch)}
            onRemove={() => remove(r.id)}
            onEnter={() => addAfter(r.id)}
            onPasteList={(titles) => {
              const { rows, left } = pasteRows(plan.rows, r.id, titles);
              setPlan((p) => ({ ...p, rows }));
              setError(left ? `At most ${MAX_ROWS} tickets at once: the last ${pluralize(left, "line")} of the list did not fit.` : null);
            }}
          />
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => addAfter()} disabled={creating || plan.rows.length >= MAX_ROWS} className={btn.ghost}>
          <Icon name="plus" size={13} /> Add Ticket
        </button>
        <span className="text-dxs text-faint">{plan.rows.length >= MAX_ROWS ? `At most ${MAX_ROWS} at once` : "↵ adds a row. Paste a list to get one ticket per line."}</span>
      </div>

      <fieldset disabled={creating} className="border-t border-line-soft pt-3">
        <legend className="sr-only">For every ticket</legend>
        <p className="mb-2 text-dsm font-semibold">For every ticket</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Select label="Type" value={plan.typeId} options={meta.issueTypes.map((t) => ({ id: t.id, name: plainName(t.name) || t.name }))} onChange={(typeId) => setPlan((p) => ({ ...p, typeId }))} />
          <Select label="Milestone" value={plan.milestoneId} options={meta.milestones.map((m) => ({ id: m.id, name: m.title }))} onChange={(milestoneId) => setPlan((p) => ({ ...p, milestoneId }))} />
          {mapped.map((f) => (
            <Select key={f.key} label={f.label} value={plan.fields[f.key] ?? ""} options={f.options.map((o) => ({ id: o.id, name: plainName(o.name) || o.name }))} onChange={(id) => setPlan((p) => ({ ...p, fields: { ...p.fields, [f.key]: id } }))} />
          ))}
        </div>
      </fieldset>

      <div className="sticky bottom-0 -mx-4 -mb-4 flex items-center justify-end gap-1.5 border-t border-line-soft bg-popover px-4 py-3">
        {progress && (
          <span role="status" className="mr-auto flex items-center gap-1.5 text-dsm text-muted">
            <Spinner label="Creating" /> Creating {progress.n} of {progress.of}…
          </span>
        )}
        {creating ? (
          <button type="button" onClick={() => (stop.current = true)} title="Finish the ticket being created, then stop" className={btn.ghost}>
            Stop
          </button>
        ) : (
          <button type="button" onClick={onClose} title="Your tickets stay here until Deska closes" className={btn.ghost}>
            Close
          </button>
        )}
        <button type="submit" disabled={creating || thinking || !ready.length || disabledReason != null} title={disabledReason ?? "Create them on GitHub (⌘↵)"} className={btn.outline} data-breakdown-create>
          {ready.length ? `Create ${pluralize(ready.length, "Sub-issue")}` : "Create Sub-issues"}
        </button>
      </div>
    </form>
  );
}

function Ticket({ n, row, from, onEdit, onRemove, onEnter, onPasteList }: { n: number; row: TicketRow; from: Plan["from"]; onEdit: (patch: Partial<TicketRow>) => void; onRemove: () => void; onEnter: () => void; onPasteList: (titles: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const shown = open || row.body !== "";
  return (
    <li data-ticket={row.id} className="rounded-lg border border-line px-2.5 py-1.5">
      <div className="flex items-center gap-2">
        <span aria-hidden className="w-5 shrink-0 text-right text-dxs tabular-nums text-faint">
          {n}
        </span>
        <input
          aria-label={`Ticket ${n} title`}
          placeholder="What needs to be done?"
          autoFocus={n === 1}
          value={row.title}
          maxLength={ISSUE_TITLE_MAX}
          onChange={(e) => onEdit({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (row.title.trim()) onEnter();
          }}
          onPaste={(e) => {
            const titles = titlesFrom(e.clipboardData.getData("text/plain"));
            if (titles.length < 2) return;
            e.preventDefault();
            onPasteList(titles);
          }}
          className="h-7 min-w-0 flex-1 bg-transparent text-dsm font-medium outline-none placeholder:font-normal placeholder:text-faint"
        />
        {row.suggested && <SuggestionMark provider={from?.provider} model={from?.model} />}
        {!shown && (
          <button type="button" onClick={() => setOpen(true)} aria-label={`Add a description to ticket ${n}`} className="shrink-0 text-dxs text-faint hover:text-fg">
            + Description
          </button>
        )}
        <button type="button" onClick={onRemove} aria-label={`Remove ticket ${n}`} title="Remove" className="shrink-0 text-faint hover:text-fg">
          <Icon name="x" size={12} />
        </button>
      </div>
      {shown && (
        <textarea
          aria-label={`Ticket ${n} description`}
          placeholder="Goal, links… Markdown works"
          value={row.body}
          maxLength={ISSUE_BODY_MAX}
          autoFocus={open && row.body === ""}
          rows={Math.min(8, Math.max(2, row.body.split("\n").length))}
          onChange={(e) => {
            setOpen(true);
            onEdit({ body: e.target.value });
          }}
          className="mb-1 ml-7 mt-0.5 block w-[calc(100%-1.75rem)] resize-y bg-transparent text-dsm text-muted outline-none placeholder:text-faint focus:text-fg"
        />
      )}
      {row.error && (
        <p role="alert" className="mb-1 ml-7 text-dsm font-medium text-critical">
          Not created: {row.error}
        </p>
      )}
    </li>
  );
}
