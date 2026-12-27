// Break Down, assembled on the server (SPEC §4.9): the issue as triage reads it,
// its sub-issues from the cache and the user's note. The model is asked only
// here, when the user asks; its tickets are text until the user creates them.
import { getStore } from "../store";
import { breakdownTask, type BreakdownInput } from "./breakdown";
import { startJob, type Job } from "./runner";
import { triageInput } from "./triage-service";

export async function breakdownInput(number: number, note: string): Promise<BreakdownInput | null> {
  const input = await triageInput(number);
  if (!input) return null;
  const store = await getStore();
  const nodeId = store.issueByNumber(number)?.nodeId;
  const existing = [...store.issues.values()]
    .filter((i) => i.parentNodeId === nodeId)
    .sort((a, b) => a.number - b.number)
    .map((i) => ({ number: i.number, title: i.title, state: i.state }));
  const { title, state, author, updatedAt, url, body, comments, parent } = input;
  return { number, title, state, author, updatedAt, url, body, comments, parent, existing, note };
}

/** Asks the model how to split this issue; null when it isn't cached. */
export async function startBreakdown(number: number, note: string): Promise<Job | null> {
  const input = await breakdownInput(number, note);
  return input ? startJob(breakdownTask(input)) : null;
}
