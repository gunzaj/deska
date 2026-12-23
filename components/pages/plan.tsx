"use client";

// Release planning (IMPROVEMENTS F1): the current and the next Release side by
// side, their load by Team and person, and what is left over from Releases that
// have ended. With writes on, leftovers move to the next Release one by one or
// in bulk through the W1 outbox; with writes off the page gives a GitHub search.
// Picking leftovers previews the load they add to the next Release, also with
// writes off: nothing moves until "Move".
// The viewer's default team (§4.2) scopes all of it, what "Move all" moves too.
import Link from "next/link";
import { EDITING_OFF } from "@/lib/client/edit";
import { useMemo, useState } from "react";
import { bulkEdit, describeChange, lateTally, lateText, type BulkChange } from "@/lib/client/bulk";
import { encodeState, primaryDimension, runExplorer } from "@/lib/client/explorer";
import { scopeFilter } from "@/lib/client/team-scope";
import type { Filter } from "@/lib/views/view";
import { formatDate, lastDay, plainName } from "@/lib/client/format";
import { carryOver, githubSearch, githubSearchUrl, previewLoad, releaseLoad, type LoadPreview, type LoadRow, type PreviewRow, type ReleaseLoad } from "@/lib/client/planning";
import { PRESETS } from "@/lib/client/presets";
import type { ClientIssue, DimKey } from "@/lib/client/types";
import { DefaultScopeChip } from "../app/default-scope-chip";
import { useAppData } from "../app/provider";
import { Page } from "../app/shell";
import { useDefaultScope } from "../app/team-scope";
import { Icon } from "../icons";
import { useIssueEdits } from "../issue/edits";
import { EmptyHint } from "../props";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { useToast } from "../ui/toast";
import { useOpenIssue } from "../app/open-issue";
import { useCells } from "../explorer/cells";

/** Not there yet, so hatched, and in the open share's grey: the accent and green would read as done. */
const HATCH = "repeating-linear-gradient(135deg, var(--fg-faint) 0 2px, transparent 2px 5px)";
/** A bar grows as leftovers are ticked, but not when a key did it (§4.12). */
const GROW = "transition-[width] duration-[var(--dur-3)] [html[data-input=keyboard]_&]:transition-none";

