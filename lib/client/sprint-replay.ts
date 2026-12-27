// Sprint replay (SPEC §4.5): the sprint's numbers as they stood at the end of
// each day so far. Pure. It only looks back at what is recorded: when an issue
// closed, and when Deska saw it put into the sprint or into a Status that
// counts as done. No forecast and no ideal line.
//
// It covers the issues that are in the sprint now. One that was taken out again
// is not in the numbers of any day, as it is not in the header's.
import { addDays, localToday } from "../tasks/dates";
import { lastDay } from "./format";
import { sprintBucket } from "./sprint-bucket";
import type { ClientIssue, ClientRelease } from "./types";

export type ReplayFrame = {
  /** YYYY-MM-DD: the numbers are those at the end of this day. */
  day: string;
  done: number;
  remaining: number;
  notPlanned: number;
  /** Remaining + done, as in the header. */
  counted: number;
  pct: number | null;
  /** Issues put into the sprint after it started, up to this day. */
  added: number;
  /** What happened on this day. */
  finishedToday: ClientIssue[];
  addedToday: ClientIssue[];
  /**
   * Created on this day, in the sprint now, with no record of being put into it:
   * Deska first saw it there. Not in `added`, as it is not in the header's Scope
   * added, but it explains why the total grew.
   */
  createdToday: ClientIssue[];
};

export type ReplayInput = {
  /** The issues the header counts. */
  rows: readonly ClientIssue[];
  sprint: Pick<ClientRelease, "startDate" | "endDate">;
  doneStatusIds: Iterable<string>;
  /** Node ID → when it was put into the sprint, on or after its start. */
  addedAt: ReadonlyMap<string, string>;
  /** Node ID → when its Status last became one that counts as done, on or after the start. */
  doneAt: ReadonlyMap<string, string>;
  today: string;
  tz: string;
};

/**
 * The days that can be replayed: from the start to yesterday, or to the last day
 * of a sprint that has ended. Today is not one of them: it is what the header
 * shows anyway. Empty for a sprint that starts today or later.
 */
export function replayDays(sprint: Pick<ClientRelease, "startDate" | "endDate">, today: string): string[] {
  const last = [lastDay(sprint.endDate), addDays(today, -1)].sort()[0]!;
  const out: string[] = [];
  for (let d = sprint.startDate; d <= last && out.length < 370; d = addDays(d, 1)) out.push(d);
  return out;
}

export function replayFrames(input: ReplayInput): ReplayFrame[] {
  const { rows, sprint, addedAt, doneAt, today, tz } = input;
  const doneIds = new Set(input.doneStatusIds);
  const dayOf = (iso: string) => localToday(new Date(iso), tz);
  const tracked = rows.map((issue) => {
    const bucket = sprintBucket(issue, doneIds);
    const added = addedAt.get(issue.nodeId);
    const inDoneStatus = bucket === "done" && issue.statusId != null && doneIds.has(issue.statusId);
    const statusDay = inDoneStatus && doneAt.has(issue.nodeId) ? dayOf(doneAt.get(issue.nodeId)!) : null;
    const closedDay = issue.state === "closed" && issue.closedAt ? dayOf(issue.closedAt) : null;
    // Finished on the first of the two. An open issue in a done Status with no
    // recorded change since the start was in it before the sprint began.
    const finished = [statusDay, closedDay].filter((d): d is string => d != null).sort()[0] ?? (issue.state === "closed" ? today : sprint.startDate);
    // No issue is in the numbers before it existed.
    const created = !added && issue.createdAt ? dayOf(issue.createdAt) : null;
    return { issue, bucket, addedDay: added ? dayOf(added) : null, createdDay: created && created > sprint.startDate ? created : null, finishedDay: bucket === "remaining" ? null : finished };
  });
  return replayDays(sprint, today).map((day) => {
    const frame: ReplayFrame = { day, done: 0, remaining: 0, notPlanned: 0, counted: 0, pct: null, added: 0, finishedToday: [], addedToday: [], createdToday: [] };
    for (const t of tracked) {
      if (t.addedDay && t.addedDay > day) continue;
      if (t.createdDay && t.createdDay > day) continue;
      if (t.addedDay) frame.added += 1;
      if (t.createdDay === day) frame.createdToday.push(t.issue);
      if (t.addedDay === day) frame.addedToday.push(t.issue);
      const over = t.finishedDay != null && t.finishedDay <= day;
      frame[over ? t.bucket : "remaining"] += 1;
      if (t.bucket === "done" && t.finishedDay === day) frame.finishedToday.push(t.issue);
    }
    frame.counted = frame.done + frame.remaining;
    frame.pct = frame.counted ? Math.round((frame.done / frame.counted) * 100) : null;
    return frame;
  });
}
