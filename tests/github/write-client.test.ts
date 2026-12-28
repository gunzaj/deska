// S11: GitHubWriteClient against GitHub mocked with MSW (SPEC §7). No request
// leaves the process: unhandled requests fail the test.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { readFileSync } from "node:fs";
import {
  ALLOWED_MUTATIONS,
  ALLOWED_REST_WRITES,
  assertAllowedMutation,
  assertAllowedRest,
  GitHubWriteClient,
} from "@/lib/github/write-client";
import { isRetryable, NonRetryableError } from "@/lib/outbox/worker";
import { suggestFieldMap } from "@/lib/sync/field-map";

const PROJECT = "PVT_acme_widgets_roadmap";
const FIELDS = [
  { id: "F_status", name: "Status", dataType: "SINGLE_SELECT", options: [{ id: "opt_todo", name: "To do" }] },
  { id: "F_priority", name: "Priority", dataType: "SINGLE_SELECT", options: [{ id: "opt_high", name: "High" }] },
  { id: "F_team", name: "Team", dataType: "SINGLE_SELECT", options: [{ id: "opt_core", name: "Core" }] },
  { id: "F_platform", name: "Platform", dataType: "SINGLE_SELECT", options: [{ id: "opt_desktop", name: "Desktop" }] },
  { id: "F_release", name: "Release", dataType: "ITERATION" },
];

type Gql = { query: string; variables: Record<string, unknown> };
let mutations: Gql[] = [];
let rest: { method: string; path: string; body: unknown }[] = [];
/** Project items the issue already has: [projectId, itemId]. */
let issueItems: [string, string][] = [];
let removeLabelStatus = 200;
/** 2: the item's field values come in two pages (the Priority value is on the second). */
let valuePages = 1;
/** The repo the issue node lives in (changes when it is transferred). */
let issueRepo = "acme/widgets";
let fieldPages = 1;
/** The issue's parent and relationship lists on GitHub, by node ID. */
let parentId: string | null = null;
/** The issue's title and description, as REST returns them. */
let issueText = { title: "Epic", body: "Goal\r\n\r\nDetails\r\n" as string | null };
let relations: Record<"subIssues" | "blockedBy" | "blocking" | "relatesTo", string[]> = { subIssues: [], blockedBy: [], blocking: [], relatesTo: [] };

