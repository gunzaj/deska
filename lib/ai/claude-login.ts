// The Claude Code CLI's own sign-in (SPEC §4.9), as Settings → AI shows it. A
// subscription sign-in lasts about a month and can't be renewed once it ends,
// so Settings warns a few days ahead instead of letting AI assist fail.
// Plain data and a pure function: the client imports this file too.

/** What `claude auth status` says, and nothing else of it (no email, no organization). */
export type ClaudeLogin = { loggedIn: boolean; expiresAt: string | null };

/** How many days before the sign-in ends Settings starts warning. */
export const LOGIN_WARN_DAYS = 7;

export type ClaudeLoginState = "signed-out" | "expired" | "expiring" | "ok";

/** Which notice Settings shows; null when the CLI did not say. */
export function claudeLoginState(login: ClaudeLogin | null, now: number = Date.now()): ClaudeLoginState | null {
  if (!login) return null;
  if (!login.loggedIn) return "signed-out";
  const ends = login.expiresAt ? Date.parse(login.expiresAt) : NaN;
  if (!Number.isFinite(ends)) return "ok";
  if (ends <= now) return "expired";
  if (ends - now <= LOGIN_WARN_DAYS * 24 * 60 * 60 * 1000) return "expiring";
  return "ok";
}
