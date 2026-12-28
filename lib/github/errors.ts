// What a GitHub error means, in one place. Octokit throws errors shaped three
// ways — REST errors with a status, GraphQL errors with an `errors` list on an
// HTTP 200, and plain `fetch` failures with no status — and the rate-limit,
// not-found and permission checks were copied into the sync source, the outbox
// worker, the health view and the connection probe.

type GqlError = { type?: string };
type MaybeError = {
  status?: number;
  message?: string;
  errors?: GqlError[];
  headers?: Record<string, unknown>;
  response?: { status?: number; headers?: Record<string, unknown> };
};

const asError = (e: unknown) => (e && typeof e === "object" ? (e as MaybeError) : null);

/** The HTTP status, or null for a GraphQL error (200) and a network failure. */
export function errorStatus(e: unknown): number | null {
  const err = asError(e);
  const status = err?.response?.status ?? err?.status;
  return typeof status === "number" ? status : null;
}

export function errorHeaders(e: unknown): Record<string, unknown> {
  const err = asError(e);
  return (err?.response?.headers ?? err?.headers ?? {}) as Record<string, unknown>;
}

/** Whether a GraphQL answer carries an `errors` entry of this type. */
export function hasGqlError(e: unknown, type: "RATE_LIMITED" | "NOT_FOUND" | "FORBIDDEN"): boolean {
  const errors = asError(e)?.errors;
  return Array.isArray(errors) && errors.some((x) => x?.type === type);
}

/**
 * A 403 is only a rate limit when GitHub says so. Treating every 403 (e.g. a
 * revoked token or missing org approval) as "rate limited for 60s" hid real
 * permission failures behind a misleading chip.
 */
export function isRateLimit(e: unknown): boolean {
  // GraphQL reports its limit as HTTP 200 with a RATE_LIMITED error.
  if (hasGqlError(e, "RATE_LIMITED")) return true;
  const status = errorStatus(e);
  if (status === 429) return true;
  if (status !== 403) return false;
  const headers = errorHeaders(e);
  if (headers["x-ratelimit-remaining"] === "0" || headers["retry-after"]) return true;
  return /rate limit/i.test(String(asError(e)?.message ?? ""));
}

/**
 * GitHub's "no such node" GraphQL error, which still carries partial data. Not
 * when another node of the same answer failed for a reason of GitHub's own: it
 * is null too, and reading it as gone marked a live issue deleted.
 */
export function isNotFound(e: unknown): boolean {
  return hasGqlError(e, "NOT_FOUND") && asError(e)!.errors!.every((x) => x?.type === "NOT_FOUND" || x?.type === "FORBIDDEN");
}

/** A 403 that is not throttling: a missing permission or an unapproved app. */
export function isDenied(e: unknown): boolean {
  if (hasGqlError(e, "FORBIDDEN")) return true;
  return errorStatus(e) === 403 && !isRateLimit(e);
}

/**
 * Honour Retry-After, then x-ratelimit-reset, else assume 60s. The reset is the
 * hourly budget's: with budget left (a secondary limit) it says nothing about
 * the wait, and following it paused the sync for up to an hour.
 */
export function retryAfterMs(e: unknown): number {
  const headers = errorHeaders(e);
  const retryAfter = Number(headers["retry-after"]);
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  const remaining = headers["x-ratelimit-remaining"];
  const reset = remaining === undefined || String(remaining) === "0" ? Number(headers["x-ratelimit-reset"]) : NaN;
  if (Number.isFinite(reset) && reset > 0) {
    const delta = reset * 1000 - Date.now();
    if (delta > 0) return delta;
  }
  return 60_000;
}
