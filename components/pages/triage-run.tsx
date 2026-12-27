"use client";

// Triage mode (IMPROVEMENTS F3): one issue at a time from a triage queue, with
// its body and comments and the field pickers in reach of the keyboard.
//   1-4 Priority (1 = highest)   T Team   R Release   A assign
//   S or → next   ← previous   Z snooze   Esc exit
// The walk is fixed when it starts, so editing or snoozing never reorders it.
// It ends on what became of each issue (components/triage/walk-summary.tsx).
// With writes off the editing keys say so; snoozing still works (Deska only).
import Link from "next/link";
import { EDITING_OFF } from "@/lib/client/edit";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDaysIso, isSnoozed, priorityByKey, snoozePresets } from "@/lib/client/triage";
import { formatDate } from "@/lib/client/format";
import { walkSummary } from "@/lib/client/triage-walk";
import type { ClientIssue } from "@/lib/client/types";
import { peekedIssue } from "../app/open-issue";
import { useAppData } from "../app/provider";
import { Page } from "../app/shell";
import { keyboardBusy } from "@/lib/client/keyboard";
import { Icon } from "../icons";
import { openPicker } from "../issue/field-picker";
import { useIssueEdits } from "../issue/edits";
import { IssueDetailView } from "../issue/detail";
import { AI_TRIAGE_EVENT } from "../issue/ai-suggestion";
import { EmptyHint, Kbd } from "../props";
import { DefaultScopeChip } from "../app/default-scope-chip";
import { useSnoozes } from "../triage/snoozes";
import { TriageWalkSummary } from "../triage/walk-summary";
import { DateField } from "../tasks/date-picker";
import { usePrefs } from "../tasks/notifications";
import { Dialog } from "../ui/dialog";
import { btn } from "../ui/popover";
import { useToast } from "../ui/toast";
import { triageTabs, useQueueRows } from "../triage/queues";
import { primaryDimension, sprintOn } from "@/lib/client/explorer";

function SnoozeDialog({ open, onClose, today, onPick }: { open: boolean; onClose: () => void; today: string; onPick: (until: string) => void }) {
  const [custom, setCustom] = useState("");
  return (
    <Dialog open={open} onClose={onClose} label="Snooze Until" width={380}>
      <div className="p-4">
        <p className="text-dmd font-semibold">Snooze Until…</p>
        <p className="mt-0.5 text-dxs text-faint">It leaves your triage queues until then. Only you see this; nothing changes on GitHub.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {snoozePresets(today).map((p) => (
            <button key={p.until} type="button" className={btn.outline} onClick={() => onPick(p.until)}>
              {p.label}
              <span className="ml-1 text-faint">{formatDate(p.until)}</span>
            </button>
          ))}
        </div>
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (custom > today) onPick(custom);
          }}
        >
          <span className="text-dsm text-muted">Or until</span>
          <DateField label="Snooze until date" value={custom || null} min={addDaysIso(today, 1)} today={today} onChange={(d) => setCustom(d ?? "")} size="md" className="min-w-0 flex-1" />
          <button type="submit" className={btn.primary} disabled={!(custom > today)}>
            Snooze
          </button>
        </form>
      </div>
    </Dialog>
  );
}

/**
 * The walk-through. Its list of issues is fixed when it starts, so it starts
 * only once the snoozes and the "My default" value are read: started before, a
 * reload on this page walked through snoozed issues and every team's issues.
 */
export function TriageRunPage() {
  const { loaded: snoozesLoaded } = useSnoozes();
  const { loaded: prefsLoaded } = usePrefs();
  if (!snoozesLoaded || !prefsLoaded) {
    return (
      <Page title="Triage">
        <div role="status" data-triage-loading>
          <EmptyHint pending icon="clock" title="Preparing the queue…" />
        </div>
      </Page>
    );
  }
  return <TriageWalk />;
}