const server = setupServer(
  http.post("https://api.github.com/graphql", async ({ request }) => {
    const body = (await request.json()) as Gql;
    const q = body.query;
    if (q.includes("projectV2(number")) {
      if (fieldPages === 2) {
        // The Priority field sits on the second page of project fields.
        const second = Boolean(body.variables.after);
        const nodes = second ? FIELDS.filter((f) => f.name === "Priority") : FIELDS.filter((f) => f.name !== "Priority");
        return HttpResponse.json({
          data: { organization: { projectV2: { id: PROJECT, fields: { pageInfo: { hasNextPage: !second, endCursor: second ? null : "f1" }, nodes } } } },
        });
      }
      return HttpResponse.json({ data: { organization: { projectV2: { id: PROJECT, fields: { nodes: FIELDS } } } } });
    }
    if (q.includes("projectItems(first:100")) {
      return HttpResponse.json({
        data: { node: { projectItems: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: issueItems.map(([p, id]) => ({ id, project: { id: p } })) } } },
      });
    }
    if (q.includes("... on Issue { number repository")) {
      return HttpResponse.json({ data: { node: { number: 4242, repository: { nameWithOwner: issueRepo } } } });
    }
    const rel = /\b(addSubIssue|removeSubIssue|addBlockedBy|removeBlockedBy|addRelatesTo|removeRelatesTo)\(/.exec(q);
    if (rel && q.trimStart().startsWith("mutation")) {
      mutations.push(body);
      return HttpResponse.json({ data: { [rel[1]!]: { issue: { id: "I_x" } } } });
    }
    if (q.includes("parent { id }")) return HttpResponse.json({ data: { node: { parent: parentId ? { id: parentId } : null } } });
    const list = /\b(subIssues|blockedBy|blocking|relatesTo)\(first:100/.exec(q);
    if (list) {
      const key = list[1] as keyof typeof relations;
      return HttpResponse.json({ data: { node: { [key]: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: relations[key].map((id) => ({ id })) } } } });
    }
    if (q.includes("updateIssueIssueType")) {
      mutations.push(body);
      return HttpResponse.json({ data: { updateIssueIssueType: { issue: { id: "I_1" } } } });
    }
    if (q.includes("issueType { id }")) return HttpResponse.json({ data: { node: { issueType: { id: "IT_bug" } } } });
    if (q.includes("addProjectV2ItemById")) {
      mutations.push(body);
      return HttpResponse.json({ data: { addProjectV2ItemById: { item: { id: "PVTI_new" } } } });
    }
    if (q.includes("updateProjectV2ItemFieldValue") || q.includes("clearProjectV2ItemFieldValue")) {
      mutations.push(body);
      return HttpResponse.json({ data: { x: { clientMutationId: null } } });
    }
    if (q.includes("fieldValues(first:50")) {
      const page = body.variables.after ? 2 : 1;
      if (valuePages === 2 && page === 1) {
        // The Priority value sits on the second page.
        return HttpResponse.json({ data: { node: { fieldValues: { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: [{ optionId: "opt_todo", field: { id: "F_status", name: "Status" } }] } } } });
      }
      return HttpResponse.json({
        data: { node: { fieldValues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ optionId: "opt_high", field: { id: "F_priority", name: "Priority" } }, { iterationId: "it_1", field: { id: "F_release", name: "Release" } }] } } },
      });
    }
    return HttpResponse.json({ errors: [{ message: `unexpected query: ${q.slice(0, 60)}` }] }, { status: 400 });
  }),
  http.all("https://api.github.com/repos/:owner/:repo/issues/:n/*", async ({ request, params }) => {
    const path = new URL(request.url).pathname;
    const body = request.method === "DELETE" ? null : await request.json().catch(() => null);
    rest.push({ method: request.method, path, body });
    if (request.method === "DELETE" && path.includes("/labels/") && removeLabelStatus === 404) {
      return HttpResponse.json({ message: "Label does not exist" }, { status: 404 });
    }
    return HttpResponse.json(path.includes("/labels") ? [] : { number: Number(params.n) });
  }),
  http.patch("https://api.github.com/repos/:owner/:repo/issues/:n", async ({ request }) => {
    rest.push({ method: "PATCH", path: new URL(request.url).pathname, body: await request.json() });
    return HttpResponse.json({ number: 4242 });
  }),
  http.get("https://api.github.com/repos/:owner/:repo/issues/:n", () => HttpResponse.json({ number: 4242, state: "open", labels: [], assignees: [], milestone: { number: 12 }, ...issueText })),
);

let n = 0;
/** The full gate (SPEC §3.4): the tests exercise the write client, the gate itself is tested apart. */
const GATE = { allowed: true } as const;

/** A fresh client (and token) per test: clients are cached per token. */
const client = () => new GitHubWriteClient(`ghp_write_client_test_token_${++n}_000000000000`, suggestFieldMap(FIELDS, {}), undefined, GATE);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());
beforeEach(() => {
  process.env.GITHUB_REPO = "acme/widgets";
  mutations = [];
  rest = [];
  issueItems = [[PROJECT, "PVTI_existing"]];
  removeLabelStatus = 200;
  valuePages = 1;
  fieldPages = 1;
  issueRepo = "acme/widgets";
  parentId = null;
  issueText = { title: "Epic", body: "Goal\r\n\r\nDetails\r\n" };
  relations = { subIssues: [], blockedBy: [], blocking: [], relatesTo: [] };
});
afterEach(() => {
  server.resetHandlers();
});

