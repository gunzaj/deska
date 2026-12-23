"use client";

// The sprint replay (SPEC §4.5): the header's time bar as a slider over the days
// so far, and the line that says what happened on the chosen day. The numbers
// come from `lib/client/sprint-replay.ts`; nothing here animates, the bar
// follows the pointer.
import type { ReplayFrame } from "@/lib/client/sprint-replay";
import type { ClientIssue } from "@/lib/client/types";
import { useOpenIssue } from "../app/open-issue";
import { Icon } from "../icons";

/** "Tue 6 Oct": a calendar date, never shifted, so it is formatted in UTC. */
function replayDayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function ReplaySlider({ frames, duration, day, onDay }: { frames: ReplayFrame[]; duration: number; day: string | null; /** null = now. */ onDay: (day: string | null) => void }) {
  // One step a day over the whole sprint. The step after the last replayed day is
  // now; the days still ahead are on the bar, and dragging into them stays at now.
  const now = frames.length;
  const max = Math.max(duration, now);
  const at = day ? frames.findIndex((f) => f.day === day) : now;
  const frame = frames[at];
  const pct = (at / max) * 100;
  return (
    <div className="group relative -mb-1 h-4" title="Drag back to see an earlier day of the sprint">
      <span aria-hidden className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-active" />
      <span aria-hidden className="absolute left-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-fg/30" style={{ width: `${(now / max) * 100}%` }} />
      <input
        type="range"
        min={0}
        max={max}
        step={1}
        value={at}
        onChange={(e) => onDay(frames[Number(e.target.value)]?.day ?? null)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !day) return;
          e.preventDefault();
          e.stopPropagation();
          onDay(null);
        }}
        aria-label="Replay the sprint by day"
        aria-valuetext={frame ? `${replayDayLabel(frame.day)}: ${frame.done} of ${frame.counted} done, ${frame.added} added` : "Now"}
        data-sprint-replay
        className="peer absolute inset-0 m-0 h-full w-full cursor-ew-resize opacity-0"
      />
      <span
        aria-hidden
        data-sprint-replay-thumb
        className={`pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus ${day ? "bg-brand" : "bg-muted group-hover:bg-fg"}`}
        style={{ left: `clamp(5px, ${pct}%, calc(100% - 5px))` }}
      />
    </div>
  );
}

/** "Finished #12 Title, #14 Title and 3 more". */
function Issues({ label, issues }: { label: string; issues: ClientIssue[] }) {
  const open = useOpenIssue();
  if (!issues.length) return null;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="shrink-0">
        {label} <span className="font-semibold tabular-nums text-fg">{issues.length}</span>
      </span>
      {issues.slice(0, 3).map((i) => (
        <button key={i.nodeId} type="button" data-tab-issue={i.number} onClick={() => open(i.number)} title={`#${i.number} ${i.title}`} className="min-w-0 max-w-48 truncate rounded px-1 text-left hover:bg-hover hover:text-fg active:bg-active">
          <span className="text-faint">#{i.number}</span> {i.title}
        </button>
      ))}
      {issues.length > 3 && <span className="shrink-0 text-faint">and {issues.length - 3} more</span>}
    </span>
  );
}

/** What happened on the day being replayed, on the line the Status counts have for now: past ones are not known. */
export function ReplayDay({ frame, onBack }: { frame: ReplayFrame; onBack: () => void }) {
  const quiet = !frame.finishedToday.length && !frame.addedToday.length && !frame.createdToday.length;
  return (
    <div className="mt-2 flex h-5 items-center gap-x-4 overflow-hidden text-dxs text-muted" data-sprint-replay-day={frame.day}>
      <span className="shrink-0 font-semibold text-fg">{replayDayLabel(frame.day)}</span>
      {quiet ? <span className="text-faint">Nothing finished or added</span> : null}
      <Issues label="Finished" issues={frame.finishedToday} />
      <Issues label="Added" issues={frame.addedToday} />
      <Issues label="Created" issues={frame.createdToday} />
      <button type="button" onClick={onBack} data-sprint-replay-back className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-medium text-muted hover:bg-hover hover:text-fg active:bg-active">
        <Icon name="arrowRight" size={12} />
        Back to Now
      </button>
    </div>
  );
}