function TriageWalk() {
  const router = useRouter();
  const params = useSearchParams();
  const { data, byNodeId } = useAppData();
  const TRIAGE_TABS = triageTabs(data.meta);
  const tab = TRIAGE_TABS.find((t) => t.id === params.get("tab")) ?? TRIAGE_TABS[0]!;
  // T opens the first mapped dimension's picker (e.g. a team field), R the Sprint's.
  const dim = primaryDimension(data.meta);
  const sprints = sprintOn(data.meta);
  const { edit } = useIssueEdits();
  const { snoozes, snooze, unsnooze } = useSnoozes();
  const { toast } = useToast();
  const queue = useQueueRows(tab);
  // The walk is fixed when it starts.
  const [ids, setIds] = useState<string[]>(() => queue.map((i) => i.nodeId));
  // How everything stood then: the end of the walk is compared with it, also
  // after a second pass through the issues nothing happened to.
  const [start] = useState(() => ({ issues: queue, snoozes }));
  const [index, setIndex] = useState(0);
  const [snoozing, setSnoozing] = useState(false);
  const today = data.meta.today;
  const issue: ClientIssue | undefined = ids[index] ? byNodeId.get(ids[index]!) : undefined;
  const exitHref = `/triage?tab=${tab.id}`;
  const priorities = priorityByKey(data.meta);

  const go = useCallback((d: number) => setIndex((i) => Math.max(0, Math.min(ids.length, i + d))), [ids.length]);

  const pick = (until: string) => {
    if (!issue) return;
    setSnoozing(false);
    void snooze(issue.nodeId, until);
    toast({ message: `Snoozed #${issue.number} until ${formatDate(until)}`, action: { label: "Undo", name: "Snooze Issue", run: () => void unsnooze(issue.nodeId) } });
    go(1);
  };

  // Keys read the latest state without re-binding on every render.
  const state = useRef({ issue, priorities, go, exitHref });
  state.current = { issue, priorities, go, exitHref };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || keyboardBusy(e)) return;
      // An issue opened from the walk or its summary has the keyboard: Escape closes it and leaves the walk alone.
      if (peekedIssue() != null) return;
      const { issue: cur, priorities: prios, go: step, exitHref: out } = state.current;
      if (e.key === "Escape") {
        e.preventDefault();
        router.push(out);
        return;
      }
      if (e.key === "s" || e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      } else if (!cur) {
        return;
      } else if (e.key === "i") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent(AI_TRIAGE_EVENT));
      } else if (e.key === "z") {
        e.preventDefault();
        setSnoozing(true);
      } else if ((e.key === "t" && dim) || (e.key === "r" && sprints) || e.key === "a") {
        e.preventDefault();
        if (!data.meta.writeMode) toast({ message: data.meta.editOffReason ?? EDITING_OFF });
        else openPicker(cur.nodeId, e.key === "t" ? dim!.key : e.key === "r" ? "release" : "assignees");
      } else if (/^[1-4]$/.test(e.key)) {
        e.preventDefault();
        const option = prios[Number(e.key) - 1];
        if (option) void edit(cur, "priority", option.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, edit, toast, data.meta.writeMode, data.meta.editOffReason, dim, sprints]);

  const done = index >= ids.length;
  const summary = useMemo(
    () => (done ? walkSummary({ before: start.issues, now: (id) => byNodeId.get(id), snoozedBefore: start.snoozes, snoozes, meta: data.meta }) : null),
    [done, start, byNodeId, snoozes, data.meta],
  );
  const snoozedNow = issue && isSnoozed(snoozes.get(issue.nodeId), today);

  return (
    <Page
      title={
        <span className="flex items-center gap-2">
          Triage <span className="font-normal text-muted">· {tab.label}</span>
          {ids.length > 0 && !done && (
            <span className="font-normal tabular-nums text-faint" data-triage-progress aria-live="polite">
              {index + 1} / {ids.length}
            </span>
          )}
        </span>
      }
      icon={<Icon name="inbox" size={15} />}
      actions={
        <>
          <DefaultScopeChip base={tab.base} fixed />
          <button type="button" className={btn.ghost} aria-label="Back" disabled={index === 0} onClick={() => go(-1)}>
            <Icon name="chevronLeft" size={15} />
            Back
          </button>
          <button type="button" className={btn.ghost} disabled={done} onClick={() => go(1)}>
            Next
          </button>
          <button type="button" className={btn.ghost} disabled={!issue} onClick={() => setSnoozing(true)}>
            <Icon name="clock" size={13} />
            Snooze
          </button>
          <Link href={exitHref} className={btn.outline}>
            Exit
          </Link>
        </>
      }
    >
      {ids.length === 0 ? (
        <EmptyHint icon="circleCheck" title="Inbox zero" hint={`${tab.hint} Nothing here right now.`} action={<Link href={exitHref} className={btn.outline}>Back to Triage</Link>} />
      ) : summary ? (
        <TriageWalkSummary
          summary={summary}
          exitHref={exitHref}
          onAgain={(left) => {
            setIds(left);
            setIndex(0);
          }}
        />
      ) : (
        <div className="flex h-full flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto" data-triage-issue={issue?.number}>
            {issue ? <IssueDetailView key={issue.number} number={issue.number} mode="page" /> : <EmptyHint icon="search" title="This issue is no longer in the cache" hint="It was closed or removed since the queue was made." action={<button type="button" onClick={() => go(1)} className={btn.outline}>Skip <Kbd>S</Kbd></button>} />}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-dxs text-faint" aria-label="Triage keys">
            {snoozedNow && <span className="text-warning">Snoozed</span>}
            <span><Kbd>1</Kbd>–<Kbd>{Math.max(1, Math.min(4, priorities.length))}</Kbd> priority</span>
            {dim && (
              <span>
                <Kbd>T</Kbd> {dim.name.toLowerCase()}
              </span>
            )}
            {sprints && (
              <span>
                <Kbd>R</Kbd> release
              </span>
            )}
            <span><Kbd>A</Kbd> assign</span>
            <span><Kbd>S</Kbd> / <Kbd>→</Kbd> next</span>
            <span><Kbd>←</Kbd> back</span>
            <span><Kbd>I</Kbd> AI suggestion</span>
            <span><Kbd>Z</Kbd> snooze</span>
            <span><Kbd>Esc</Kbd> exit</span>
            {!data.meta.writeMode && <span className="text-warning">{data.meta.editOffReason ?? EDITING_OFF}: read-only walk-through, snoozing still works.</span>}
          </div>
        </div>
      )}
      <SnoozeDialog open={snoozing} onClose={() => setSnoozing(false)} today={today} onPick={pick} />
    </Page>
  );
}