describe("GitHubWriteClient", () => {
  it("refuses to exist while the write gate is off (SPEC §3.4)", () => {
    expect(() => new GitHubWriteClient(`ghp_write_client_test_token_${++n}_000000000000`, suggestFieldMap(FIELDS, {}), undefined, { allowed: false })).toThrow(/write gate/);
  });

  it("refuses to write when the project is not the pinned GITHUB_PROJECT_ID (v5 1.2)", async () => {
    process.env.GITHUB_PROJECT_ID = "PVT_some_other_project";
    try {
      await expect(client().applyField("I_1", "status", "opt_todo")).rejects.toThrow(/different project than the pinned one/);
      expect(mutations).toHaveLength(0);
      process.env.GITHUB_PROJECT_ID = PROJECT;
      await client().applyField("I_1", "status", "opt_todo");
      expect(mutations).toHaveLength(1);
    } finally {
      delete process.env.GITHUB_PROJECT_ID;
    }
  });

  it.each([
    ["status", "F_status", "opt_todo", "singleSelectOptionId"],
    ["priority", "F_priority", "opt_high", "singleSelectOptionId"],
    // Dimensions by field ID (§4.1).
    ["dim:F_team", "F_team", "opt_core", "singleSelectOptionId"],
    ["dim:F_platform", "F_platform", "opt_desktop", "singleSelectOptionId"],
    ["release", "F_release", "it_2", "iterationId"],
  ])("sets %s on the existing project item", async (field, fieldId, value, key) => {
    await client().applyField("I_1", field, value);
    expect(mutations).toHaveLength(1);
    expect(mutations[0]!.query).toContain("updateProjectV2ItemFieldValue");
    expect(mutations[0]!.query).toContain(`${key}:$value`);
    // GitHub types both value keys as String; `$value:ID!` was refused on every write.
    expect(mutations[0]!.query).toContain("$value:String!");
    expect(mutations[0]!.variables).toEqual({ project: PROJECT, item: "PVTI_existing", field: fieldId, value });
  });

  it("refuses to write when the project is not the node ID pinned in onboarding (D4)", async () => {
    const pinned = (projectId: string) =>
      new GitHubWriteClient(
        `ghp_write_client_test_token_${++n}_000000000000`,
        suggestFieldMap(FIELDS, {}),
        { repoFull: "acme/widgets", owner: "acme", repo: "widgets", org: "acme", projectNumber: 7, projectId },
        GATE,
      );
    await expect(pinned("PVT_some_other_project").applyField("I_1", "status", "opt_todo")).rejects.toThrow(/different project than the pinned one/);
    expect(mutations).toHaveLength(0);
    await pinned(PROJECT).applyField("I_1", "status", "opt_todo");
    expect(mutations).toHaveLength(1);
  });

  it("refuses a dimension that isn't mapped", async () => {
    await expect(client().applyField("I_1", "dim:F_unmapped", "opt_x")).rejects.toThrow(/not a mapped dimension/);
    await expect(client().applyField("I_1", "team", "opt_core")).rejects.toThrow(/unsupported field/);
    expect(mutations).toHaveLength(0);
  });

  it("reads a value past the first page of the item's field values (v5 2.7)", async () => {
    valuePages = 2;
    await expect(client().readField("I_1", "priority")).resolves.toBe("opt_high");
  });

  it("finds a field past the first page of project fields (v5 2.7)", async () => {
    fieldPages = 2;
    await client().applyField("I_1", "priority", "opt_high");
    expect(mutations).toHaveLength(1);
    expect(mutations[0]!.variables).toMatchObject({ field: "F_priority", value: "opt_high" });
  });

  it("clears a field when the new value is null", async () => {
    await client().applyField("I_1", "priority", null);
    expect(mutations).toHaveLength(1);
    expect(mutations[0]!.query).toContain("clearProjectV2ItemFieldValue");
    expect(mutations[0]!.variables).toEqual({ project: PROJECT, item: "PVTI_existing", field: "F_priority" });
  });

  it("adds the issue to the project first when it has no project item yet", async () => {
    issueItems = [["PVT_other_project", "PVTI_elsewhere"]];
    await client().applyField("I_1", "status", "opt_todo");
    expect(mutations.map((m) => (m.query.includes("addProjectV2ItemById") ? "add" : "update"))).toEqual(["add", "update"]);
    expect(mutations[0]!.variables).toEqual({ project: PROJECT, content: "I_1" });
    expect(mutations[1]!.variables).toMatchObject({ item: "PVTI_new" });
  });

  it("uses the item the project's auto-add made when GitHub says the content already exists", async () => {
    issueItems = [];
    let lookups = 0;
    server.use(
      http.post("https://api.github.com/graphql", async ({ request }) => {
        const body = (await request.clone().json()) as Gql;
        if (body.query.includes("addProjectV2ItemById")) {
          mutations.push(body);
          return HttpResponse.json({ data: null, errors: [{ type: "UNPROCESSABLE", message: "Content already exists in this project" }] });
        }
        // The auto-added item shows up on the second look after the refusal.
        if (body.query.includes("projectItems(first:100") && ++lookups === 3) issueItems = [[PROJECT, "PVTI_auto"]];
        return undefined;
      }),
    );
    const c = client();
    await c.addProjectItem("I_1");
    await c.applyField("I_1", "status", "opt_todo");
    expect(mutations.filter((m) => m.query.includes("addProjectV2ItemById"))).toHaveLength(1);
    expect(mutations.at(-1)!.variables).toMatchObject({ item: "PVTI_auto", value: "opt_todo" });
  });

  it("still fails an add the project refuses for another reason", async () => {
    issueItems = [];
    server.use(
      http.post("https://api.github.com/graphql", async ({ request }) => {
        const body = (await request.clone().json()) as Gql;
        if (!body.query.includes("addProjectV2ItemById")) return undefined;
        return HttpResponse.json({ data: null, errors: [{ type: "FORBIDDEN", message: "Resource not accessible by personal access token" }] });
      }),
    );
    await expect(client().addProjectItem("I_1")).rejects.toThrow(/not accessible/);
  });

  it("applies label deltas: one removal and one add each, never the full set", async () => {
    await client().applyField("I_1", "labels", { added: ["bug"], removed: ["ui", "old"] });
    expect(rest.map((r) => `${r.method} ${r.path}`)).toEqual([
      "DELETE /repos/acme/widgets/issues/4242/labels/ui",
      "DELETE /repos/acme/widgets/issues/4242/labels/old",
      "POST /repos/acme/widgets/issues/4242/labels",
    ]);
    expect(rest[2]!.body).toEqual({ labels: ["bug"] });
  });

  it("refuses to write when the issue was transferred to another repo (v5 1.1)", async () => {
    issueRepo = "acme/gadgets";
    const c = client();
    await expect(c.applyField("I_1", "labels", { added: ["bug"], removed: [] })).rejects.toThrow(/gadgets/);
    await expect(c.applyField("I_1", "milestone", "12")).rejects.toThrow(/now lives in/);
    await expect(c.closeIssue("I_1")).rejects.toThrow(NonRetryableError);
    await expect(c.readField("I_1", "state")).rejects.toThrow(/nothing was written/);
    expect(rest).toHaveLength(0);
    expect(isRetryable(await c.closeIssue("I_1").catch((e) => e))).toBe(false);
  });

  it("a transferred issue is refused for writes by node ID too: Type and project fields", async () => {
    issueRepo = "acme/gadgets";
    const c = client();
    await expect(c.applyField("I_1", "type", "IT_acme_feature")).rejects.toThrow(/now lives in/);
    await expect(c.applyField("I_1", "status", "opt_todo")).rejects.toThrow(NonRetryableError);
    expect(mutations).toHaveLength(0);
    expect(rest).toHaveLength(0);
  });

  it("treats a 404 on label removal as done", async () => {
    removeLabelStatus = 404;
    await expect(client().applyField("I_1", "labels", { added: [], removed: ["gone"] })).resolves.toBeUndefined();
  });

  it("applies assignee deltas", async () => {
    await client().applyField("I_1", "assignees", { added: ["bob", "alice"], removed: ["old"] });
    expect(rest.map((r) => `${r.method} ${r.path}`)).toEqual([
      "DELETE /repos/acme/widgets/issues/4242/assignees",
      "POST /repos/acme/widgets/issues/4242/assignees",
    ]);
    expect(rest[1]!.body).toEqual({ assignees: ["bob", "alice"] });
  });

  it("closes with the completed reason and reopens without touching the Status", async () => {
    const c = client();
    await c.closeIssue("I_1");
    await c.reopenIssue("I_1");
    expect(rest.map((r) => r.body)).toEqual([
      { state: "closed", state_reason: "completed" },
      { state: "open" },
    ]);
  });

  it("reads a project field's current value", async () => {
    expect(await client().readField("I_1", "priority")).toBe("opt_high");
    expect(await client().readField("I_1", "release")).toBe("it_1");
  });

  it("sets and clears the issue Type through GraphQL", async () => {
    const c = client();
    await c.applyField("I_1", "type", "IT_feature");
    await c.applyField("I_1", "type", null);
    expect(mutations.map((m) => m.variables)).toEqual([
      { issue: "I_1", type: "IT_feature" },
      { issue: "I_1", type: null },
    ]);
    expect(await c.readField("I_1", "type")).toBe("IT_bug");
  });

  it("sets, changes and removes the parent (replaceParent, as GitHub's own Change parent)", async () => {
    await client().applyField("I_child", "parent", "I_epic");
    expect(mutations.at(-1)!.query).toContain("addSubIssue");
    expect(mutations.at(-1)!.query).toContain("replaceParent:true");
    expect(mutations.at(-1)!.variables).toEqual({ parent: "I_epic", child: "I_child" });
    parentId = "I_epic";
    expect(await client().readField("I_child", "parent")).toBe("I_epic");
    await client().applyField("I_child", "parent", null);
    expect(mutations.at(-1)!.query).toContain("removeSubIssue");
    expect(mutations.at(-1)!.variables).toEqual({ parent: "I_epic", child: "I_child" });
    // No parent left: removing it again sends nothing.
    parentId = null;
    mutations = [];
    await client().applyField("I_child", "parent", null);
    expect(mutations).toHaveLength(0);
  });

  it("adds and removes sub-issues, sending only what GitHub doesn't hold yet", async () => {
    relations.subIssues = ["I_a"];
    await client().applyField("I_epic", "subIssues", { added: ["I_a", "I_b"], removed: ["I_a", "I_gone"] });
    expect(mutations.map((m) => [m.query.match(/(add|remove)SubIssue/)![0], m.variables])).toEqual([
      ["removeSubIssue", { parent: "I_epic", child: "I_a" }],
      ["addSubIssue", { parent: "I_epic", child: "I_a" }],
      ["addSubIssue", { parent: "I_epic", child: "I_b" }],
    ]);
  });

  it("links blocked by and blocking with the right side first", async () => {
    await client().applyField("I_self", "blockedBy", { added: ["I_blocker"], removed: [] });
    expect(mutations.at(-1)!.query).toContain("addBlockedBy");
    expect(mutations.at(-1)!.variables).toEqual({ issue: "I_self", blocker: "I_blocker" });
    await client().applyField("I_self", "blocking", { added: ["I_waiting"], removed: [] });
    expect(mutations.at(-1)!.variables).toEqual({ issue: "I_waiting", blocker: "I_self" });
    relations.blocking = ["I_waiting"];
    await client().applyField("I_self", "blocking", { added: [], removed: ["I_waiting"] });
    expect(mutations.at(-1)!.query).toContain("removeBlockedBy");
    expect(mutations.at(-1)!.variables).toEqual({ issue: "I_waiting", blocker: "I_self" });
  });

  it("links and unlinks relates to", async () => {
    await client().applyField("I_self", "relatesTo", { added: ["I_other"], removed: [] });
    expect(mutations.at(-1)!.query).toContain("addRelatesTo(input:{issueId:$issue, relatedIssueId:$related})");
    expect(mutations.at(-1)!.variables).toEqual({ issue: "I_self", related: "I_other" });
    relations.relatesTo = ["I_other"];
    await client().applyField("I_self", "relatesTo", { added: ["I_other"], removed: [] });
    expect(mutations).toHaveLength(1); // already linked: nothing sent
    await client().applyField("I_self", "relatesTo", { added: [], removed: ["I_other"] });
    expect(mutations.at(-1)!.query).toContain("removeRelatesTo");
  });

  it("refuses a relationship to an issue in another repository", async () => {
    issueRepo = "acme/other";
    await expect(client().applyField("I_self", "blockedBy", { added: ["I_blocker"], removed: [] })).rejects.toThrow(/now lives in acme\/other/);
    expect(mutations).toHaveLength(0);
  });

  it("reads the title as it is and the description with its line endings evened out (§4.8)", async () => {
    const c = client();
    expect(await c.readField("I_1", "title")).toBe("Epic");
    expect(await c.readField("I_1", "body")).toBe("Goal\n\nDetails");
    issueText.body = null;
    expect(await c.readField("I_1", "body")).toBe("");
  });

  it("writes only the title, or only the description, and never to another repository", async () => {
    const c = client();
    await c.applyField("I_1", "title", "New title");
    await c.applyField("I_1", "body", "");
    expect(rest).toEqual([
      { method: "PATCH", path: "/repos/acme/widgets/issues/4242", body: { title: "New title" } },
      { method: "PATCH", path: "/repos/acme/widgets/issues/4242", body: { body: "" } },
    ]);
    await expect(c.applyField("I_1", "body", null)).rejects.toThrow(/not text/);
    issueRepo = "acme/gadgets";
    await expect(client().applyField("I_1", "body", "x")).rejects.toThrow(/now lives in/);
    expect(rest).toHaveLength(2);
  });

  it("sets and clears the milestone through REST, keyed by number", async () => {
    const c = client();
    await c.applyField("I_1", "milestone", "12");
    await c.applyField("I_1", "milestone", null);
    expect(rest.map((r) => r.body)).toEqual([{ milestone: 12 }, { milestone: null }]);
    expect(await c.readField("I_1", "milestone")).toBe("12");
  });

  it("creates an issue and returns the node ID from the response body (W3)", async () => {
    server.use(
      http.post("https://api.github.com/repos/:owner/:repo/issues", async ({ request }) => {
        rest.push({ method: "POST", path: new URL(request.url).pathname, body: await request.json() });
        return HttpResponse.json({ node_id: "I_made", number: 501 }, { status: 201 });
      }),
    );
    const made = await client().createIssue({ title: "New", body: "", labelNames: [], assigneeLogins: [], milestoneNumber: null, typeId: null, fields: [] });
    expect(made).toEqual({ nodeId: "I_made", number: 501 });
    expect(rest).toEqual([{ method: "POST", path: "/repos/acme/widgets/issues", body: { title: "New", body: "" } }]);
  });

  it("finds an issue an unconfirmed create already made, matching title and body (W3)", async () => {
    const since = new Date("2026-11-10T10:00:00Z");
    const seen: URLSearchParams[] = [];
    server.use(
      http.get("https://api.github.com/user", () => HttpResponse.json({ login: "alice" })),
      http.get("https://api.github.com/repos/:owner/:repo/issues", ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json([
          { node_id: "PR_1", number: 7, title: "New", body: "x", created_at: "2026-11-10T10:00:01Z", pull_request: {} },
          { node_id: "I_other", number: 8, title: "New", body: "different", created_at: "2026-11-10T10:00:01Z" },
          { node_id: "I_old", number: 9, title: "New", body: "x", created_at: "2026-11-09T10:00:00Z" },
          { node_id: "I_made", number: 10, title: "New", body: "x", created_at: "2026-11-10T10:00:02Z" },
        ]);
      }),
    );
    const payload = { title: "New", body: "x", labelNames: [], assigneeLogins: [], milestoneNumber: null, typeId: null, fields: [] };
    expect(await client().findCreatedIssue(payload, since)).toEqual({ nodeId: "I_made", number: 10 });
    expect(seen[0]?.get("creator")).toBe("alice");
    expect(await client().findCreatedIssue({ ...payload, title: "Nothing like it" }, since)).toBeNull();
  });

  it("does not take an identical issue or comment from before the job for the one it made", async () => {
    // GitHub's clock runs 60 s ahead of this Mac's.
    const queued = new Date();
    const github = (ms: number) => new Date(queued.getTime() + 60_000 + ms).toISOString();
    server.use(
      http.get("https://api.github.com/user", () => HttpResponse.json({ login: "alice" }, { headers: { date: new Date(Date.now() + 60_000).toUTCString() } })),
      http.get("https://api.github.com/repos/:owner/:repo/issues", () =>
        HttpResponse.json([
          { node_id: "I_made", number: 12, title: "New", body: "x", created_at: github(1_000) },
          { node_id: "I_twin", number: 11, title: "New", body: "x", created_at: github(-500) },
          { node_id: "I_earlier", number: 10, title: "New", body: "x", created_at: github(-120_000) },
        ].filter((i) => i.node_id !== hidden)),
      ),
      http.get("https://api.github.com/repos/:owner/:repo/issues/:n/comments", () =>
        HttpResponse.json([{ id: 1, user: { login: "alice" }, body: "+1", created_at: github(-30_000), html_url: "https://github.com/acme/widgets/issues/4242#issuecomment-1" }]),
      ),
    );
    let hidden = "";
    const payload = { title: "New", body: "x", labelNames: [], assigneeLogins: [], milestoneNumber: null, typeId: null, fields: [] };
    expect(await client().findCreatedIssue(payload, queued, ["I_twin"])).toEqual({ nodeId: "I_made", number: 12 });
    // GitHub never made it: another job's issue and an older one are not it.
    hidden = "I_made";
    expect(await client().findCreatedIssue(payload, queued, ["I_twin"])).toBeNull();
    expect(await client().findComment("I_1", "+1", queued)).toBeNull();
  });

  it("posts a comment on the issue's number and returns its ID and link", async () => {
    server.use(
      http.post("https://api.github.com/repos/:owner/:repo/issues/:n/comments", async ({ request }) => {
        rest.push({ method: "POST", path: new URL(request.url).pathname, body: await request.json() });
        return HttpResponse.json({ id: 9001, html_url: "https://github.com/acme/widgets/issues/4242#issuecomment-9001" }, { status: 201 });
      }),
    );
    const made = await client().addComment("I_1", "Looks good to me.");
    expect(made).toEqual({ id: "9001", url: "https://github.com/acme/widgets/issues/4242#issuecomment-9001" });
    expect(rest).toEqual([{ method: "POST", path: "/repos/acme/widgets/issues/4242/comments", body: { body: "Looks good to me." } }]);
  });

  it("refuses a comment on an issue that moved to another repository", async () => {
    issueRepo = "acme/other";
    await expect(client().addComment("I_1", "hello")).rejects.toThrow(/now lives in acme\/other/);
    expect(rest).toHaveLength(0);
  });

  it("finds a comment an unconfirmed try already posted: same author, same text, since the job was queued", async () => {
    const since = new Date("2026-11-10T10:00:00Z");
    const seen: URLSearchParams[] = [];
    server.use(
      http.get("https://api.github.com/user", () => HttpResponse.json({ login: "alice" })),
      http.get("https://api.github.com/repos/:owner/:repo/issues/:n/comments", ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json([
          { id: 1, user: { login: "bob" }, body: "Same text", created_at: "2026-11-10T10:00:01Z", html_url: "https://github.com/acme/widgets/issues/4242#issuecomment-1" },
          { id: 2, user: { login: "alice" }, body: "Other text", created_at: "2026-11-10T10:00:01Z", html_url: "https://github.com/acme/widgets/issues/4242#issuecomment-2" },
          { id: 3, user: { login: "alice" }, body: "Same text", created_at: "2026-11-09T10:00:00Z", html_url: "https://github.com/acme/widgets/issues/4242#issuecomment-3" },
          { id: 4, user: { login: "Alice" }, body: "Same text\r\n", created_at: "2026-11-10T10:00:02Z", html_url: "https://github.com/acme/widgets/issues/4242#issuecomment-4" },
        ]);
      }),
    );
    expect(await client().findComment("I_1", "Same text", since)).toEqual({ id: "4", url: "https://github.com/acme/widgets/issues/4242#issuecomment-4" });
    expect(seen[0]?.get("since")).toBe("2026-11-10T09:59:00.000Z");
    expect(await client().findComment("I_1", "Never posted", since)).toBeNull();
  });

  it("rejects an unknown field", async () => {
    await expect(client().applyField("I_1", "nonsense", "x")).rejects.toThrow(/unsupported field/);
  });
});

