// The issue's history for the panel: GitHub's timeline without the comments
// (labels, assignees, project status, type, references, close and reopen …).
// Read-only: one GraphQL query per 100 changes, with the viewer's own token.
// GraphQL, not REST: REST's timeline names a project event but not the project
// or the status it moved to.
import { gqlClient } from "@/lib/github/client";
import type { IssueEvent, IssueEventKind, IssueEventPart } from "@/lib/client/types";

/** 100 per page; an issue with more changes than this says so instead of reading on. */
const MAX_PAGES = 10;

const ACTOR = "createdAt actor { login avatarUrl }";
const ITEM = "__typename ... on Issue { number title url repository { nameWithOwner } } ... on PullRequest { number title url repository { nameWithOwner } }";
const ISSUE = "number title url repository { nameWithOwner }";
const PROJECT = "project { title url }";

export const TIMELINE_QUERY = `query IssueTimeline($owner: String!, $repo: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      timelineItems(first: 100, after: $after, itemTypes: [LABELED_EVENT, UNLABELED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, MILESTONED_EVENT, DEMILESTONED_EVENT, RENAMED_TITLE_EVENT, CLOSED_EVENT, REOPENED_EVENT, CROSS_REFERENCED_EVENT, REFERENCED_EVENT, CONNECTED_EVENT, DISCONNECTED_EVENT, ADDED_TO_PROJECT_V2_EVENT, REMOVED_FROM_PROJECT_V2_EVENT, PROJECT_V2_ITEM_STATUS_CHANGED_EVENT, CONVERTED_FROM_DRAFT_EVENT, ISSUE_TYPE_ADDED_EVENT, ISSUE_TYPE_CHANGED_EVENT, ISSUE_TYPE_REMOVED_EVENT, SUB_ISSUE_ADDED_EVENT, SUB_ISSUE_REMOVED_EVENT, PARENT_ISSUE_ADDED_EVENT, PARENT_ISSUE_REMOVED_EVENT, BLOCKED_BY_ADDED_EVENT, BLOCKED_BY_REMOVED_EVENT, BLOCKING_ADDED_EVENT, BLOCKING_REMOVED_EVENT, LOCKED_EVENT, UNLOCKED_EVENT, PINNED_EVENT, UNPINNED_EVENT, TRANSFERRED_EVENT, MARKED_AS_DUPLICATE_EVENT, UNMARKED_AS_DUPLICATE_EVENT]) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on Node { id }
          ... on LabeledEvent { ${ACTOR} label { name color } }
          ... on UnlabeledEvent { ${ACTOR} label { name color } }
          ... on AssignedEvent { ${ACTOR} assignee { ... on Actor { login } } }
          ... on UnassignedEvent { ${ACTOR} assignee { ... on Actor { login } } }
          ... on MilestonedEvent { ${ACTOR} milestoneTitle }
          ... on DemilestonedEvent { ${ACTOR} milestoneTitle }
          ... on RenamedTitleEvent { ${ACTOR} previousTitle currentTitle }
          ... on ClosedEvent { ${ACTOR} stateReason closer { __typename ... on PullRequest { number title url repository { nameWithOwner } } ... on Commit { abbreviatedOid url } } }
          ... on ReopenedEvent { ${ACTOR} }
          ... on CrossReferencedEvent { ${ACTOR} willCloseTarget source { ${ITEM} } }
          ... on ReferencedEvent { ${ACTOR} commit { abbreviatedOid messageHeadline url } commitRepository { nameWithOwner } }
          ... on ConnectedEvent { ${ACTOR} subject { ${ITEM} } }
          ... on DisconnectedEvent { ${ACTOR} subject { ${ITEM} } }
          ... on AddedToProjectV2Event { ${ACTOR} ${PROJECT} }
          ... on RemovedFromProjectV2Event { ${ACTOR} ${PROJECT} }
          ... on ProjectV2ItemStatusChangedEvent { ${ACTOR} previousStatus status ${PROJECT} }
          ... on ConvertedFromDraftEvent { ${ACTOR} ${PROJECT} }
          ... on IssueTypeAddedEvent { ${ACTOR} issueType { name } }
          ... on IssueTypeChangedEvent { ${ACTOR} issueType { name } prevIssueType { name } }
          ... on IssueTypeRemovedEvent { ${ACTOR} issueType { name } }
          ... on SubIssueAddedEvent { ${ACTOR} subIssue { ${ISSUE} } }
          ... on SubIssueRemovedEvent { ${ACTOR} subIssue { ${ISSUE} } }
          ... on ParentIssueAddedEvent { ${ACTOR} parent { ${ISSUE} } }
          ... on ParentIssueRemovedEvent { ${ACTOR} parent { ${ISSUE} } }
          ... on BlockedByAddedEvent { ${ACTOR} blockingIssue { ${ISSUE} } }
          ... on BlockedByRemovedEvent { ${ACTOR} blockingIssue { ${ISSUE} } }
          ... on BlockingAddedEvent { ${ACTOR} blockedIssue { ${ISSUE} } }
          ... on BlockingRemovedEvent { ${ACTOR} blockedIssue { ${ISSUE} } }
          ... on LockedEvent { ${ACTOR} lockReason }
          ... on UnlockedEvent { ${ACTOR} }
          ... on PinnedEvent { ${ACTOR} }
          ... on UnpinnedEvent { ${ACTOR} }
          ... on TransferredEvent { ${ACTOR} fromRepository { nameWithOwner } }
          ... on MarkedAsDuplicateEvent { ${ACTOR} canonical { ${ITEM} } }
          ... on UnmarkedAsDuplicateEvent { ${ACTOR} canonical { ${ITEM} } }
        }
      }
    }
  }
}`;

