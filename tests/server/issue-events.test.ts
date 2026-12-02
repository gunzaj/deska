// The issue panel's history: GitHub's timeline (labels, status moves,
// references, close …) read with one GraphQL query and turned into sentences.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchIssueEvents, toIssueEvents, type TimelineNode } from "@/lib/server/issue-events";
import type { IssueEvent } from "@/lib/client/types";

const TOKEN = ["github", "pat", "TEST", "EVENTS", "0".repeat(24)].join("_");
const REPO = "acme/widgets";
const alice = { login: "alice", avatarUrl: "https://avatars.githubusercontent.com/u/1" };
const board = { title: "Roadmap", url: "https://github.com/orgs/acme/projects/1" };

/** The sentence as plain text: `alice added [bug]`. */
const say = (e: IssueEvent) => [e.actor, ...e.parts.map((p) => (p.t === "label" ? `[${p.v}]` : p.v))].join(" ");

const node = (typename: string, at: string, rest: Partial<TimelineNode> = {}): TimelineNode => ({ __typename: typename, id: `${typename}-${at}`, createdAt: at, actor: alice, ...rest });

describe("toIssueEvents", () => {
  it("writes each change as a sentence", () => {
    const events = toIssueEvents(
      [
        node("AddedToProjectV2Event", "2026-01-01T10:00:00Z", { project: board }),
        node("ProjectV2ItemStatusChangedEvent", "2026-01-01T10:00:05Z", { previousStatus: "", status: "To do", project: board }),
        node("ProjectV2ItemStatusChangedEvent", "2026-01-02T10:00:00Z", { previousStatus: "To do", status: "In progress", project: board }),
        node("IssueTypeAddedEvent", "2026-01-02T11:00:00Z", { issueType: { name: "Bug" } }),
        node("AssignedEvent", "2026-01-02T12:00:00Z", { assignee: { login: "alice" } }),
        node("AssignedEvent", "2026-01-02T13:00:00Z", { assignee: { login: "bob" } }),
        node("MilestonedEvent", "2026-01-02T14:00:00Z", { milestoneTitle: "v2" }),
        node("RenamedTitleEvent", "2026-01-02T15:00:00Z", { previousTitle: "Crash", currentTitle: "Crash on start" }),
        node("ReferencedEvent", "2026-01-03T10:00:00Z", { commit: { abbreviatedOid: "abc1234", messageHeadline: "fix: start", url: "https://github.com/acme/widgets/commit/abc1234" }, commitRepository: { nameWithOwner: REPO } }),
        node("ClosedEvent", "2026-01-04T10:00:00Z", { stateReason: "COMPLETED", closer: { __typename: "PullRequest", number: 7, title: "Fix start", url: "https://github.com/acme/widgets/pull/7", repository: { nameWithOwner: REPO } } }),
        node("ReopenedEvent", "2026-01-05T10:00:00Z"),
        node("SubscribedEvent", "2026-01-05T11:00:00Z"),
      ],
      REPO,
    );
    expect(events.map(say)).toEqual([
      "alice added this to Roadmap",
      "alice moved this to To do in Roadmap",
      "alice moved this from To do to In progress in Roadmap",
      "alice added the Bug issue type",
      "alice self-assigned this",
      "alice assigned bob",
      "alice added this to the v2 milestone",
      "alice changed the title from Crash to Crash on start",
      "alice referenced this in commit abc1234 fix: start",
      "alice closed this as completed in Fix start #7",
      "alice reopened this",
    ]);
    expect(events.map((e) => e.kind)).toEqual(["project", "project", "project", "type", "assignee", "assignee", "milestone", "title", "commit", "closed", "reopened"]);
  });

  it("puts labels one person added in one go on one line", () => {
    const events = toIssueEvents(
      [
        node("LabeledEvent", "2026-01-01T10:00:00Z", { label: { name: "bug", color: "d73a4a" } }),
        node("LabeledEvent", "2026-01-01T10:00:01Z", { label: { name: "mobile", color: "ededed" } }),
        node("UnlabeledEvent", "2026-01-01T10:00:02Z", { label: { name: "bug", color: "d73a4a" } }),
        node("LabeledEvent", "2026-01-01T10:00:03Z", { label: { name: "ui", color: "ededed" }, actor: { login: "bob" } }),
        node("LabeledEvent", "2026-01-03T10:00:00Z", { label: { name: "later", color: "ededed" }, actor: { login: "bob" } }),
      ],
      REPO,
    );
    expect(events.map(say)).toEqual(["alice added [bug] [mobile]", "alice removed [bug]", "bob added [ui]", "bob added [later]"]);
  });

  it("opens an issue of this repository in Deska, and anything else on GitHub", () => {
    const from = (source: TimelineNode["source"]) => toIssueEvents([node("CrossReferencedEvent", "2026-01-01T10:00:00Z", { source })], REPO)[0]!.parts[1];
    expect(from({ __typename: "Issue", number: 12, title: "Epic", url: "https://github.com/acme/widgets/issues/12", repository: { nameWithOwner: REPO } })).toEqual({
      t: "link",
      v: "Epic #12",
      url: "https://github.com/acme/widgets/issues/12",
      issue: 12,
    });
    expect(from({ __typename: "PullRequest", number: 13, title: "Fix", url: "https://github.com/acme/widgets/pull/13", repository: { nameWithOwner: REPO } })).toEqual({ t: "link", v: "Fix #13", url: "https://github.com/acme/widgets/pull/13" });
    expect(from({ __typename: "Issue", number: 5, title: "Docs", url: "https://github.com/acme/gadgets/issues/5", repository: { nameWithOwner: "acme/gadgets" } })).toEqual({ t: "link", v: "Docs acme/gadgets#5", url: "https://github.com/acme/gadgets/issues/5" });
    // A URL that is not GitHub's is never made a link.
    expect(from({ __typename: "Issue", number: 6, title: "Odd", url: "javascript:alert(1)", repository: { nameWithOwner: REPO } })).toEqual({ t: "strong", v: "Odd #6" });
    // A source the token cannot see.
    expect(from(null)).toEqual({ t: "text", v: "an item you cannot see" });
  });

  it("names a deleted user ghost and skips nodes without a date", () => {
    const events = toIssueEvents([null, { __typename: "ReopenedEvent" }, node("ReopenedEvent", "2026-01-01T10:00:00Z", { actor: null })], REPO);
    expect(events.map(say)).toEqual(["ghost reopened this"]);
  });
});

