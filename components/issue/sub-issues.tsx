"use client";

// Parent progress and the live children list in the issue panel (§4.4).
// Progress is GitHub's own count; the list is fetched live and paged, so
// children outside the cache and in other repositories show too.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Spinner } from "../ui/spinner";
import { Skeleton } from "../ui/skeleton";
import { selfAndAncestors } from "@/lib/client/relations";
import { parseIssueNumber } from "@/lib/views/issue-number";
import { PROGRESS_TOOLTIP, progressText, subProgress } from "@/lib/client/progress";
import type { ClientIssue } from "@/lib/client/types";
import type { SubIssueItem } from "@/lib/server/sub-issues";
import { useAppData } from "../app/provider";
import { PEEK_PARAM, useOpenIssue } from "../app/open-issue";
import { Icon } from "../icons";
import { StatusIcon } from "../props";
import { useIssueEdits } from "./edits";
import { announceChildrenChanged, onChildrenChanged } from "@/lib/client/issue-events";
import { BreakdownDialog } from "./breakdown";
import { openCreateIssue } from "./create-issue";
import { IssuePicker } from "./relationships";

type Page = { items: SubIssueItem[]; total: number; nextCursor: string | null };
type Load = { items: SubIssueItem[]; total: number | null; cursor: string | null; done: boolean; loading: boolean; failed: boolean };
const EMPTY: Load = { items: [], total: null, cursor: null, done: false, loading: true, failed: false };

/** Pages through `/sub-issues` until the end or the first failure; `retry` continues where it stopped. */
function useSubIssues(number: number) {
  const [state, setState] = useState<Load>(EMPTY);
  const ref = useRef<Load>(EMPTY);
  const run = useCallback(
    async (from: Load, signal: AbortSignal) => {
      let cur: Load = { ...from, loading: true, failed: false };
      setState(cur);
      ref.current = cur;
      while (!cur.done) {
        const url = `/api/issues/${number}/sub-issues${cur.cursor ? `?after=${encodeURIComponent(cur.cursor)}` : ""}`;
        const page = await fetch(url, { signal, cache: "no-store" })
          .then(async (r) => (r.ok ? ((await r.json()) as Page) : null))
          .catch(() => null);
        if (signal.aborted) return;
        if (!page) {
          cur = { ...cur, loading: false, failed: true };
          break;
        }
        cur = { items: [...cur.items, ...page.items], total: page.total, cursor: page.nextCursor, done: page.nextCursor == null, loading: !!page.nextCursor, failed: false };
        setState(cur);
        ref.current = cur;
      }
      setState({ ...cur, loading: false });
      ref.current = { ...cur, loading: false };
    },
    [number],
  );
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    void run(EMPTY, c.signal);
    return () => c.abort();
  }, [run]);
  const retry = useCallback(() => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    // After a failed page, continue where it stopped. A list that ended short
    // of GitHub's count has no next page to continue with: read it again.
    void run(ref.current.done ? EMPTY : ref.current, c.signal);
  }, [run]);
  /** Read the whole list again (after adding or removing a sub-issue). */
  const reload = useCallback(() => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    void run(EMPTY, c.signal);
  }, [run]);
  return { ...state, retry, reload };
}

export function SubIssues({ issue }: { issue: ClientIssue }) {
  const [breaking, setBreaking] = useState(false);
  // Beside the list, not in it: the list changes shape when the first sub-issue
  // arrives, and that must not restart a dialog that is still creating the rest.
  return (
    <>
      <SubIssueList issue={issue} onBreakDown={() => setBreaking(true)} />
      <BreakdownDialog key={issue.nodeId} issue={issue} open={breaking} onClose={() => setBreaking(false)} />
    </>
  );
}

