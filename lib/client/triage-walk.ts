// The end of a triage walk (SPEC §4.3): what became of each issue on the way.
// Pure. It compares each issue as it was when the walk began with how it is
// now, so an edit made with a key, a picker or an AI suggestion counts alike,
// and one that was undone or refused does not count at all.
import { formatDate, plainName } from "./format";
import { isSnoozed } from "./triage";
import type { ClientIssue, ClientMeta } from "./types";

/** `dim:<fieldId>` for a mapped dimension; "left" for an issue nothing happened to. */
export type WalkGroupId = "priority" | `dim:${string}` | "release" | "assignees" | "snoozed" | "closed" | "other" | "left";
/** One issue of the walk: which groups it is in, and what changed in words. */
export type WalkRow = { issue: ClientIssue; groups: WalkGroupId[]; changes: string[] };
export type WalkGroup = { id: WalkGroupId; label: string; count: number };
export type WalkSummary = { rows: WalkRow[]; groups: WalkGroup[]; handled: number; left: number };

type Meta = Pick<ClientMeta, "dimensions" | "today">;

const name = (value: string | null, none: string) => (value ? plainName(value) || value : none);
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function walkRow(before: ClientIssue, now: ClientIssue | undefined, snoozedBefore: string | undefined, snoozedNow: string | undefined, meta: Meta): WalkRow {
  const groups: WalkGroupId[] = [];
  const changes: string[] = [];
  const add = (id: WalkGroupId, text: string) => {
    if (!groups.includes(id)) groups.push(id);
    changes.push(text);
  };
  // Closed and removed issues can leave the cache during the walk.
  if (!now) return { issue: before, groups: ["closed"], changes: ["No longer in Deska"] };
  if (now.priorityId !== before.priorityId) add("priority", name(now.priorityName, "No priority"));
  for (const d of meta.dimensions) {
    const value = now.dims[d.id];
    if ((value?.id ?? null) !== (before.dims[d.id]?.id ?? null)) add(d.key, value ? name(value.name, "Missing option") : `No ${d.name}`);
  }
  if (now.releaseId !== before.releaseId) add("release", now.releaseId ? `Release ${now.releaseName ?? "missing"}` : "No Release");
  if (!sameSet(now.assignees, before.assignees)) add("assignees", now.assignees.length ? `Assigned to ${now.assignees.join(", ")}` : "Unassigned");
  if (snoozedNow !== snoozedBefore && isSnoozed(snoozedNow, meta.today)) add("snoozed", `Snoozed until ${formatDate(snoozedNow!)}`);
  if (now.state !== before.state) add(now.state === "closed" ? "closed" : "other", now.state === "closed" ? "Closed" : "Reopened");
  if (now.statusId !== before.statusId) add("other", name(now.statusName, "No status"));
  if (now.typeId !== before.typeId) add("other", name(now.typeName, "No type"));
  if (now.milestoneId !== before.milestoneId) add("other", now.milestoneName ? `Milestone ${now.milestoneName}` : "No milestone");
  if (!sameSet(now.labelIds, before.labelIds)) add("other", "Labels changed");
  return { issue: now, groups: groups.length ? groups : ["left"], changes };
}

/**
 * Every issue of the walk in the order it was walked, and a count per group in
 * a fixed order. A group nothing fell into is left out. An issue can be in
 * several groups, so the counts do not add up to the total; `handled` and
 * `left` do.
 */
export function walkSummary(opts: {
  before: readonly ClientIssue[];
  now: (nodeId: string) => ClientIssue | undefined;
  snoozedBefore: ReadonlyMap<string, string>;
  snoozes: ReadonlyMap<string, string>;
  meta: Meta;
}): WalkSummary {
  const { before, now, snoozedBefore, snoozes, meta } = opts;
  const rows = before.map((i) => walkRow(i, now(i.nodeId), snoozedBefore.get(i.nodeId), snoozes.get(i.nodeId), meta));
  const order: { id: WalkGroupId; label: string }[] = [
    { id: "priority", label: "Priority" },
    ...meta.dimensions.map((d) => ({ id: d.key, label: d.name })),
    { id: "release", label: "Release" },
    { id: "assignees", label: "Assignee" },
    { id: "snoozed", label: "Snoozed" },
    { id: "closed", label: "Closed" },
    { id: "other", label: "Other changes" },
    { id: "left", label: "Not changed" },
  ];
  const groups = order.map((g) => ({ ...g, count: rows.filter((r) => r.groups.includes(g.id)).length })).filter((g) => g.count > 0);
  const left = rows.filter((r) => r.groups.includes("left")).length;
  return { rows, groups, handled: rows.length - left, left };
}
