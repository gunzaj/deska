"use client";

// Editing issues in Deska (IMPROVEMENTS W2): optimistic updates through the
// provider's overlay, the durable outbox behind POST /api/issues/[n]/edit,
// a spinner on fields with an edit in flight (also after a reload, from
// GET /api/outbox), rollback and a toast on failure, and the SPEC §5
// conflict dialog.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EDITING_OFF, editRequest, wirePatch, type Delta, type EditField } from "@/lib/client/edit";
import { formReports } from "@/lib/client/create-request";
import { announceBodySettled, announceChildrenChanged } from "@/lib/client/issue-events";
import { clientKey, createDraft, createdWithProblem, entryKey, fieldKey, inFlight, lostEntries, madeNumber, type OutboxEntry as Entry } from "@/lib/client/queued";
import { loadFrequent, refreshFrequentSoon } from "@/lib/client/frequent";
import { isUnauthorized } from "@/lib/client/session";
import { dimFieldId, isDimKey } from "@/lib/sync/field-map";
import { composed, dropEdit, overlayKeys, pushEdit, settleEdit, type IssueOverlay } from "@/lib/client/overlay";
import { usePoll } from "@/lib/client/poll";
import type { ClientIssue, ClientMeta } from "@/lib/client/types";
import { useOpenIssue } from "../app/open-issue";
import { useAppData } from "../app/provider";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { useToast } from "../ui/toast";
import { openCreateIssue } from "./create-issue";

type Conflict = { issue: ClientIssue; field: EditField; next: unknown; remote: unknown };

/** How an edit ended: written, queued for a retry, a conflict, failed, or refused before sending. */
export type EditOutcome = "done" | "pending" | "conflict" | "failed" | "refused";

/** How a queued ("pending") edit ended once the outbox finished it. */
export type LaterOutcome = "done" | "conflict" | "failed";

export type EditOptions = {
  base?: unknown;
  quiet?: boolean;
  /**
   * Called once when an edit that came back "pending" is finished by the
   * outbox. Quiet callers (bulk edits) use it to report late failures, which
   * the provider itself does not toast for them.
   */
  onLater?: (outcome: LaterOutcome, error: string | null) => void;
};

type EditsCtx = {
  /** Whether this issue's field has an edit in flight. */
  isPending: (nodeId: string, field: EditField) => boolean;
  /**
   * Edit one field; resolves when the server answered (or the edit was
   * refused locally). `quiet` (bulk edits, W4) reports problems only through
   * the outcome (and `onLater` for a queued edit): no toast, no conflict dialog.
   */
  edit: (issue: ClientIssue, field: EditField, next: unknown, opts?: EditOptions) => Promise<EditOutcome>;
  /** Whether edits are possible, and why not. */
  disabledReason: string | null;
  /** Runs a control's action, or says why editing is off: a click never does nothing. */
  whenOn: (action: () => void) => void;
};

const Ctx = createContext<EditsCtx | null>(null);

export function useIssueEdits(): EditsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useIssueEdits outside EditsProvider");
  return c;
}

/** A label or assignee was added: the pickers' frequent choices may have changed. */
const isAdd = (field: string | null, next: unknown) => (field === "labels" || field === "assignees") && ((next as Delta | null)?.added?.length ?? 0) > 0;
const POLL_MS = 10_000;
/** Longest the UI waits on one edit request. */
const EDIT_TIMEOUT_MS = 20_000;

/** A value as people read it: option and iteration names, never IDs. */
export function valueText(meta: ClientMeta, field: EditField, v: unknown, issueOf?: (nodeId: string) => ClientIssue | undefined): string {
  if (v == null || v === "") return field === "parent" ? "no parent" : "empty";
  if (field === "parent") {
    const i = issueOf?.(String(v));
    return i ? `#${i.number} ${i.title}` : "an issue outside Deska";
  }
  const id = String(v);
  if (isDimKey(field)) return meta.dimensions.find((d) => d.id === dimFieldId(field))?.options.find((o) => o.id === id)?.name ?? "missing option";
  switch (field) {
    case "status":
    case "priority":
      return meta.fields[field].find((o) => o.id === id)?.name ?? "missing option";
    case "release":
      return meta.releases.find((r) => r.id === id)?.title ?? "missing release";
    case "type":
      return meta.issueTypes.find((t) => t.id === id)?.name ?? "missing type";
    case "milestone":
      return meta.milestones.find((m) => m.id === id)?.title ?? "missing milestone";
    case "state":
      return id;
    default:
      return Array.isArray(v) ? v.join(", ") : id;
  }
}

