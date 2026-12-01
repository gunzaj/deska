// The operation allowlist (SPEC §4.8): the only GitHub writes Deska may ever
// send, and the checks that refuse everything else before a request leaves the
// process. Kept apart from the write client so the rule is one file to read and
// one file to test.
import { NonRetryableError } from "../outbox/worker";

/**
 * SPEC §4.8: the only GitHub operations Deska may ever send. Anything else
 * throws before a request leaves the process. There is no delete in this list and
 * no field, option or iteration mutation: a test fails when one is added.
 */
export const ALLOWED_MUTATIONS: readonly string[] = [
  // Add an issue to the pinned project (before setting its fields).
  "addProjectV2ItemById",
  // Set or clear a project field value (Sprint, Status, Priority, dimensions).
  "updateProjectV2ItemFieldValue",
  "clearProjectV2ItemFieldValue",
  // Set an issue's type.
  "updateIssueIssueType",
  // Relationships: parent / sub-issues, "blocked by" / "blocking" and "relates to". These
  // link or unlink two issues; neither issue is changed or deleted.
  "addSubIssue",
  "removeSubIssue",
  "addBlockedBy",
  "removeBlockedBy",
  "addRelatesTo",
  "removeRelatesTo",
];

/** REST writes the allowlist covers. The REST client is only called through these. */
export const ALLOWED_REST_WRITES: readonly string[] = [
  // Milestone and close/reopen (state, state_reason).
  "issues.update",
  // Create issue (W3).
  "issues.create",
  // Labels and assignees, as deltas.
  "issues.addLabels",
  "issues.removeLabel",
  "issues.addAssignees",
  "issues.removeAssignees",
  // Post a comment on an issue. Comments are never edited or deleted.
  "issues.createComment",
];

/**
 * The operation allowlist is checked here, not at the call sites: every GraphQL
 * mutation and every REST write goes through these two methods, so an operation
 * added anywhere in this class is refused unless it is on the list.
 */
export class WriteRefused extends NonRetryableError {
  constructor(message: string) {
    super(message);
    this.name = "WriteRefused";
  }
}

/** The mutation's name: the first field inside a GraphQL `mutation` document. */
export function mutationName(query: string): string {
  const m = /\bmutation\b[^{]*\{\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(query);
  if (!m) throw new WriteRefused("refusing a GraphQL mutation without a name");
  return m[1]!;
}

/** Throws unless the mutation is on the allowlist (SPEC §4.8). Exported for the test. */
export function assertAllowedMutation(query: string): string {
  const name = mutationName(query);
  if (!ALLOWED_MUTATIONS.includes(name)) throw new WriteRefused(`refusing GitHub mutation ${name}: not in the operation allowlist (SPEC §4.8)`);
  return name;
}

/** Throws unless the REST write is on the allowlist (SPEC §4.8). Exported for the test. */
export function assertAllowedRest(op: string): string {
  if (!ALLOWED_REST_WRITES.includes(op)) throw new WriteRefused(`refusing GitHub REST write ${op}: not in the operation allowlist (SPEC §4.8)`);
  return op;
}
