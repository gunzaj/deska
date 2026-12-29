// Real GitHub write client. Sends every mutation with the acting user's own
// token so GitHub history shows the real person. Only reachable when
// WRITE_MODE=on (off in production until IT/security sign-off).
import { gqlClient, restClient, type GqlClient } from "./client";
import { githubTarget, pinnedProjectId, type GithubTarget } from "../config";
import { NonRetryableError, type PostedComment, type WriteClient } from "../outbox/worker";
import { assertAllowedMutation, assertAllowedRest, WriteRefused } from "./allowlist";
import { issueBody } from "../issue-text";
import { dimFieldId, isDimKey, type FieldRef, type ProjectFieldMap } from "../sync/field-map";
import type { CreateIssuePayload } from "../outbox/create";
import type { WriteGate } from "../writes/gate";

// Callers and tests import the allowlist from here.
export { ALLOWED_MUTATIONS, ALLOWED_REST_WRITES, assertAllowedMutation, assertAllowedRest, mutationName, WriteRefused } from "./allowlist";

/** Waits before each look for a project item GitHub says already exists (see `itemFor`). */
const ALREADY_ADDED_WAITS_MS = [0, 500, 1500, 3000];

/** The parts of GitHub's GraphQL answers this client reads. */
type PageInfo = { hasNextPage?: boolean | null; endCursor?: string | null };
type FieldValue = { optionId?: string | null; iterationId?: string | null; field?: { id?: string | null; name?: string | null } | null };
type ValuesConnection = { pageInfo?: PageInfo | null; nodes?: (FieldValue | null)[] | null };
type ItemConnection = {
  pageInfo?: PageInfo | null;
  nodes?: { id: string; project: { id: string }; fieldValues?: ValuesConnection | null }[] | null;
};
type LinkConnection = { pageInfo?: PageInfo | null; nodes?: ({ id?: string | null } | null)[] | null };
type MetaQuery = {
  organization: {
    projectV2: { id: string; fields: { pageInfo?: PageInfo | null; nodes?: { id: string; name: string; dataType: string; options?: { id: string; name: string }[] }[] | null } } | null;
  } | null;
};

type FieldMeta = {
  id: string;
  name: string;
  dataType: string;
  options: Map<string, string>; // option id -> name
};
type Meta = { projectId: string; fields: Map<string, FieldMeta> }; // by field ID

/** Edit field keys of the mapped roles ("release" is the Sprint role's key in edits and views). */
const ROLE_OF = { status: "status", priority: "priority", release: "sprint" } as const;

/** `addBlockedBy`'s two sides: "blocked by X" puts this issue first, "blocking X" puts X first. */
function blockPair(self: string, other: string, field: "blockedBy" | "blocking"): { issue: string; blocker: string } {
  return field === "blockedBy" ? { issue: self, blocker: other } : { issue: other, blocker: self };
}

function sortedNames(rows: { login?: string | null; name?: string | null }[]): string[] {
  return rows.map((r) => (r.login ?? r.name) as string).sort();
}

/**
 * A time of this Mac, as GitHub's clock had it, a few seconds early for
 * rounding. The answer's own Date header says how far the two clocks are apart:
 * a fixed allowance let a retry take an identical issue or comment from the
 * minutes before the job for the one it had made. Without the header, `slack`.
 */
function byGithubClock(time: Date, dateHeader: string | undefined, slack: number): Date {
  const ahead = Date.parse(dateHeader ?? "") - Date.now();
  return new Date(time.getTime() + (Number.isFinite(ahead) ? ahead - 5_000 : -slack));
}

export class GitHubWriteClient implements WriteClient {
  private rest: ReturnType<typeof restClient>;
  private gql: GqlClient;
  private owner: string;
  private repo: string;
  private org: string;
  private projectNumber: number;
  private meta?: Promise<Meta>;
  private items = new Map<string, string>();

  /** `fields` is the discovered logical-key -> field-ID map; fields resolve by ID, never by name (v5 1.3). */
  /** The pinned project node ID: the stored one (onboarding), else `GITHUB_PROJECT_ID`. */
  private pinned: string | null;