export function EditsProvider({ children }: { children: ReactNode }) {
  const { data, byNodeId, wireIssue, overlayIssue, clearOverlay, commitIssue, refresh } = useAppData();
  const { toast } = useToast();
  const meta = data.meta;
  const [pending, setPending] = useState<Map<string, number>>(() => new Map());
  // Edits the outbox still holds (202, or seen in GET /api/outbox after a reload).
  const [queued, setQueued] = useState<Set<string>>(() => new Set());
  const [conflict, setConflict] = useState<Conflict | null>(null);
  // Each issue's edits in flight, one layer per edit (lib/client/overlay.ts):
  // a failure rolls back only its own edit and a success commits only its
  // own, so overlapping edits to one issue never undo or claim each other.
  const overlays = useRef(new Map<string, IssueOverlay>());
  const setLayers = useCallback(
    (nodeId: string, next: IssueOverlay | undefined) => {
      const before = overlays.current.get(nodeId);
      if (next) {
        overlays.current.set(nodeId, next);
        overlayIssue(nodeId, composed(next));
      } else {
        overlays.current.delete(nodeId);
        clearOverlay(nodeId, overlayKeys(before));
      }
    },
    [overlayIssue, clearOverlay],
  );
  const rollback = useCallback((nodeId: string, id: string) => setLayers(nodeId, dropEdit(overlays.current.get(nodeId), id)), [setLayers]);
  /** The edit is written: into the base under the edits still in flight; `commit` also writes it into the loaded row. */
  const settle = useCallback(
    (nodeId: string, id: string, commit: boolean) => {
      const { overlay, committed } = settleEdit(overlays.current.get(nodeId), id);
      if (commit && committed) commitIssue(nodeId, committed);
      setLayers(nodeId, overlay);
    },
    [commitIssue, setLayers],
  );
  // A queued edit keeps its layer until the outbox has written it and the
  // refreshed row agrees; dropping it at the 202 made the field flip back to
  // the old value (the cache has not moved yet) while its spinner still showed
  // (v5 3.11). Several edits can be queued for one field.
  const queuedOverlays = useRef(new Map<string, { nodeId: string; ids: string[] }>());
  // Queued edits made with `quiet` (bulk edits): their outcome is not toasted.
  const quietIds = useRef(new Set<string>());
  // Queued edits whose caller wants to hear how they ended (`onLater`).
  const laterCallbacks = useRef(new Map<string, NonNullable<EditOptions["onLater"]>>());
  // Read through a ref: the map changes with every data load, and loadQueued
  // must not change with it (its effect would fetch the outbox each time).
  const byNodeIdRef = useRef(byNodeId);
  byNodeIdRef.current = byNodeId;
  const queuedRef = useRef(queued);
  queuedRef.current = queued;
  // Rows seen waiting in the outbox, by ID, and the edits this page sent (they
  // report themselves): what is left has nobody else to say how it ended.
  const waiting = useRef(new Map<string, Entry | null>());
  const sent = useRef(new Set<string>());
  const pendingCreates = useRef(meta.pendingCreates);
  pendingCreates.current = meta.pendingCreates;
  const openIssue = useOpenIssue();
  const openIssueRef = useRef(openIssue);
  openIssueRef.current = openIssue;

  const bump = useCallback((key: string, by: number) => {
    setPending((prev) => {
      const n = (prev.get(key) ?? 0) + by;
      const next = new Map(prev);
      if (n > 0) next.set(key, n);
      else next.delete(key);
      return next;
    });
  }, []);

  // After a reload: show the edits the outbox still holds, and watch them
  // until they're written.
  const loadQueued = useCallback(async () => {
    // Writes that went off while something was queued still have to be settled.
    if (!meta.writeMode && !queuedRef.current.size) return;
    const before = queuedRef.current;
    for (const p of pendingCreates.current ?? []) if (!waiting.current.has(p.id)) waiting.current.set(p.id, null);
    const res = await fetch("/api/outbox?mine=1", { cache: "no-store" }).catch(() => null);
    if (isUnauthorized(res) || !res?.ok) return;
    const { entries } = (await res.json()) as { entries: Entry[] };
    const keys = new Set(entries.filter(inFlight).map(entryKey));
    const lost = lostEntries(new Set(waiting.current.keys()), entries, (key) => sent.current.has(key) || formReports(key));
    const listed = new Set(entries.map((e) => e.id));
    // Written: a parent's list of sub-issues has the new one now.
    const written = [...waiting.current].filter(([id]) => !listed.has(id));
    for (const e of entries) if (!inFlight(e)) waiting.current.delete(e.id);
    for (const [id] of written) waiting.current.delete(id);
    for (const e of entries) if (inFlight(e)) waiting.current.set(e.id, e);
    // Something we were waiting for went through (or failed): fetch the new
    // data, then drop its overlay, so the row never shows a value in between.
    const gone = [...before].filter((k) => !keys.has(k));
    // An edit queued while this was read is not in the answer: keep watching it.
    setQueued((now) => new Set([...keys, ...[...now].filter((k) => !before.has(k))]));
    if (!gone.length && !lost.length && !written.length) return;
    // A queued add may be written now.
    refreshFrequentSoon();
    await refresh();
    // The server keys an edit by `<login>:<client id>`; done rows are not listed.
    const byClientId = new Map<string, Entry>();
    for (const e of entries) {
      const clientId = clientKey(e);
      if (clientId) byClientId.set(clientId, e);
    }
    for (const [, e] of written) {
      const parent = e?.op === "create" ? createDraft(e).parentNodeId : undefined;
      if (parent) announceChildrenChanged(parent);
    }
    const failed: Entry[] = lost.filter((e) => e.op !== "create");
    for (const e of lost) {
      if (e.op !== "create") continue;
      const number = madeNumber(e);
      const draft = createDraft(e);
      // The form is long gone: clicking the message opens the issue, or the form with its text again.
      if (number) toast({ message: createdWithProblem(number, e.error), open: { title: `Open #${number}`, run: () => openIssueRef.current(number), issue: number } });
      else toast({ message: `Couldn't create “${draft.title}”: ${e.error ?? e.status}. Click to open it in the form again.`, kind: "error", duration: 60_000, open: { title: "Open New Issue with this text", run: () => openCreateIssue(draft) } });
    }
    for (const k of gone) {
      const o = queuedOverlays.current.get(k);
      if (!o) continue;
      // The refreshed row has it; edits still in flight stay on top. A failed
      // or conflicting edit never reached GitHub, so its layer just goes.
      for (const id of o.ids) {
        settle(o.nodeId, id, false);
        const entry = byClientId.get(id);
        const bad = !!entry && (entry.status === "failed" || entry.status === "conflict");
        if (!bad && k === fieldKey(o.nodeId, "body")) announceBodySettled(o.nodeId);
        // Quiet edits (bulk) are reported by their caller, through onLater.
        if (bad && !quietIds.current.has(id)) failed.push(entry!);
        laterCallbacks.current.get(id)?.(bad ? (entry!.status as LaterOutcome) : "done", bad ? entry!.error : null);
        laterCallbacks.current.delete(id);
        quietIds.current.delete(id);
      }
      queuedOverlays.current.delete(k);
    }
    // A queued edit that ended badly used to vanish without a word: the value
    // flipped back and nothing said why. Every one is reported, not only the last.
    if (!failed.length) return;
    const conflict = failed.find((e) => e.status === "conflict" && e.field && byNodeIdRef.current.has(e.issueNodeId));
    if (conflict) setConflict({ issue: byNodeIdRef.current.get(conflict.issueNodeId)!, field: conflict.field as EditField, next: conflict.next, remote: conflict.remote ?? null });
    const rest = failed.filter((e) => e !== conflict);
    if (!rest.length) return;
    const where = rest
      .map((e) => byNodeIdRef.current.get(e.issueNodeId))
      .filter((i): i is ClientIssue => !!i)
      .map((i) => ` #${i.number}`)
      .join(",");
    toast({ message: `Couldn't save${where}: ${rest[0]!.error ?? rest[0]!.status}`, kind: "error" });
  }, [meta.writeMode, refresh, settle, toast]);
  useEffect(() => {
    void loadQueued();
  }, [loadQueued]);
  // A create the form left to the outbox: watch it too.
  const creating = (meta.pendingCreates?.length ?? 0) > 0;
  useEffect(() => {
    if (creating) void loadQueued();
  }, [creating, loadQueued]);
  useEffect(() => void loadFrequent(), []);
  // Only while something is queued; not in a hidden tab, not after the session expired.
  usePoll(loadQueued, { every: POLL_MS, enabled: queued.size > 0, immediate: false });

  const edit = useCallback(
    async (issue: ClientIssue, field: EditField, next: unknown, opts: EditOptions = {}): Promise<EditOutcome> => {
      if (!meta.writeMode) {
        if (!opts.quiet) toast({ message: meta.editOffReason ?? EDITING_OFF });
        return "refused";
      }
      if (field === "state" && next === "closed" && meta.closeBlocked) {
        if (!opts.quiet) toast({ message: `Can't close here: ${meta.closeBlocked}`, kind: "error" });
        return "refused";
      }
      const w = wireIssue(issue.nodeId);
      if (!w) return "refused";
      const id = crypto.randomUUID();
      sent.current.add(id);
      const key = fieldKey(issue.nodeId, field);
      setLayers(issue.nodeId, pushEdit(overlays.current.get(issue.nodeId), w, { id, field, next }));
      bump(key, 1);
      const body = editRequest(issue, field, next, id);
      if (opts.base !== undefined) body.base = opts.base;
      // Not endless: past this the request may still land, so the edit is
      // treated as queued and the poll below settles it.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), EDIT_TIMEOUT_MS);
      let timedOut = false;
      const res = await fetch(`/api/issues/${issue.number}/edit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal }).catch(() => {
        timedOut = ctrl.signal.aborted;
        return null;
      });
      const out = (await res?.json().catch(() => null)) as { entry?: Entry; error?: string } | null;
      clearTimeout(timer);
      bump(key, -1);
      if (timedOut) {
        if (opts.quiet) quietIds.current.add(id);
        if (opts.onLater) laterCallbacks.current.set(id, opts.onLater);
        const q = queuedOverlays.current.get(key);
        queuedOverlays.current.set(key, { nodeId: issue.nodeId, ids: [...(q?.ids ?? []), id] });
        setQueued((prev) => new Set(prev).add(key));
        if (!opts.quiet) toast({ message: "GitHub is slow to answer. Still saving; Deska will update when it's done." });
        return "pending";
      }
      if (isUnauthorized(res)) {
        rollback(issue.nodeId, id);
        return "failed";
      }
      if (res?.status === 200 || res?.status === 202) {
        if (res.status === 202) {
          // The outbox has it and will write it later: keep the overlay (see above).
          if (opts.quiet) quietIds.current.add(id);
          if (opts.onLater) laterCallbacks.current.set(id, opts.onLater);
          const q = queuedOverlays.current.get(key);
          queuedOverlays.current.set(key, { nodeId: issue.nodeId, ids: [...(q?.ids ?? []), id] });
          setQueued((prev) => new Set(prev).add(key));
          return "pending";
        }
        // Written: the value is final, so it goes into the loaded row itself.
        settle(issue.nodeId, id, true);
        if (field === "body") announceBodySettled(issue.nodeId);
        if (isAdd(field, next)) refreshFrequentSoon();
        return "done";
      }
      // Anything else puts the old value back: the loaded row was never
      // changed, so dropping this edit's layer is the rollback.
      rollback(issue.nodeId, id);
      if (res?.status === 409 && out?.entry?.status === "conflict") {
        if (!opts.quiet) setConflict({ issue, field, next, remote: out.entry.remote ?? null });
        return "conflict";
      }
      if (!opts.quiet) toast({ message: `Couldn't save: ${out?.error ?? out?.entry?.error ?? (res ? `HTTP ${res.status}` : "network error")}`, kind: "error" });
      return "failed";
    },
    [meta.writeMode, meta.editOffReason, meta.closeBlocked, wireIssue, setLayers, rollback, settle, bump, toast],
  );

  const value = useMemo<EditsCtx>(
    () => ({
      isPending: (nodeId, field) => pending.has(fieldKey(nodeId, field)) || queued.has(fieldKey(nodeId, field)),
      edit,
      disabledReason: meta.writeMode ? null : (meta.editOffReason ?? EDITING_OFF),
      whenOn: (action) => (meta.writeMode ? action() : toast({ message: meta.editOffReason ?? EDITING_OFF })),
    }),
    [pending, queued, edit, toast, meta.writeMode, meta.editOffReason],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <ConflictDialog
        conflict={conflict}
        meta={meta}
        issueOf={(n) => byNodeId.get(n)}
        onClose={() => setConflict(null)}
        onKeepTheirs={(c) => {
          // GitHub wins: show its value now. The server re-read the issue on
          // the conflict, so the next background refresh agrees; refetching
          // right away could hit an instance still serving its older model.
          const w = wireIssue(c.issue.nodeId);
          if (w) commitIssue(c.issue.nodeId, wirePatch(w, c.field, c.remote));
          if (c.field === "body") announceBodySettled(c.issue.nodeId);
          setConflict(null);
        }}
        onOverwrite={(c) => {
          setConflict(null);
          // Same value, with what GitHub holds now as the base.
          const fresh = byNodeId.get(c.issue.nodeId) ?? c.issue;
          void edit(fresh, c.field, c.next, { base: c.remote });
        }}
      />
    </Ctx.Provider>
  );
}

function ConflictDialog({
  conflict,
  meta,
  onClose,
  onKeepTheirs,
  onOverwrite,
  issueOf,
}: {
  conflict: Conflict | null;
  meta: ClientMeta;
  issueOf: (nodeId: string) => ClientIssue | undefined;
  onClose: () => void;
  onKeepTheirs: (c: Conflict) => void;
  onOverwrite: (c: Conflict) => void;
}) {
  const c = conflict;
  const label = c ? (c.field === "state" ? "State" : c.field === "body" ? "Description" : c.field[0]!.toUpperCase() + c.field.slice(1)) : "";
  // A description is compared as text, one above the other; anything else is a word or two.
  const long = c?.field === "body";
  const value = long ? "max-h-[26dvh] overflow-y-auto whitespace-pre-wrap rounded-md bg-bg px-2.5 py-2 [overflow-wrap:anywhere]" : "[overflow-wrap:anywhere]";
  return (
    <Dialog open={c != null} onClose={onClose} label="Edit Conflict" width={long ? 640 : 440}>
      {c && (
        <div className="p-4">
          {/* The re-read doesn't say who made the change. */}
          <p className="text-dmd font-semibold">Changed on GitHub by someone</p>
          <p className="mt-1 text-muted">
            {label} of #{c.issue.number} changed since you opened it.
          </p>
          <dl className={`mt-3 text-dsm ${long ? "space-y-1.5" : "grid grid-cols-[auto_1fr] gap-x-3 gap-y-1"}`}>
            <dt className="text-faint">Theirs</dt>
            <dd data-testid="conflict-theirs" tabIndex={long ? 0 : undefined} className={value}>{valueText(meta, c.field, c.remote, issueOf)}</dd>
            <dt className="text-faint">Yours</dt>
            <dd data-testid="conflict-yours" tabIndex={long ? 0 : undefined} className={value}>{valueText(meta, c.field, c.next, issueOf)}</dd>
          </dl>
          <div className="mt-4 flex justify-end gap-1.5">
            <button type="button" onClick={() => onKeepTheirs(c)} className={btn.outline}>
              Keep Theirs
            </button>
            <button type="button" onClick={() => onOverwrite(c)} className={btn.primary}>
              Overwrite
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