type Item = { __typename?: string; number?: number; title?: string; url?: string; repository?: { nameWithOwner?: string } | null } | null;
type Project = { title?: string; url?: string } | null;

/** One timeline node: every event's fields, all optional (the type decides which are there). */
export type TimelineNode = {
  __typename: string;
  id?: string;
  createdAt?: string;
  actor?: { login?: string; avatarUrl?: string } | null;
  label?: { name?: string; color?: string } | null;
  assignee?: { login?: string } | null;
  milestoneTitle?: string | null;
  previousTitle?: string | null;
  currentTitle?: string | null;
  stateReason?: string | null;
  closer?: (Item & { abbreviatedOid?: string }) | null;
  willCloseTarget?: boolean;
  source?: Item;
  subject?: Item;
  canonical?: Item;
  commit?: { abbreviatedOid?: string; messageHeadline?: string; url?: string } | null;
  commitRepository?: { nameWithOwner?: string } | null;
  project?: Project;
  previousStatus?: string | null;
  status?: string | null;
  issueType?: { name?: string } | null;
  prevIssueType?: { name?: string } | null;
  subIssue?: Item;
  parent?: Item;
  blockingIssue?: Item;
  blockedIssue?: Item;
  lockReason?: string | null;
  fromRepository?: { nameWithOwner?: string } | null;
};

const text = (v: string): IssueEventPart => ({ t: "text", v });
const strong = (v: string | null | undefined, fallback = "unknown"): IssueEventPart => ({ t: "strong", v: v || fallback });