function SubIssueList({ issue, onBreakDown }: { issue: ClientIssue; onBreakDown: () => void }) {
  const open = useOpenIssue();
  const { option, data, byNodeId } = useAppData();
  const { edit, isPending, disabledReason } = useIssueEdits();
  const p = subProgress(issue);
  const live = useSubIssues(issue.number);
  // The child open in the side panel gets the same filled row as in the lists.
  const peeked = parseIssueNumber(useSearchParams().get(PEEK_PARAM));
  // The issue, its parents (a loop) and its current children can't be added.
  // Nor can an issue that has another parent: adding it here would move it
  // without a word. Its own "Change or Remove Parent" does that in the open.
  const exclude = useMemo(() => {
    const s = selfAndAncestors(byNodeId, issue.nodeId);
    for (const x of live.items) s.add(x.nodeId);
    for (const i of data.issues) if (i.parentNodeId) s.add(i.nodeId);
    return s;
  }, [byNodeId, data.issues, issue.nodeId, live.items]);
  const change = async (added: string[], removed: string[]) => {
    // Told by issue: another one may be open by the time GitHub answers.
    const changed = () => announceChildrenChanged(issue.nodeId);
    const out = await edit(issue, "subIssues", { added, removed }, { onLater: changed });
    if (out !== "pending") changed();
  };
  const { reload } = live;
  useEffect(() => onChildrenChanged(issue.nodeId, reload), [issue.nodeId, reload]);
  const small = `flex h-6 items-center gap-1 rounded-md px-1.5 text-dsm text-muted ${disabledReason ? "cursor-default" : "hover:bg-hover active:bg-active hover:text-fg"}`;
  const add = (
    <span className="flex flex-wrap items-center gap-0.5">
      <button type="button" aria-disabled={disabledReason ? true : undefined} title={disabledReason ?? "Write several sub-issues at once"} onClick={() => !disabledReason && onBreakDown()} className={small}>
        <Icon name="layers" size={12} /> Break Down…
      </button>
      <button type="button" aria-disabled={disabledReason ? true : undefined} title={disabledReason ?? "Create one issue under this one"} onClick={() => !disabledReason && openCreateIssue({ parentNodeId: issue.nodeId })} className={small}>
        <Icon name="plus" size={12} /> New Sub-issue…
      </button>
      <IssuePicker label="Add Existing Issue" exclude={exclude} onPick={(id) => void change([id], [])}>
        <Icon name="link" size={12} /> Add Existing
      </IssuePicker>
    </span>
  );
  if (p.kind === "none" && !live.items.length) {
    // Nothing to list: offer to add some where edits are possible, else nothing.
    return disabledReason || live.loading ? null : <div data-sub-issues-add className="-mt-2 flex">{add}</div>;
  }
  const nStatus = data.meta.fields.status.length;
  const total = live.total ?? (p.kind === "counted" ? p.total : null);
  const partial = !live.loading && (live.failed || (total != null && live.items.length < total));
  const sorted = [...live.items].sort((a, b) => (a.state === b.state ? a.number - b.number : a.state === "open" ? -1 : 1));
  return (
    <section aria-label="Sub-issues" data-sub-issues className="border-t border-line-soft pt-4">
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-dsm font-semibold">
        Sub-issues
        <span className="font-normal tabular-nums text-faint" title={p.kind === "counted" ? PROGRESS_TOOLTIP : undefined} data-sub-progress={p.kind}>
          {progressText(p)}
        </span>
        {p.kind === "counted" ? (
          <span role="progressbar" aria-label="Sub-issues completed" aria-valuenow={p.done} aria-valuemax={p.total} className="h-1.5 min-w-12 max-w-40 flex-1 overflow-hidden rounded-full bg-active" title={PROGRESS_TOOLTIP}>
            <span className="block h-full rounded-full bg-ok" style={{ width: `${p.pct}%` }} />
          </span>
        ) : null}
        {isPending(issue.nodeId, "subIssues") && <Spinner label="Saving" />}
        <span className="ml-auto font-normal">{add}</span>
      </h3>
      {live.loading && !live.items.length ? (
        <div role="status" aria-label="Loading sub-issues" className="overflow-hidden rounded-lg border border-line">
          {[68, 52, 60].map((w) => (
            <div key={w} className="flex h-9 items-center gap-2.5 border-b border-line-soft px-3 last:border-b-0">
              <Skeleton className="size-3.5 shrink-0 rounded-full" />
              <Skeleton className="h-2.5 w-10 shrink-0" />
              <Skeleton className="h-3" style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      ) : null}
      {sorted.length ? (
        <ul className="overflow-hidden rounded-lg border border-line">
          {sorted.map((s) => {
            const status = option("status", s.statusOptionId);
            const external = s.repo.toLowerCase() !== data.meta.repo.toLowerCase();
            const isPeeked = !external && s.number === peeked;
            return (
              <li
                key={s.nodeId}
                className="flex h-9 items-center gap-2.5 border-b border-line-soft px-3 last:border-b-0 hover:bg-hover active:bg-active"
                data-sub-issue={s.number}
                data-peeked={isPeeked ? "" : undefined}
                aria-current={isPeeked ? "true" : undefined}
              >
                <span title={s.state === "closed" ? "Closed" : (status?.name ?? "No status")}>
                  <StatusIcon option={status} total={nStatus} state={s.state} stateReason={s.stateReason} />
                </span>
                <span className="w-14 shrink-0 text-dxs tabular-nums text-faint">#{s.number}</span>
                {external ? (
                  <a href={s.url} target="_blank" rel="noreferrer" className={`min-w-0 flex-1 truncate ${s.state === "closed" ? "text-muted line-through decoration-faint" : ""}`} title={s.repo}>
                    {s.title}
                  </a>
                ) : (
                  <button type="button" data-tab-issue={s.number} onClick={() => open(s.number)} className={`min-w-0 flex-1 truncate text-left ${s.state === "closed" ? "text-muted line-through decoration-faint" : ""}`}>
                    {s.title}
                  </button>
                )}
                {status ? <span className="hidden max-w-[28%] truncate text-dxs text-faint @min-[28rem]:inline">{status.name}</span> : null}
                <a href={s.url} target="_blank" rel="noreferrer" aria-label={`Open #${s.number} on GitHub`} title="Open on GitHub" className="shrink-0 text-faint hover:text-fg">
                  <Icon name="external" size={13} />
                </a>
                {byNodeId.has(s.nodeId) ? (
                  <button
                    type="button"
                    aria-label={`Remove sub-issue #${s.number}`}
                    aria-disabled={disabledReason ? true : undefined}
                    title={disabledReason ?? "Remove sub-issue (the issue itself stays)"}
                    onClick={() => !disabledReason && void change([], [s.nodeId])}
                    className="shrink-0 text-faint hover:text-fg"
                  >
                    <Icon name="x" size={12} />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {partial ? (
        <p role="status" className="mt-1.5 flex items-center gap-2 text-dsm text-muted" data-sub-issues-partial>
          Showing {live.items.length} of {total ?? "?"} — couldn&apos;t load the rest
          <button type="button" onClick={live.retry} className="rounded px-1.5 text-brand-text hover:underline">
            Retry
          </button>
        </p>
      ) : null}
    </section>
  );
}