function Bars({ rows, href, title }: { rows: (LoadRow | PreviewRow)[]; href: (r: LoadRow) => string; title: string }) {
  const extraOf = (r: LoadRow | PreviewRow) => ("extra" in r ? r.extra : 0);
  const max = Math.max(1, ...rows.map((r) => r.open + r.closed + extraOf(r)));
  if (!rows.length) return <p className="text-dsm text-faint">Nothing planned.</p>;
  return (
    <ul aria-label={title} className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.key}>
          <Link href={href(r)} className="group flex items-center gap-2 text-dsm">
            <span className="w-32 shrink-0 truncate text-muted group-hover:text-fg">{plainName(r.label) || r.label}</span>
            <span className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-active" aria-hidden>
              <span className={`h-full bg-faint ${GROW}`} style={{ width: `${(r.open / max) * 100}%` }} />
              {"extra" in r && <span className={`h-full ${GROW}`} data-plan-extra-bar style={{ width: `${(r.extra / max) * 100}%`, background: HATCH }} />}
              <span className={`h-full ${GROW}`} style={{ width: `${(r.closed / max) * 100}%`, background: "var(--closed)" }} />
            </span>
            <span className="w-16 shrink-0 text-right tabular-nums text-faint">
              {r.open} open{r.closed ? ` · ${r.closed}` : ""}
            </span>
            {"extra" in r && (
              <span className="w-7 shrink-0 text-right font-semibold tabular-nums text-fg" data-plan-extra={r.label} title={r.extra ? `${r.extra} more with the selected issues` : undefined}>
                {r.extra ? `+${r.extra}` : ""}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const exploreUrl = (releaseId: string, extra: { field: DimKey | "assignee"; values: string[] } | null) =>
  `/issues?s=${encodeState({ ...PRESETS.all, filters: [{ field: "release", op: "in", values: [releaseId] }, ...(extra ? [{ field: extra.field, op: "in" as const, values: extra.values }] : [])] as Filter[] })}`;

function LoadColumn({ load, label, preview }: { load: ReleaseLoad | LoadPreview; label: string; /** Said under the counts while leftovers can be picked. */ preview?: string }) {
  const { release: r } = load;
  const first = primaryDimension(useAppData().data.meta);
  const { scope } = useDefaultScope();
  // With one team on the page, "By Team" is one bar that says the total again.
  const dim = first && scope?.dimension.id === first.id ? null : first;
  return (
    <section aria-label={`${label}: Release ${r.title}`} data-plan-release={r.id} className="min-w-0 rounded-xl border border-line bg-surface p-4">
      <p className="text-dxs font-semibold uppercase tracking-wide text-faint">{label}</p>
      <h2 className="mt-0.5 flex items-center gap-2 text-dmd font-semibold">
        <Link href={`/releases/${r.id}`} className="hover:underline">
          Release {r.title}
        </Link>
      </h2>
      <p className="mt-0.5 text-dxs text-faint">
        {formatDate(r.startDate)} – {formatDate(lastDay(r.endDate))}
      </p>
      <p className="mt-3 text-dsm text-muted" data-plan-counts>
        <span className="text-dlg font-medium tabular-nums text-fg">{load.total}</span> issues · {load.open} open · {load.closed} closed
        {load.unassigned > 0 && <span className="text-warning"> · {load.unassigned} open unassigned</span>}
      </p>
      {preview && (
        <p className="mt-0.5 text-dxs text-faint" data-plan-preview>
          {preview}
        </p>
      )}
      {dim && (
        <>
          <h3 className="mb-1.5 mt-4 text-dxs font-semibold text-muted">By {dim.name}</h3>
          <Bars rows={load.byDim} title={`Release ${r.title} by ${dim.name}`} href={(row) => exploreUrl(r.id, row.key === "__none" ? null : { field: dim.key, values: [row.key] })} />
        </>
      )}
      <h3 className="mb-1.5 mt-4 text-dxs font-semibold text-muted">By assignee</h3>
      <Bars rows={load.byAssignee} title={`Release ${r.title} by assignee`} href={(row) => exploreUrl(r.id, { field: "assignee", values: [row.label] })} />
    </section>
  );
}

export function ReleasePlanPage() {
  const { data, release } = useAppData();
  const { meta } = data;
  const { scope, setOff } = useDefaultScope();
  const issues = useMemo(() => (scope ? runExplorer(data.issues, [scopeFilter(scope)], [], meta) : data.issues), [data.issues, scope, meta]);
  const team = scope ? plainName(scope.name) || scope.name : null;
  const { edit, disabledReason } = useIssueEdits();
  const { toast } = useToast();
  const openIssue = useOpenIssue();
  const c = useCells();
  const current = meta.currentReleaseId ? release(meta.currentReleaseId) : undefined;
  const next = meta.nextReleaseId ? release(meta.nextReleaseId) : undefined;
  const loads = useMemo(() => ({ current: current && releaseLoad(issues, current, meta), next: next && releaseLoad(issues, next, meta) }), [issues, current, next, meta]);
  const left = useMemo(() => carryOver(issues, meta), [issues, meta]);
  const leftInAll = useMemo(() => (scope ? carryOver(data.issues, meta).length : left.length), [scope, data.issues, meta, left]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirm, setConfirm] = useState<{ list: ClientIssue[]; text: string } | null>(null);
  const canWrite = meta.writeMode && !disabledReason && !!next;
  const numbers = left.map((i) => i.number);
  // Why the move buttons are disabled, shown next to them (§4.5).
  const planOffReason = !meta.writeMode ? (meta.editOffReason ?? EDITING_OFF) : (disabledReason ?? (next ? "" : "There is no next Release to move into"));

  const change: BulkChange | null = next ? { kind: "set", field: "release", value: next.id, valueLabel: `Release ${next.title}` } : null;

  const move = async (list: ClientIssue[]) => {
    if (!change || !list.length) return;
    const todo = list.map((i) => ({ i, e: bulkEdit(i, change) })).filter((x) => x.e);
    const failed: ClientIssue[] = [];
    const what = `Move to Release ${next!.title}`;
    // Moves the server queued finish later; report how they ended, once.
    const late = lateTally<ClientIssue>((lateFailed, saved) =>
      toast(
        lateFailed.length
          ? { kind: "error", message: lateText(what, lateFailed.map((f) => ({ number: f.item.number, error: f.error })), saved), duration: 20_000 }
          : { message: lateText(what, [], saved) },
      ),
    );
    setProgress({ done: 0, total: todo.length });
    let n = 0;
    let queued = 0;
    for (const { i, e } of todo) {
      const t = late.track(i);
      const outcome = await edit(i, "release", e!.next, { quiet: true, onLater: t.onLater });
      if (outcome === "pending") queued++;
      else t.notQueued();
      if (outcome !== "done" && outcome !== "pending") failed.push(i);
      setProgress({ done: ++n, total: todo.length });
    }
    setProgress(null);
    setPicked(new Set());
    const saving = queued ? ` (${queued} still saving to GitHub)` : "";
    toast(
      failed.length
        ? { kind: "error", message: `${todo.length - failed.length} of ${todo.length} moved${saving}, ${failed.length} failed (${failed.map((f) => `#${f.number}`).join(", ")})` }
        : { message: `Moved ${todo.length} issue${todo.length === 1 ? "" : "s"} to Release ${next!.title}${saving}` },
    );
    late.close();
  };

  const ask = (list: ClientIssue[]) => {
    if (!change || !list.length) return;
    // Over 50 issues asks first, stating the count and the change (SPEC §5).
    if (list.length > 50) setConfirm({ list, text: `${describeChange(change)} on ${list.length} issues?` });
    else void move(list);
  };

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const chosen = left.filter((i) => picked.has(i.nodeId));
  // The next Release as it would be with the ticked leftovers in it (§4.5).
  const preview = loads.next && left.length > 0 ? previewLoad(loads.next, chosen, meta, left) : null;
  const more = preview?.byAssignee.filter((r) => r.extra > 0) ?? [];

  return (
    <Page title="Release Planning" icon={<Icon name="rocket" size={15} />} actions={<><DefaultScopeChip /><Link href="/releases" className={btn.ghost}>All Releases</Link></>}>
      <div className="space-y-8 p-4 md:p-6">
        <div className="grid gap-4 md:grid-cols-2">
          {loads.current ? <LoadColumn load={loads.current} label="Current" /> : <EmptyHint size="sm" icon="calendar" title="No current Release" hint="The project has no iteration that includes today." action={<Link href="/releases" className={btn.outline}>All Releases</Link>} />}
          {loads.next ? <LoadColumn load={preview ?? loads.next} label="Next" preview={preview ? (chosen.length ? `With ${chosen.length} selected: ${preview.open} → ${preview.open + preview.extra} open` : "Select leftovers below to see what they would add.") : undefined} /> : <EmptyHint size="sm" icon="calendar" title="No next Release yet" hint="Planned issues will show here once the project has the next iteration." action={<Link href="/releases" className={btn.outline}>All Releases</Link>} />}
        </div>

        <section aria-label="Carry-over">
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <h2 className="text-dsm font-semibold text-muted">Carry-over</h2>
            <span className="text-dxs text-faint" data-carry-count>
              {left.length} open issue{left.length === 1 ? "" : "s"} in Releases that have ended
              {team && ` · ${team} · ${left.length} / ${leftInAll} (filtered)`}
            </span>
            <span className="flex-1" />
            {preview && (
              <button type="button" className={btn.ghost} data-carry-all onClick={() => setPicked(chosen.length === left.length ? new Set() : new Set(left.map((i) => i.nodeId)))}>
                {chosen.length === left.length ? "Select None" : "Select All"}
              </button>
            )}
            {left.length > 0 && !canWrite && (
              <>
                <a href={githubSearchUrl(meta.repo, numbers)} target="_blank" rel="noopener noreferrer" className={btn.ghost}>
                  <Icon name="external" size={13} /> Search on GitHub
                </a>
                <button type="button" className={btn.ghost} onClick={() => void navigator.clipboard?.writeText(githubSearch(meta.repo, numbers))}>
                  <Icon name="link" size={13} /> Copy as GitHub Search
                </button>
              </>
            )}
            {left.length > 0 && !canWrite && (
              <button type="button" disabled data-planning-disabled title={planOffReason} className={btn.outline}>
                <Icon name="lock" size={12} /> {next ? `Move all ${left.length} to Release ${next.title}` : "Move all to the next Release"}
              </button>
            )}
            {left.length > 0 && canWrite && (
              <button type="button" className={btn.outline} disabled={!!progress} onClick={() => ask(chosen.length ? chosen : left)}>
                {progress ? `${progress.done} / ${progress.total}` : chosen.length ? `Move ${chosen.length} selected to Release ${next!.title}` : `Move all ${left.length} to Release ${next!.title}`}
              </button>
            )}
          </div>
          {left.length === 0 && leftInAll > 0 ? (
            <EmptyHint
              icon="circleCheck"
              title={`Nothing left over for ${team}`}
              hint={`${leftInAll} open issue${leftInAll === 1 ? " is" : "s are"} left over outside your default ${scope!.dimension.name}.`}
              action={
                <button type="button" className={btn.outline} onClick={() => setOff(true)}>
                  Show All
                </button>
              }
            />
          ) : left.length === 0 ? (
            <EmptyHint icon="circleCheck" title="Nothing left over" hint="Every open issue is in a Release that is current or still ahead." action={<Link href="/releases" className={btn.outline}>All Releases</Link>} />
          ) : (
            <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-surface">
              {left.map((i) => (
                <li key={i.nodeId} data-carry-row={i.number} className="flex min-h-10 items-center gap-3 px-3 py-1.5 text-dsm">
                  {preview && <input type="checkbox" aria-label={`Select #${i.number}`} checked={picked.has(i.nodeId)} onChange={() => toggle(i.nodeId)} className="size-3.5 accent-brand" />}
                  {c.status(i)}
                  <span className="w-14 shrink-0">{c.id(i)}</span>
                  <button type="button" data-tab-issue={i.number} onClick={() => openIssue(i.number)} className="min-w-0 flex-1 truncate text-left hover:underline">
                    {i.title}
                  </button>
                  <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
                    {c.priority(i)}
                    {c.release(i)}
                    {c.assignee(i)}
                  </span>
                  {canWrite && (
                    <button type="button" className={btn.ghost} disabled={!!progress} onClick={() => ask([i])} aria-label={`Move #${i.number} to Release ${next!.title}`}>
                      Move to Next
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {preview && chosen.length > 0 && (
            // Sticks to the bottom: the bars are out of sight while a long list is ticked.
            <div role="status" data-plan-preview-bar className="sticky bottom-3 z-10 mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl bg-popover px-4 py-2.5 text-dsm shadow-pop">
              <span className="font-semibold">
                {chosen.length} selected
              </span>
              <span className="tabular-nums text-muted">
                Release {next!.title}: {preview.open} → {preview.open + preview.extra} open
              </span>
              <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-dxs text-muted">
                {more.slice(0, 5).map((r) => (
                  <span key={r.key} className="tabular-nums">
                    {r.label} <span className="font-semibold text-fg">+{r.extra}</span>
                  </span>
                ))}
                {more.length > 5 && <span className="text-faint">and {more.length - 5} more</span>}
                {preview.extraUnassigned > 0 && <span className="text-warning">{preview.extraUnassigned} unassigned</span>}
              </span>
              <button type="button" className={btn.ghost} onClick={() => setPicked(new Set())}>
                Clear
              </button>
              {canWrite ? (
                <button type="button" className={btn.outline} disabled={!!progress} onClick={() => ask(chosen)}>
                  {progress ? `${progress.done} / ${progress.total}` : "Move Selected"}
                </button>
              ) : (
                <span className="text-dxs text-faint">Preview only</span>
              )}
            </div>
          )}
          {left.length > 0 && !canWrite && <p className="mt-2 text-dxs text-faint" data-plan-off-reason>{planOffReason}. Move these on GitHub, or use the search above to find them there.</p>}
        </section>
      </div>
      <Dialog open={confirm !== null} onClose={() => setConfirm(null)} label="Confirm Move" width={420}>
        <div className="p-4">
          <p className="text-dmd font-semibold">{confirm?.text}</p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className={btn.ghost} onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              type="button"
              className={btn.primary}
              onClick={() => {
                const list = confirm!.list;
                setConfirm(null);
                void move(list);
              }}
            >
              Move
            </button>
          </div>
        </div>
      </Dialog>
    </Page>
  );
}