describe("fetchIssueEvents", () => {
  type Sent = { query: string; variables: Record<string, unknown> };
  const sent: Sent[] = [];
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const timeline = (nodes: TimelineNode[], next: string | null = null) => ({ data: { repository: { issue: { timelineItems: { pageInfo: { hasNextPage: next != null, endCursor: next }, nodes } } } } });
  const reply = (fn: (s: Sent, n: number) => Response) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Sent;
        sent.push(body);
        return fn(body, sent.length);
      }),
    );

  beforeEach(() => {
    process.env.DESKA_GITHUB_API_URL = "http://127.0.0.1:9";
    sent.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DESKA_GITHUB_API_URL;
  });

  it("reads every page of the timeline with a query, never a mutation", async () => {
    reply((_s, n) => answer(n === 1 ? timeline([node("ReopenedEvent", "2026-01-02T10:00:00Z")], "CUR") : timeline([node("PinnedEvent", "2026-01-01T10:00:00Z")])));
    const out = await fetchIssueEvents(901, TOKEN, REPO);
    expect(out.error).toBeNull();
    // Oldest first, whatever order the pages came in.
    expect(out.events.map(say)).toEqual(["alice pinned this", "alice reopened this"]);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.variables).toMatchObject({ owner: "acme", repo: "widgets", number: 901, after: null });
    expect(sent[1]!.variables).toMatchObject({ after: "CUR" });
    for (const s of sent) expect(s.query).not.toMatch(/\bmutation\b/);
  });

  it("keeps what GitHub answered when one field could not be read", async () => {
    reply(() => answer({ ...timeline([node("AddedToProjectV2Event", "2026-01-01T10:00:00Z", { project: null })]), errors: [{ message: "Resource not accessible by personal access token", path: ["repository", "issue", "timelineItems", "nodes", 0, "project"] }] }));
    const out = await fetchIssueEvents(902, TOKEN, REPO);
    expect(out.error).toBeNull();
    expect(out.events.map(say)).toEqual(["alice added this to a project"]);
  });

  it("reports a failed read without failing the caller", async () => {
    reply(() => answer({ message: "boom" }, 500));
    const out = await fetchIssueEvents(903, TOKEN, REPO);
    expect(out.events).toEqual([]);
    expect(out.error).toMatch(/Could not load the issue's history/);
  });

  it("stops after ten pages and says so", async () => {
    reply((_s, n) => answer(timeline([node("PinnedEvent", `2026-01-01T10:00:${String(n).padStart(2, "0")}Z`, { id: `p${n}` })], `C${n}`)));
    const out = await fetchIssueEvents(904, TOKEN, REPO);
    expect(sent).toHaveLength(10);
    expect(out.events).toHaveLength(10);
    expect(out.error).toMatch(/first 1,000 changes/);
  });
});
