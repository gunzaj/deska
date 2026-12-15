"use client";

// Bulk edit's action bar (IMPROVEMENTS W4, SPEC §3 backlog). The change is
// sent as one outbox row per issue, one after another (the outbox writes a
// user's edits serially anyway), with progress "12 / 80" and a summary toast
// that can filter the list to the issues that failed. Over 50 issues asks
// first, stating the count and the change (SPEC §5).
import { useEffect, useRef, useState } from "react";
import { Spinner } from "../ui/spinner";
import { bulkConfirmText, bulkEdit, describeChange, lateTally, lateText, queuedText, type BulkChange, type BulkSetField } from "@/lib/client/bulk";
import { dimensionOf, sprintOn } from "@/lib/client/explorer";
import { rankChoices } from "@/lib/client/frequent";
import { isDimKey } from "@/lib/sync/field-map";
import { releaseChoices } from "@/lib/client/today";
import type { ClientIssue, ClientMeta, DimKey } from "@/lib/client/types";
import { useAppData } from "../app/provider";
import { Icon, type IconName } from "../icons";
import { useIssueEdits } from "../issue/edits";
import { useFrequentChoices } from "../issue/use-frequent";
import { Avatar, OptionDot, PriorityIcon, StatusIcon } from "../props";
import { Dialog } from "../ui/dialog";
import { PickList, Popover, btn, type PickItem } from "../ui/popover";
import { useToast } from "../ui/toast";

const NONE = "__none";

/** The Issue menu acting on the ticked rows: open one of the bar's menus, or make a choice in one. */
export const BULK_EVENT = "deska:bulk";
export type BulkRequest = { menu: "status" | "priority" | "release" | "assign"; choose?: string };
export function requestBulk(detail: BulkRequest) {
  window.dispatchEvent(new CustomEvent<BulkRequest>(BULK_EVENT, { detail }));
}

type Menu = "status" | "priority" | "release" | "label+" | "label-" | "assign" | "unassign" | DimKey;

/** The bulk menus: fixed fields, then one per mapped dimension; Release only with a Sprint field (§4.1). */
function menusFor(meta: ClientMeta): { id: Menu; label: string; icon: IconName }[] {
  return [
    { id: "status", label: "Status", icon: "circleDot" },
    { id: "priority", label: "Priority", icon: "flag" },
    ...meta.dimensions.filter((d) => !d.missing).map((d) => ({ id: d.key, label: d.name, icon: "users" as IconName })),
    ...(sprintOn(meta) ? [{ id: "release" as Menu, label: "Release", icon: "calendar" as IconName }] : []),
    { id: "label+", label: "Add Label", icon: "tag" },
    { id: "label-", label: "Remove Label", icon: "tag" },
    { id: "assign", label: "Assign", icon: "user" },
    { id: "unassign", label: "Unassign", icon: "user" },
  ];
}

