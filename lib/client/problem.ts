// What a failure says to the person (DESIGN-PASS-2 §9, "Words"): what happened
// and what to do, never a status code or the browser's own "Failed to fetch".
// A route that answers with its own `error` text is shown as it is: the server
// already wrote that sentence for a person.

/** A failed request that brought no message of its own. */
export function requestProblem(status: number): string {
  if (status === 401 || status === 403) return "Deska is not allowed to do that. Check the GitHub connection in Settings, then try again.";
  if (status === 404) return "That is no longer there. Reload the page and try again.";
  if (status === 409) return "It changed somewhere else in the meantime. Reload the page and try again.";
  if (status === 413) return "That is too large to save. Shorten it and try again.";
  if (status === 429) return "GitHub's rate limit was reached. Wait a few minutes and try again.";
  if (status >= 500) return "Deska's local server had a problem. Try again.";
  return "That did not work. Try again.";
}

/** The browser's words for "no answer at all" (Chromium, Safari, Firefox). */
const UNREACHABLE = /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|fetch failed)$/i;

/** The text for anything caught: a sentence for the person, whatever was thrown. */
export function problemText(e: unknown): string {
  const message = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if ((e instanceof TypeError && !message) || UNREACHABLE.test(message.trim())) return "Couldn't reach Deska's local server. Check that Deska is running, then try again.";
  return message.trim() || "That did not work. Try again.";
}
