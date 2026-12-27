// Break Down (SPEC §4.9): one issue becomes a list of suggested sub-issues. Pure:
// the server assembles the input and the tests build the same task from fixtures.
// A suggestion fills editable rows; nothing is created until the user creates it.
import { z } from "zod/v4";
import { ISSUE_TITLE_MAX } from "../issue-text";
import { BREAKDOWN_INSTRUCTIONS } from "./prompts/breakdown";
import type { AiTask } from "./prompt";
import { triageData, type TriageIssueInput } from "./triage";

export const BREAKDOWN_FEATURE = "epic-breakdown";
/** Most tickets one suggestion holds. */
export const MAX_BREAKDOWN_TICKETS = 12;
export const MAX_BREAKDOWN_QUESTIONS = 5;
/** Characters of the user's note. */
export const MAX_BREAKDOWN_NOTE = 1_000;
/** How many existing sub-issues are sent, so they are not suggested again. */
export const MAX_EXISTING = 100;

export type BreakdownSuggestion = { tickets: { title: string; description: string }[]; questions: string[] };

export type BreakdownInput = Pick<TriageIssueInput, "number" | "title" | "state" | "author" | "updatedAt" | "url" | "body" | "comments" | "parent"> & {
  existing: { number: number; title: string; state: string }[];
  note: string;
};

export const breakdownSchema: z.ZodType<BreakdownSuggestion> = z.object({
  tickets: z.array(z.object({ title: z.string().trim().min(1).max(ISSUE_TITLE_MAX), description: z.string().max(4_000) })).max(MAX_BREAKDOWN_TICKETS),
  questions: z.array(z.string().trim().min(1).max(400)).max(MAX_BREAKDOWN_QUESTIONS),
});

/** The blocks triage sends about the issue itself; labels, fields and duplicates are not needed here. */
const ISSUE_BLOCKS = new Set(["issue", "description", "comments, newest first"]);

export function breakdownTask(input: BreakdownInput): AiTask {
  const existing = input.existing.slice(0, MAX_EXISTING);
  const about = triageData({ ...input, labels: [], repoLabels: [], choices: { status: null, priority: null, dimension: null, sprint: null }, candidates: [] });
  return {
    feature: BREAKDOWN_FEATURE,
    subjectKind: "issue",
    subject: String(input.number),
    subjectVersion: JSON.stringify([input.updatedAt, input.note, existing]),
    instructions: BREAKDOWN_INSTRUCTIONS,
    data: [
      ...about.filter((b) => ISSUE_BLOCKS.has(b.label)),
      { label: "existing sub-issues", text: existing.length ? existing.map((s) => `#${s.number} ${s.title.slice(0, 300)} (${s.state})`).join("\n") : "(none)" },
      ...(input.note ? [{ label: "note", text: input.note.slice(0, MAX_BREAKDOWN_NOTE) }] : []),
    ],
    schema: breakdownSchema,
    schemaName: "epic_breakdown",
  };
}