export function BulkBar({
  selected,
  onClear,
  onShowFailed,
}: {
  selected: ClientIssue[];
  onClear: () => void;
  /** Narrow the list to these issues. */
  onShowFailed: (nodeIds: string[]) => void;
}) {
  const { data, byNodeId, avatarOf, option } = useAppData();
  // The loop below outlives the render that started it: a refresh mid-run must
  // be read from here, not from that render's `byNodeId` (false conflicts; v5 3.10).
  const byNodeRef = useRef(byNodeId);
  byNodeRef.current = byNodeId;
  const { edit } = useIssueEdits();
  const frequent = useFrequentChoices();
  const { toast } = useToast();
  const meta = data.meta;
  const [menu, setMenu] = useState<Menu | null>(null);
  const anchors = useRef(new Map<Menu, HTMLButtonElement | null>());
  const [confirm, setConfirm] = useState<{ change: BulkChange; issues: ClientIssue[]; text: string } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const MENUS = menusFor(meta);
  const items = (m: Menu): PickItem[] => {
    if (isDimKey(m)) {
      const d = dimensionOf(meta, m);
      return [
        ...(d?.options ?? []).map((o) => ({ id: o.id, label: o.name, icon: <OptionDot color={o.color} /> })),
        { id: NONE, label: `No ${d?.name ?? "value"}`, icon: <Icon name="x" size={12} className="text-faint" /> },
      ];
    }
    switch (m) {
      case "status":
      case "priority": {
        const opts = meta.fields[m];
        return [
          ...opts.map((o) => ({
            id: o.id,
            label: o.name,
            icon: m === "status" ? <StatusIcon option={o} total={opts.length} /> : m === "priority" ? <PriorityIcon option={o} total={opts.length} /> : <OptionDot color={o.color} />,
          })),
          { id: NONE, label: `No ${m}`, icon: <Icon name="x" size={12} className="text-faint" /> },
        ];
      }
      case "release":
        return [
          ...releaseChoices(meta.releases, meta.today).map((r) => ({ id: r.id, label: r.title, hint: r.id === meta.currentReleaseId ? "current" : r.id === meta.nextReleaseId ? "next" : undefined })),
          { id: NONE, label: "No release", icon: <Icon name="x" size={12} className="text-faint" /> },
        ];
      // Adding: the choices added most often come first (§4.8). Removing keeps the plain order.
      case "label+":
      case "label-":
        return rankChoices(
          meta.labels.map((l) => ({ id: l.id, label: l.name, icon: <OptionDot color={l.color} /> })),
          m === "label+" ? frequent.labels : [],
          (i) => i.id,
        );
      case "assign":
      case "unassign":
        return rankChoices(
          meta.users.map((u) => ({ id: u.login, label: u.login, icon: <Avatar login={u.login} url={avatarOf(u.login)} size={16} /> })),
          m === "assign" ? frequent.assignees : [],
          (i) => i.id.toLowerCase(),
        );
    }
  };

  const changeFor = (m: Menu, id: string): BulkChange => {
    if (m === "label+" || m === "label-") return { kind: "label", op: m === "label+" ? "add" : "remove", id, name: meta.labels.find((l) => l.id === id)?.name ?? id };
    if (m === "assign" || m === "unassign") return { kind: "assignee", op: m === "assign" ? "add" : "remove", login: id };
    const value = id === NONE ? null : id;
    const valueLabel = value == null ? "" : m === "release" ? (meta.releases.find((r) => r.id === value)?.title ?? value) : (option(m as Exclude<BulkSetField, "release">, value)?.name ?? value);
    return { kind: "set", field: m as BulkSetField, value, valueLabel, ...(isDimKey(m) ? { fieldLabel: dimensionOf(meta, m)?.name } : {}) };
  };

  const run = async (change: BulkChange, issues: ClientIssue[]) => {
    const failed: ClientIssue[] = [];
    let changed = 0;
    let queued = 0;
    const what = describeChange(change);
    // Edits the server queued finish later; report how they ended, once.
    const late = lateTally<ClientIssue>((lateFailed, saved) => {
      if (!lateFailed.length) {
        toast({ message: lateText(what, [], saved) });
        return;
      }
      toast({
        kind: "error",
        message: lateText(what, lateFailed.map((f) => ({ number: f.item.number, error: f.error })), saved),
        action: { label: "Show Failed", run: () => onShowFailed(lateFailed.map((f) => f.item.nodeId)) },
        duration: 20_000,
      });
    });
    setProgress({ done: 0, total: issues.length });
    for (const [n, picked] of issues.entries()) {
      // The latest values: an earlier step (or a refresh) may have changed them.
      const issue = byNodeRef.current.get(picked.nodeId) ?? picked;
      const e = bulkEdit(issue, change);
      if (e) {
        const t = late.track(issue);
        const outcome = await edit(issue, e.field, e.next, { quiet: true, onLater: t.onLater });
        if (outcome !== "pending") t.notQueued();
        if (outcome === "done") changed++;
        else if (outcome === "pending") {
          changed++;
          queued++;
        } else failed.push(issue);
      }
      setProgress({ done: n + 1, total: issues.length });
    }
    setProgress(null);
    if (!failed.length) {
      const already = issues.length - changed;
      toast({
        message: queued
          ? queuedText(what, changed - queued, queued)
          : `${what}: ${issues.length} issue${issues.length === 1 ? "" : "s"} done${already ? ` (${already} already had it)` : ""}`,
      });
      late.close();
      return;
    }
    const list = failed
      .slice(0, 5)
      .map((i) => `#${i.number}`)
      .join(", ");
    toast({
      kind: "error",
      message: `${what}: ${issues.length - failed.length} of ${issues.length} done${queued ? ` (${queued} still saving to GitHub)` : ""}, ${failed.length} failed (${list}${failed.length > 5 ? ", …" : ""})`,
      action: { label: "Show Failed", run: () => onShowFailed(failed.map((i) => i.nodeId)) },
      duration: 20_000,
    });
    late.close();
  };

  const apply = (change: BulkChange) => {
    const issues = [...selected];
    const text = bulkConfirmText(change, issues.length);
    if (text) setConfirm({ change, issues, text });
    else void run(change, issues);
  };

  const onRequest = useRef<(r: BulkRequest) => void>(() => {});
  onRequest.current = (r) => {
    if (progress || !MENUS.some((m) => m.id === r.menu)) return;
    if (r.choose) apply(changeFor(r.menu, r.choose));
    else setMenu(r.menu);
  };
  useEffect(() => {
    const on = (e: Event) => onRequest.current((e as CustomEvent<BulkRequest>).detail);
    window.addEventListener(BULK_EVENT, on);
    return () => window.removeEventListener(BULK_EVENT, on);
  }, []);

  return (
    <>
      <div role="toolbar" aria-label="Bulk Edit" className="anim-fade absolute inset-x-3 bottom-3 z-20 mx-auto flex max-w-max flex-wrap items-center gap-1 rounded-xl bg-popover px-2 py-1.5 shadow-modal">
        <span className="px-1.5 text-dsm font-semibold tabular-nums">{progress ? `${progress.done} / ${progress.total}` : `${selected.length} selected`}</span>
        {progress ? (
          <Spinner label="Applying" className="mx-1" />
        ) : (
          MENUS.map((m) => (
            <button key={m.id} ref={(el) => void anchors.current.set(m.id, el)} type="button" onClick={() => setMenu(m.id)} className={btn.ghost}>
              <Icon name={m.icon} size={13} /> {m.label}
            </button>
          ))
        )}
        <button type="button" onClick={onClear} aria-label="Clear Selection" title="Clear Selection (Esc)" className={btn.icon} disabled={!!progress}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <Popover anchor={{ current: menu ? (anchors.current.get(menu) ?? null) : null }} open={menu != null} onClose={() => setMenu(null)} width={260}>
        {menu && (
          <PickList
            placeholder={`${MENUS.find((m) => m.id === menu)!.label}…`}
            items={items(menu)}
            onPick={(id) => {
              const m = menu;
              setMenu(null);
              apply(changeFor(m, id));
            }}
          />
        )}
      </Popover>
      <Dialog open={confirm != null} onClose={() => setConfirm(null)} label="Confirm Bulk Edit" width={420}>
        {confirm && (
          <div className="p-4">
            <p className="text-dmd font-semibold">{confirm.text}</p>
            <p className="mt-1 text-muted">Each issue is written to GitHub separately, one after another.</p>
            <div className="mt-4 flex justify-end gap-1.5">
              <button type="button" onClick={() => setConfirm(null)} className={btn.outline}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const c = confirm;
                  setConfirm(null);
                  void run(c.change, c.issues);
                }}
                className={btn.primary}
              >
                Apply to {confirm.issues.length}
              </button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
