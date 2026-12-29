// One request to POST /api/issues, and what its answer means for the form that
// sent it (SPEC §4.8). Shared by New Issue and Break Down.
import { problemText, requestProblem } from "./problem";

export type CreateRequest = {
  title: string;
  body: string;
  typeId: string | null;
  milestoneId: string | null;
  labelIds: string[];
  assigneeLogins: string[];
  fields: { field: string; next: string }[];
  parentNodeId: string | null;
  idempotencyKey: string;
};

export type CreateOutcome =
  /** On GitHub with everything set. */
  | { kind: "created"; number: number | null }
  /** The outbox has it and sends it when GitHub answers. */
  | { kind: "queued" }
  /** On GitHub, but a later step failed: creating it again would make a second issue. */
  | { kind: "partial"; number: number; error: string | null }
  /**
   * Not created. `settled`: the server recorded or refused it, so trying again is
   * a new ticket; otherwise it may still land, and the same key must be used.
   */
  | { kind: "failed"; error: string; settled: boolean };

type Answer = { entry?: { status?: string; error?: string | null; result?: { number?: number } | null }; error?: string } | null;

/** Creates whose form is waiting for the answer, or had it: the form says how they ended. */
const answered = new Set<string>();
export const formReports = (idempotencyKey: string) => answered.has(idempotencyKey);

export async function createIssueRequest(body: CreateRequest): Promise<CreateOutcome> {
  answered.add(body.idempotencyKey);
  const out = await request(body);
  if (out.kind === "queued" || (out.kind === "failed" && !out.settled)) answered.delete(body.idempotencyKey);
  return out;
}

async function request(body: CreateRequest): Promise<CreateOutcome> {
  let res: Response;
  try {
    res = await fetch("/api/issues", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    return { kind: "failed", error: problemText(e), settled: false };
  }
  const out = (await res.json().catch(() => null)) as Answer;
  const number = out?.entry?.result?.number ?? null;
  if (res.status === 202) return { kind: "queued" };
  if (res.ok) return { kind: "created", number };
  if (number) return { kind: "partial", number, error: out?.entry?.error ?? null };
  return { kind: "failed", error: out?.error ?? out?.entry?.error ?? requestProblem(res.status), settled: !!out?.entry || res.status < 500 };
}

/** The form's field values as the request takes them. */
export const fieldList = (fields: Record<string, string>) =>
  Object.entries(fields)
    .filter(([, v]) => v)
    .map(([field, next]) => ({ field, next }));