describe("the operation allowlist (SPEC §4.8, W0)", () => {
  it("refuses every forbidden mutation and REST operation", () => {
    for (const q of [
      `mutation { deleteIssue(input:{issueId:"I_1"}) { clientMutationId } }`,
      `mutation { deleteProjectV2Item(input:{projectId:"PVT_1", itemId:"PVTI_1"}) { clientMutationId } }`,
      `mutation { transferIssue(input:{issueId:"I_1", repositoryId:"R_1"}) { clientMutationId } }`,
      `mutation { updateProjectV2Field(input:{fieldId:"F_1", name:"x"}) { projectV2Field { id } } }`,
      `mutation { createProjectV2Field(input:{projectId:"PVT_1", name:"x", dataType:SINGLE_SELECT}) { projectV2Field { id } } }`,
      `mutation { deleteProjectV2Field(input:{fieldId:"F_1"}) { projectV2Field { id } } }`,
      `mutation { deleteProjectV2FieldOption(input:{optionId:"o1"}) { clientMutationId } }`,
      `mutation { archiveProjectV2Item(input:{projectId:"PVT_1", itemId:"PVTI_1"}) { item { id } } }`,
    ]) {
      expect(() => assertAllowedMutation(q), q).toThrow(/allowlist/);
    }
    for (const op of ["issues.delete", "issues.removeAllLabels", "repos.delete", "issues.transfer", "issues.updateComment", "issues.deleteComment"]) {
      expect(() => assertAllowedRest(op), op).toThrow(/allowlist/);
    }
  });

  it("accepts exactly the §4.8 writes", () => {
    expect(ALLOWED_MUTATIONS).toEqual([
      "addProjectV2ItemById",
      "updateProjectV2ItemFieldValue",
      "clearProjectV2ItemFieldValue",
      "updateIssueIssueType",
      "addSubIssue",
      "removeSubIssue",
      "addBlockedBy",
      "removeBlockedBy",
      "addRelatesTo",
      "removeRelatesTo",
    ]);
    expect(ALLOWED_REST_WRITES).toEqual(["issues.update", "issues.create", "issues.addLabels", "issues.removeLabel", "issues.addAssignees", "issues.removeAssignees", "issues.createComment"]);
    expect(() => assertAllowedMutation(`mutation($project:ID!, $content:ID!) { addProjectV2ItemById(input:{projectId:$project, contentId:$content}) { item { id } } }`)).not.toThrow();
  });

  it("every mutation and REST write in the client is on the allowlist", () => {
    // The source scan is the second net: a mutation added to the client without
    // an allowlist entry fails this test, before the runtime check would ever see it.
    const src = readFileSync("lib/github/write-client.ts", "utf8");
    const mutations = [...src.matchAll(/`mutation\b[^`]*?\{\s*([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]!);
    expect(mutations.length).toBeGreaterThanOrEqual(4);
    for (const m of mutations) expect(ALLOWED_MUTATIONS, m).toContain(m);
    const rest = [...src.matchAll(/this\.restWrite\("([^"]+)"/g)].map((m) => m[1]!);
    expect(rest.length).toBeGreaterThanOrEqual(5);
    for (const op of rest) expect(ALLOWED_REST_WRITES, op).toContain(op);
    // No delete anywhere, in any form. The only removals are the ones that
    // unlink issues (parent, blocked by, relates to); both issues stay as they were.
    expect(src).not.toMatch(/mutation\b[^{]*\{\s*delete/i);
    const removals = [...src.matchAll(/mutation\b[^{]*\{\s*(remove[A-Za-z]*)/gi)].map((m) => m[1]!);
    expect(new Set(removals)).toEqual(new Set(["removeSubIssue", "removeBlockedBy", "removeRelatesTo"]));
    expect(src).not.toMatch(/\.delete\(|\.delete[A-Z]/);
  });
});