  constructor(
    token: string,
    private fieldMap: ProjectFieldMap,
    target: GithubTarget & { projectId?: string | null } = githubTarget(),
    /** SPEC §3.4: defence in depth — the routes check the gate, and no code path may hold a write client while it is off. */
    gate: Pick<WriteGate, "allowed"> = { allowed: false },
  ) {
    if (!gate.allowed) throw new WriteRefused("GitHub writes are disabled by the write gate (SPEC §3.4)");
    this.rest = restClient(token);
    this.gql = gqlClient(token);
    // No production defaults: a sandbox deployment with one variable missing
    // must not write to a real repo or project (v5 1.2).
    this.owner = target.owner;
    this.repo = target.repo;
    this.org = target.org;
    this.projectNumber = target.projectNumber;
    this.pinned = target.projectId ?? pinnedProjectId();
  }

  /** A GraphQL mutation, refused unless its name is on the allowlist (SPEC §4.8). */
  private async mutate<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    assertAllowedMutation(query);
    return this.gql<T>(query, variables);
  }

  /** A REST write, refused unless its operation is on the allowlist (SPEC §4.8). */
  private async restWrite<T = unknown>(op: string, params: Record<string, unknown>): Promise<T> {
    assertAllowedRest(op);
    // `issues.update` -> `this.rest.issues.update` (the client is already the issues API).
    const method = op.replace(/^issues\./, "");
    return (this.rest.issues as unknown as Record<string, (p: Record<string, unknown>) => Promise<T>>)[method]!(params);
  }

  private loadMeta(): Promise<Meta> {
    if (!this.meta) {
      const meta = (async (): Promise<Meta> => {
        // Page through the fields: a field past the first page would read as
        // "field not found" and block every write to it (v5 2.7).
        let project: { id: string } | undefined;
        const nodes: { id: string; name: string; dataType: string; options?: { id: string; name: string }[] }[] = [];
        let after: string | null = null;
        for (;;) {
          const res: MetaQuery = await this.gql<MetaQuery>(
            `query($org:String!, $num:Int!, $after:String) {
              organization: repositoryOwner(login:$org) { ... on ProjectV2Owner { projectV2(number:$num) {
                id
                fields(first:100, after:$after) {
                  pageInfo { hasNextPage endCursor }
                  nodes {
                    ... on ProjectV2SingleSelectField { id name dataType options { id name } }
                    ... on ProjectV2IterationField { id name dataType }
                    ... on ProjectV2Field { id name dataType }
                  }
                }
              } } }
            }`,
            { org: this.org, num: this.projectNumber, after },
          );
          const found = res.organization?.projectV2;
          if (!found) throw new NonRetryableError(`project ${this.projectNumber} in ${this.org} is not visible to this token`);
          project = found;
          nodes.push(...(found.fields.nodes ?? []));
          const page = found.fields.pageInfo;
          if (!page?.hasNextPage) break;
          after = page.endCursor ?? null;
        }
        const pinned = this.pinned;
        if (pinned && project!.id !== pinned) {
          throw new NonRetryableError(`project ${this.projectNumber} resolves to a different project than the pinned one; refusing to write`);
        }
        const fields = new Map<string, FieldMeta>();
        for (const f of nodes) {
          fields.set(f.id, {
            id: f.id,
            name: f.name,
            dataType: f.dataType,
            options: new Map((f.options ?? []).map((o) => [o.id, o.name])),
          });
        }
        return { projectId: project!.id, fields };
      })();
      // Don't cache a failure: one transient error would otherwise fail every
      // later write through this client.
      meta.catch(() => {
        if (this.meta === meta) this.meta = undefined;
      });
      this.meta = meta;
    }
    return this.meta;
  }

  /** The project field a logical key points at. Throws, without retries, when there is none. */
  private refFor(field: string | null): FieldRef {
    if (isDimKey(field)) {
      const ref = this.fieldMap.dimensions.find((d) => d.id === dimFieldId(field));
      if (!ref) throw new NonRetryableError(`the field ${dimFieldId(field)} is not a mapped dimension`);
      return ref;
    }
    const role = field && field in ROLE_OF ? ROLE_OF[field as keyof typeof ROLE_OF] : null;
    if (!role) throw new NonRetryableError(`unsupported field: ${field}`);
    const ref = this.fieldMap[role];
    if (!ref) throw new NonRetryableError(`the project has no ${field} field`);
    return ref;
  }

  private async findItem(issueNodeId: string): Promise<string | null> {
    const cached = this.items.get(issueNodeId);
    if (cached) return cached;
    const meta = await this.loadMeta();
    // Page through project items: the first 20 did not cover issues that live
    // in many projects, and a miss here would add a *second* project item for an
    // issue that already had one.
    let cursor: string | null = null;
    for (;;) {
      const res: { node: { projectItems?: ItemConnection | null } | null } = await this.gql<{ node: { projectItems?: ItemConnection | null } | null }>(
        `query($id:ID!, $after:String) { node(id:$id) { ... on Issue { projectItems(first:100, after:$after) {
          pageInfo { hasNextPage endCursor }
          nodes { id project { id } } } } } }`,
        { id: issueNodeId, after: cursor },
      );
      const conn = res.node?.projectItems;
      if (!conn) return null;
      const existing = conn.nodes?.find((n) => n.project.id === meta.projectId);
      if (existing) {
        this.items.set(issueNodeId, existing.id);
        return existing.id;
      }
      if (!conn.pageInfo?.hasNextPage) return null;
      cursor = conn.pageInfo.endCursor ?? null;
    }
  }

  private async itemFor(issueNodeId: string): Promise<string> {
    const existing = await this.findItem(issueNodeId);
    if (existing) return existing;
    const meta = await this.loadMeta();
    let added: { addProjectV2ItemById: { item: { id: string } } };
    try {
      added = await this.mutate<{ addProjectV2ItemById: { item: { id: string } } }>(
        `mutation($project:ID!, $content:ID!) { addProjectV2ItemById(input:{projectId:$project, contentId:$content}) { item { id } } }`,
        { project: meta.projectId, content: issueNodeId },
      );
    } catch (e) {
      // Something else added the issue between the lookup and this add: the
      // project's own auto-add workflow does that to an issue Deska has just
      // created. GitHub then refuses with "Content already exists in this
      // project", and the item it means is the one to use. It can take a moment
      // to show up in the issue's project items.
      if (!/already exists in this project/i.test(String((e as { message?: unknown } | null)?.message ?? e))) throw e;
      for (const wait of ALREADY_ADDED_WAITS_MS) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        const now = await this.findItem(issueNodeId);
        if (now) return now;
      }
      throw e;
    }
    const id = added.addProjectV2ItemById.item.id;
    this.items.set(issueNodeId, id);
    return id;
  }

  async readField(issueNodeId: string, field: string | null): Promise<unknown> {
    if (field === "parent") {
      const res = await this.gql<{ node: { parent?: { id: string } | null } | null }>(`query($id:ID!) { node(id:$id) { ... on Issue { parent { id } } } }`, { id: issueNodeId });
      return res.node?.parent?.id ?? null;
    }
    if (field === "type") {
      // GraphQL for Type (M0 §f): the native issue type's node ID, or null.
      const res = await this.gql<{ node: { issueType?: { id: string } | null } | null }>(`query($id:ID!) { node(id:$id) { ... on Issue { issueType { id } } } }`, { id: issueNodeId });
      return res.node?.issueType?.id ?? null;
    }
    if (field === "title" || field === "body") {
      const res = await this.rest.issues.get({ owner: this.owner, repo: this.repo, issue_number: await this.issueNumber(issueNodeId) });
      return field === "title" ? res.data.title : issueBody(res.data.body);
    }
    if (field === "milestone") {
      const res = await this.rest.issues.get({ owner: this.owner, repo: this.repo, issue_number: await this.issueNumber(issueNodeId) });
      // The cache keys milestones by number (as a string).
      return res.data.milestone ? String(res.data.milestone.number) : null;
    }
    if (field === "state") {
      const res = await this.rest.issues.get({
        owner: this.owner,
        repo: this.repo,
        issue_number: await this.issueNumber(issueNodeId),
      });
      return res.data.state;
    }
    if (field === "labels" || field === "assignees") {
      const res = await this.rest.issues.get({
        owner: this.owner,
        repo: this.repo,
        issue_number: await this.issueNumber(issueNodeId),
      });
      return field === "labels"
        ? sortedNames(res.data.labels.map((l) => (typeof l === "string" ? { name: l } : l)))
        : sortedNames(res.data.assignees ?? []);
    }
    const ref = this.refFor(field);
    // One query for the item and its first page of values, the common case.
    // A cached item ID, a second page of items or of values falls through to
    // the paged lookups below.
    if (!this.items.has(issueNodeId)) {
      const meta = await this.loadMeta();
      const res: { node: { projectItems?: ItemConnection | null } | null } = await this.gql<{ node: { projectItems?: ItemConnection | null } | null }>(
        `query($id:ID!) { node(id:$id) { ... on Issue { projectItems(first:100) {
          pageInfo { hasNextPage }
          nodes { id project { id } fieldValues(first:50) {
            pageInfo { hasNextPage }
            nodes {
              ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id name } } }
              ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id name } } }
            }
          } } } } } }`,
        { id: issueNodeId },
      );
      const conn = res.node?.projectItems;
      const item = conn?.nodes?.find((n) => n.project.id === meta.projectId);
      if (item) {
        this.items.set(issueNodeId, item.id);
        const values = item.fieldValues;
        for (const fv of values?.nodes ?? []) {
          if (fv?.field?.id === ref.id) return fv.optionId ?? fv.iterationId ?? null;
        }
        if (values && !values.pageInfo?.hasNextPage) return null;
      } else if (conn && !conn.pageInfo?.hasNextPage) {
        return null; // not in the project yet — nothing to read
      }
    }
    const itemId = await this.findItem(issueNodeId);
    if (!itemId) return null; // not in the project yet — nothing to read
    // Page through the item's field values until the mapped field turns up. A
    // value past a page cap used to read as null, so a stale base passed the
    // check and the write overwrote a value someone else had set (v5 2.7).
    let after: string | null = null;
    for (;;) {
      const res: { node: { fieldValues?: ValuesConnection | null } | null } = await this.gql<{ node: { fieldValues?: ValuesConnection | null } | null }>(
        `query($item:ID!, $after:String) { node(id:$item) { ... on ProjectV2Item { fieldValues(first:50, after:$after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id name } } }
            ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id name } } }
          }
        } } } }`,
        { item: itemId, after },
      );
      const values = res.node?.fieldValues;
      for (const fv of values?.nodes ?? []) {
        if (fv?.field?.id === ref.id) return fv.optionId ?? fv.iterationId ?? null;
      }
      if (!values?.pageInfo?.hasNextPage) return null;
      after = values.pageInfo.endCursor ?? null;
    }
  }

  async applyField(issueNodeId: string, field: string | null, next: unknown): Promise<void> {
    if (field === "parent") {
      await this.assertInRepo(issueNodeId);
      if (next == null) {
        const current = (await this.readField(issueNodeId, "parent")) as string | null;
        if (!current) return; // already has no parent
        await this.mutate(`mutation($parent:ID!, $child:ID!) { removeSubIssue(input:{issueId:$parent, subIssueId:$child}) { issue { id } } }`, { parent: current, child: issueNodeId });
        return;
      }
      await this.assertInRepo(next as string);
      // replaceParent: GitHub's own "Change parent" moves the issue in one step.
      await this.mutate(`mutation($parent:ID!, $child:ID!) { addSubIssue(input:{issueId:$parent, subIssueId:$child, replaceParent:true}) { issue { id } } }`, {
        parent: next,
        child: issueNodeId,
      });
      return;
    }
    if (field === "subIssues" || field === "blockedBy" || field === "blocking" || field === "relatesTo") {
      const delta = next as { added: string[]; removed: string[] };
      await this.assertInRepo(issueNodeId);
      for (const other of [...delta.added, ...delta.removed]) await this.assertInRepo(other);
      // Send only what GitHub doesn't hold yet, so a retry after a lost answer
      // never fails on a link the first try already made or removed.
      const have = new Set(await this.relationIds(issueNodeId, field));
      for (const other of delta.removed) {
        if (!have.has(other)) continue;
        if (field === "subIssues") await this.mutate(`mutation($parent:ID!, $child:ID!) { removeSubIssue(input:{issueId:$parent, subIssueId:$child}) { issue { id } } }`, { parent: issueNodeId, child: other });
        else if (field === "relatesTo") await this.mutate(`mutation($issue:ID!, $related:ID!) { removeRelatesTo(input:{issueId:$issue, relatedIssueId:$related}) { issue { id } } }`, { issue: issueNodeId, related: other });
        else await this.mutate(`mutation($issue:ID!, $blocker:ID!) { removeBlockedBy(input:{issueId:$issue, blockingIssueId:$blocker}) { issue { id } } }`, blockPair(issueNodeId, other, field));
      }
      // Removed just above, so it is no longer linked even though `have` had it.
      const unlinked = new Set(delta.removed.filter((x) => have.has(x)));
      for (const other of delta.added) {
        if (have.has(other) && !unlinked.has(other)) continue;
        if (field === "subIssues") await this.mutate(`mutation($parent:ID!, $child:ID!) { addSubIssue(input:{issueId:$parent, subIssueId:$child, replaceParent:true}) { issue { id } } }`, { parent: issueNodeId, child: other });
        else if (field === "relatesTo") await this.mutate(`mutation($issue:ID!, $related:ID!) { addRelatesTo(input:{issueId:$issue, relatedIssueId:$related}) { issue { id } } }`, { issue: issueNodeId, related: other });
        else await this.mutate(`mutation($issue:ID!, $blocker:ID!) { addBlockedBy(input:{issueId:$issue, blockingIssueId:$blocker}) { issue { id } } }`, blockPair(issueNodeId, other, field));
      }
      return;
    }
    if (field === "type") {
      // By node ID, so GitHub would take it for an issue transferred elsewhere.
      await this.assertInRepo(issueNodeId);
      await this.mutate(
        `mutation($issue:ID!, $type:ID) { updateIssueIssueType(input:{issueId:$issue, issueTypeId:$type}) { issue { id } } }`,
        { issue: issueNodeId, type: next ?? null },
      );
      return;
    }
    if (field === "title" || field === "body") {
      if (typeof next !== "string") throw new NonRetryableError(`the ${field === "title" ? "title" : "description"} is not text; nothing was written`);
      await this.restWrite("issues.update", {
        owner: this.owner,
        repo: this.repo,
        issue_number: await this.issueNumber(issueNodeId),
        ...(field === "title" ? { title: next } : { body: next }),
      });
      return;
    }
    if (field === "milestone") {
      await this.restWrite("issues.update", {
        owner: this.owner,
        repo: this.repo,
        issue_number: await this.issueNumber(issueNodeId),
        milestone: next == null ? null : Number(next),
      });
      return;
    }
    if (field === "labels" || field === "assignees") {
      const delta = next as { added: string[]; removed: string[] };
      const issue_number = await this.issueNumber(issueNodeId);
      if (field === "labels") {
        for (const name of delta.removed) {
          try {
            await this.restWrite("issues.removeLabel", { owner: this.owner, repo: this.repo, issue_number, name });
          } catch (e) {
            // 404: the label is already off the issue (removed concurrently),
            // which is the state this delta asked for.
            if ((e as { status?: number }).status !== 404) throw e;
          }
        }
        for (const name of delta.added) await this.restWrite("issues.addLabels", { owner: this.owner, repo: this.repo, issue_number, labels: [name] });
      } else {
        for (const login of delta.removed) await this.restWrite("issues.removeAssignees", { owner: this.owner, repo: this.repo, issue_number, assignees: [login] });
        if (delta.added.length) await this.restWrite("issues.addAssignees", { owner: this.owner, repo: this.repo, issue_number, assignees: delta.added });
      }
      return;
    }
    const meta = await this.loadMeta();
    const ref = this.refFor(field);
    const def = meta.fields.get(ref.id);
    if (!def) throw new NonRetryableError(`the ${ref.name} field is no longer in the project`);
    await this.assertInRepo(issueNodeId);
    const itemId = await this.itemFor(issueNodeId);
    if (next == null) {
      await this.mutate(
        `mutation($project:ID!, $item:ID!, $field:ID!) { clearProjectV2ItemFieldValue(input:{projectId:$project, itemId:$item, fieldId:$field}) { clientMutationId } }`,
        { project: meta.projectId, item: itemId, field: def.id },
      );
      return;
    }
    const valueKey = def.dataType === "ITERATION" ? "iterationId" : "singleSelectOptionId";
    // GitHub types both `singleSelectOptionId` and `iterationId` as String, not
    // ID: declaring `$value:ID!` makes GitHub refuse every project field write.
    await this.mutate(
      `mutation($project:ID!, $item:ID!, $field:ID!, $value:String!) {
        updateProjectV2ItemFieldValue(input:{projectId:$project, itemId:$item, fieldId:$field, value:{${valueKey}:$value}}) { clientMutationId }
      }`,
      { project: meta.projectId, item: itemId, field: def.id, value: next },
    );
  }

  /** The issue's sub-issues, blockers or blocked issues on GitHub now (node IDs, all pages). */
  private async relationIds(issueNodeId: string, field: "subIssues" | "blockedBy" | "blocking" | "relatesTo"): Promise<string[]> {
    const ids: string[] = [];
    let after: string | null = null;
    for (;;) {
      const res: { node: Record<string, LinkConnection | undefined> | null } = await this.gql<{ node: Record<string, LinkConnection | undefined> | null }>(
        `query($id:ID!, $after:String) { node(id:$id) { ... on Issue { ${field}(first:100, after:$after) { pageInfo { hasNextPage endCursor } nodes { id } } } } }`,
        { id: issueNodeId, after },
      );
      const conn = res.node?.[field];
      for (const n of conn?.nodes ?? []) if (n?.id) ids.push(n.id);
      if (!conn?.pageInfo?.hasNextPage) return ids;
      after = conn.pageInfo.endCursor ?? null;
    }
  }

  /**
   * Create the issue (SPEC §4.8, W3). Type is set afterwards through GraphQL,
   * because REST's create does not take an issue type; labels, assignees and the
   * milestone go in the create payload so GitHub records one create, not four
   * updates. Returns the new issue's node ID and number.
   */
  async createIssue(payload: CreateIssuePayload): Promise<{ nodeId: string; number: number }> {
    const created = await this.restWrite("issues.create", {
      owner: this.owner,
      repo: this.repo,
      title: payload.title,
      body: payload.body,
      ...(payload.labelNames.length ? { labels: payload.labelNames } : {}),
      ...(payload.assigneeLogins.length ? { assignees: payload.assigneeLogins } : {}),
      ...(payload.milestoneNumber != null ? { milestone: payload.milestoneNumber } : {}),
    });
    // Octokit resolves to the response ({ status, headers, data }); the issue is in `data`.
    const data = ((created as { data?: unknown } | null)?.data ?? {}) as { node_id?: unknown; number?: unknown };
    if (typeof data.node_id !== "string" || !data.node_id || typeof data.number !== "number") {
      throw new NonRetryableError("GitHub created the issue but returned no node ID; nothing else was written");
    }
    this.items.set(data.node_id, "");
    this.inRepo.add(data.node_id);
    return { nodeId: data.node_id, number: data.number };
  }

  /**
   * An issue this token's user already created from `payload` at or after `since`
   * (W3). A create whose answer was lost (a timeout, a 502 after GitHub committed)
   * is looked up before it is sent again, so a retry never makes a second issue.
   */
  async findCreatedIssue(payload: CreateIssuePayload, since: Date, taken: readonly string[] = []): Promise<{ nodeId: string; number: number } | null> {
    const me = await this.rest.users.getAuthenticated();
    const login = me.data.login;
    const from = byGithubClock(since, me.headers.date, 5 * 60_000);
    const res = await this.rest.issues.listForRepo({
      owner: this.owner,
      repo: this.repo,
      creator: login,
      state: "all",
      sort: "created",
      direction: "desc",
      since: from.toISOString(),
      per_page: 50,
    });
    const hit = res.data.find(
      (i) =>
        !i.pull_request &&
        !taken.includes(i.node_id) &&
        i.title === payload.title &&
        issueBody(i.body) === issueBody(payload.body) &&
        new Date(i.created_at).getTime() >= from.getTime(),
    );
    return hit ? { nodeId: hit.node_id, number: hit.number } : null;
  }

  /** Add an existing issue to the pinned project (W3); reuses the item lookup. */
  async addProjectItem(issueNodeId: string): Promise<void> {
    await this.itemFor(issueNodeId);
  }

  /** Post a comment on the issue (SPEC §4.8), as the token's user. */
  async addComment(issueNodeId: string, body: string): Promise<PostedComment> {
    const res = await this.restWrite("issues.createComment", {
      owner: this.owner,
      repo: this.repo,
      issue_number: await this.issueNumber(issueNodeId),
      body,
    });
    const data = ((res as { data?: unknown } | null)?.data ?? {}) as { id?: unknown; html_url?: unknown };
    return { id: data.id == null ? "" : String(data.id), url: typeof data.html_url === "string" ? data.html_url : "" };
  }

  /**
   * A comment with this text that the token's user posted on the issue at or
   * after `since`. A comment whose answer was lost (a timeout, a 502 after GitHub
   * committed) is looked up before it is sent again, so a retry never posts twice.
   */
  async findComment(issueNodeId: string, body: string, since: Date, taken: readonly string[] = []): Promise<PostedComment | null> {
    const me = await this.rest.users.getAuthenticated();
    const login = me.data.login.toLowerCase();
    const from = byGithubClock(since, me.headers.date, 60_000);
    const rows = await this.rest.paginate(this.rest.issues.listComments, {
      owner: this.owner,
      repo: this.repo,
      issue_number: await this.issueNumber(issueNodeId),
      since: from.toISOString(),
      per_page: 100,
    });
    // GitHub stores a comment with its line endings normalised and its ends trimmed.
    const text = (s: string) => s.replace(/\r\n/g, "\n").trim();
    const hit = rows.find((c) => !taken.includes(String(c.id)) && c.user?.login?.toLowerCase() === login && text(c.body ?? "") === text(body) && new Date(c.created_at).getTime() >= from.getTime());
    return hit ? { id: String(hit.id), url: hit.html_url } : null;
  }

  async closeIssue(issueNodeId: string): Promise<void> {
    await this.restWrite("issues.update", {
      owner: this.owner,
      repo: this.repo,
      issue_number: await this.issueNumber(issueNodeId),
      state: "closed",
      state_reason: "completed",
    });
  }

  async reopenIssue(issueNodeId: string): Promise<void> {
    // Reopen leaves Status alone (SPEC §4.8): state only, no state_reason.
    await this.restWrite("issues.update", {
      owner: this.owner,
      repo: this.repo,
      issue_number: await this.issueNumber(issueNodeId),
      state: "open",
    });
  }

  /** Issues this client has seen in the configured repo (it lives a few minutes). */
  private inRepo = new Set<string>();

  /**
   * Writes by node ID (Type, project fields) reach the issue wherever it lives:
   * one transferred to another repository must be refused like the REST writes.
   */
  private async assertInRepo(issueNodeId: string): Promise<void> {
    if (this.inRepo.has(issueNodeId)) return;
    await this.issueNumber(issueNodeId);
  }

  /**
   * The issue's number in the configured repo. REST writes address `owner/repo`
   * plus a number, so an issue transferred to another repo would send the write
   * to an unrelated issue here: the node's own repository must match (v5 1.1).
   */
  private async issueNumber(issueNodeId: string): Promise<number> {
    const res = await this.gql<{ node: { number: number; repository?: { nameWithOwner?: string } } | null }>(
      `query($id:ID!) { node(id:$id) { ... on Issue { number repository { nameWithOwner } } } }`,
      { id: issueNodeId },
    );
    const node = res.node;
    if (!node) throw new NonRetryableError("the issue no longer exists on GitHub");
    const actual = node.repository?.nameWithOwner ?? "";
    const expected = `${this.owner}/${this.repo}`;
    if (actual.toLowerCase() !== expected.toLowerCase()) {
      throw new NonRetryableError(`this issue now lives in ${actual || "another repository"}, not ${expected}; nothing was written`);
    }
    this.inRepo.add(issueNodeId);
    return node.number;
  }
}