/** Only GitHub's own pages are linked: the URL comes from an API answer, not from us. */
function link(v: string, url: string | undefined, issue?: number): IssueEventPart {
  if (!url || !/^https:\/\/github\.com\//.test(url)) return strong(v);
  return issue == null ? { t: "link", v, url } : { t: "link", v, url, issue };
}

/** An issue or pull request: "Title #12", with the repository when it is another one. */
function item(it: Item | undefined, repoFull: string, missing: string): IssueEventPart {
  if (!it?.number) return text(missing);
  const other = it.repository?.nameWithOwner && it.repository.nameWithOwner.toLowerCase() !== repoFull.toLowerCase() ? it.repository.nameWithOwner : "";
  const label = `${it.title ? `${it.title} ` : ""}${other}#${it.number}`;
  // Deska shows issues only, so a pull request always opens on GitHub.
  return link(label, it.url, !other && it.__typename !== "PullRequest" ? it.number : undefined);
}

function project(p: Project | undefined): IssueEventPart {
  return p?.title ? link(p.title, p.url) : text("a project");
}

const CLOSED_AS: Record<string, string> = { COMPLETED: "closed this as completed", NOT_PLANNED: "closed this as not planned", DUPLICATE: "closed this as a duplicate" };

/** The sentence after the actor's name, or null for a type we do not show. */
function describe(n: TimelineNode, repoFull: string): { kind: IssueEventKind; parts: IssueEventPart[] } | null {
  const actor = n.actor?.login;
  switch (n.__typename) {
    case "LabeledEvent":
    case "UnlabeledEvent":
      return { kind: "label", parts: [text(n.__typename === "LabeledEvent" ? "added" : "removed"), { t: "label", v: n.label?.name ?? "a deleted label", color: n.label?.color ?? null }] };
    case "AssignedEvent":
      return { kind: "assignee", parts: n.assignee?.login && n.assignee.login === actor ? [text("self-assigned this")] : [text("assigned"), strong(n.assignee?.login, "someone")] };
    case "UnassignedEvent":
      return { kind: "assignee", parts: n.assignee?.login && n.assignee.login === actor ? [text("removed their assignment")] : [text("unassigned"), strong(n.assignee?.login, "someone")] };
    case "MilestonedEvent":
      return { kind: "milestone", parts: [text("added this to the"), strong(n.milestoneTitle), text("milestone")] };
    case "DemilestonedEvent":
      return { kind: "milestone", parts: [text("removed this from the"), strong(n.milestoneTitle), text("milestone")] };
    case "RenamedTitleEvent":
      return { kind: "title", parts: [text("changed the title from"), strong(n.previousTitle), text("to"), strong(n.currentTitle)] };
    case "ClosedEvent": {
      const parts = [text(CLOSED_AS[n.stateReason ?? ""] ?? "closed this")];
      if (n.closer?.number) parts.push(text("in"), item(n.closer, repoFull, ""));
      else if (n.closer?.abbreviatedOid) parts.push(text("in"), link(n.closer.abbreviatedOid, n.closer.url));
      return { kind: "closed", parts };
    }
    case "ReopenedEvent":
      return { kind: "reopened", parts: [text("reopened this")] };
    case "CrossReferencedEvent":
      return { kind: "reference", parts: [text(n.willCloseTarget ? "linked a pull request that will close this:" : "mentioned this in"), item(n.source, repoFull, "an item you cannot see")] };
    case "ReferencedEvent": {
      const c = n.commit;
      if (!c?.abbreviatedOid) return { kind: "commit", parts: [text("referenced this in a commit")] };
      const fork = n.commitRepository?.nameWithOwner && n.commitRepository.nameWithOwner.toLowerCase() !== repoFull.toLowerCase() ? `${n.commitRepository.nameWithOwner}@` : "";
      return { kind: "commit", parts: [text("referenced this in commit"), link(`${fork}${c.abbreviatedOid}${c.messageHeadline ? ` ${c.messageHeadline}` : ""}`, c.url)] };
    }
    case "ConnectedEvent":
      return { kind: "reference", parts: [text("linked"), item(n.subject, repoFull, "an item you cannot see")] };
    case "DisconnectedEvent":
      return { kind: "reference", parts: [text("unlinked"), item(n.subject, repoFull, "an item you cannot see")] };
    case "AddedToProjectV2Event":
      return { kind: "project", parts: [text("added this to"), project(n.project)] };
    case "RemovedFromProjectV2Event":
      return { kind: "project", parts: [text("removed this from"), project(n.project)] };
    case "ConvertedFromDraftEvent":
      return { kind: "project", parts: [text("converted this from a draft in"), project(n.project)] };
    case "ProjectV2ItemStatusChangedEvent":
      return {
        kind: "project",
        parts: [...(n.previousStatus ? [text("moved this from"), strong(n.previousStatus), text("to")] : [text("moved this to")]), strong(n.status, "no status"), text("in"), project(n.project)],
      };
    case "IssueTypeAddedEvent":
      return { kind: "type", parts: [text("added the"), strong(n.issueType?.name), text("issue type")] };
    case "IssueTypeChangedEvent":
      return { kind: "type", parts: [text("changed the issue type from"), strong(n.prevIssueType?.name), text("to"), strong(n.issueType?.name)] };
    case "IssueTypeRemovedEvent":
      return { kind: "type", parts: [text("removed the"), strong(n.issueType?.name), text("issue type")] };
    case "SubIssueAddedEvent":
      return { kind: "relation", parts: [text("added a sub-issue"), item(n.subIssue, repoFull, "you cannot see")] };
    case "SubIssueRemovedEvent":
      return { kind: "relation", parts: [text("removed a sub-issue"), item(n.subIssue, repoFull, "you cannot see")] };
    case "ParentIssueAddedEvent":
      return { kind: "relation", parts: [text("added a parent issue"), item(n.parent, repoFull, "you cannot see")] };
    case "ParentIssueRemovedEvent":
      return { kind: "relation", parts: [text("removed a parent issue"), item(n.parent, repoFull, "you cannot see")] };
    case "BlockedByAddedEvent":
      return { kind: "relation", parts: [text("marked this as blocked by"), item(n.blockingIssue, repoFull, "an issue you cannot see")] };
    case "BlockedByRemovedEvent":
      return { kind: "relation", parts: [text("unmarked this as blocked by"), item(n.blockingIssue, repoFull, "an issue you cannot see")] };
    case "BlockingAddedEvent":
      return { kind: "relation", parts: [text("marked this as blocking"), item(n.blockedIssue, repoFull, "an issue you cannot see")] };
    case "BlockingRemovedEvent":
      return { kind: "relation", parts: [text("unmarked this as blocking"), item(n.blockedIssue, repoFull, "an issue you cannot see")] };
    case "LockedEvent":
      return { kind: "lock", parts: [text(n.lockReason ? `locked this as ${n.lockReason.toLowerCase().replace(/_/g, " ")}` : "locked this")] };
    case "UnlockedEvent":
      return { kind: "lock", parts: [text("unlocked this")] };
    case "PinnedEvent":
      return { kind: "pin", parts: [text("pinned this")] };
    case "UnpinnedEvent":
      return { kind: "pin", parts: [text("unpinned this")] };
    case "TransferredEvent":
      return { kind: "other", parts: [text("transferred this from"), strong(n.fromRepository?.nameWithOwner, "another repository")] };
    case "MarkedAsDuplicateEvent":
      return { kind: "reference", parts: [text("marked this as a duplicate of"), item(n.canonical, repoFull, "an item you cannot see")] };
    case "UnmarkedAsDuplicateEvent":
      return { kind: "reference", parts: [text("unmarked this as a duplicate of"), item(n.canonical, repoFull, "an item you cannot see")] };
    default:
      return null;
  }
}

/** Labels one person added (or removed) in one go read as one line, as on GitHub. */
const MERGE_MS = 60_000;

/** Timeline nodes → the panel's changes, oldest first. Exported for the test. */
export function toIssueEvents(nodes: (TimelineNode | null)[], repoFull: string): IssueEvent[] {
  const out: IssueEvent[] = [];
  nodes.forEach((n, i) => {
    if (!n?.createdAt) return;
    const d = describe(n, repoFull);
    if (!d) return;
    const actor = n.actor?.login ?? "ghost";
    const prev = out[out.length - 1];
    if (
      d.kind === "label" &&
      prev?.kind === "label" &&
      prev.actor === actor &&
      prev.parts[0]?.v === d.parts[0]?.v &&
      Math.abs(Date.parse(n.createdAt) - Date.parse(prev.createdAt)) < MERGE_MS
    ) {
      prev.parts.push(...d.parts.slice(1));
      return;
    }
    out.push({ id: n.id ?? `${n.__typename}-${i}`, kind: d.kind, actor, avatarUrl: n.actor?.avatarUrl ?? null, createdAt: n.createdAt, parts: d.parts });
  });
  return out.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

type Timeline = { pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }; nodes?: (TimelineNode | null)[] | null };
type Answer = { repository?: { issue?: { timelineItems?: Timeline | null } | null } | null };

const timelineOf = (a: Answer | null | undefined) => a?.repository?.issue?.timelineItems ?? null;

/**
 * The issue's changes. A failure never fails the caller: the panel still has
 * the description and the comments, and says the history could not be read.
 */
export async function fetchIssueEvents(number: number, token: string, repoFull: string): Promise<{ events: IssueEvent[]; error: string | null }> {
  const [owner, repo] = repoFull.split("/") as [string, string];
  const gql = gqlClient(token);
  const nodes: (TimelineNode | null)[] = [];
  let error: string | null = null;
  try {
    let after: string | null = null;
    for (let page = 0; ; page++) {
      let timeline: Timeline | null;
      try {
        timeline = timelineOf(await gql<Answer>(TIMELINE_QUERY, { owner, repo, number, after }));
      } catch (e) {
        // One unreadable field (a project the token cannot see) fails the query
        // but still answers with the rest: keep what came back.
        timeline = timelineOf((e as { data?: Answer | null }).data);
        if (!timeline) throw e;
      }
      if (!timeline) throw new Error("the issue was not found");
      nodes.push(...(timeline.nodes ?? []));
      after = timeline.pageInfo?.hasNextPage ? (timeline.pageInfo.endCursor ?? null) : null;
      if (!after) break;
      if (page + 1 >= MAX_PAGES) {
        error = `Showing the first ${(MAX_PAGES * 100).toLocaleString("en-US")} changes — the rest are on GitHub.`;
        break;
      }
    }
  } catch (e) {
    error = `Could not load the issue's history: ${e instanceof Error ? e.message : "request failed"}`;
  }
  return { events: toIssueEvents(nodes, repoFull), error };
}
