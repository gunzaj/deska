"use client";

// The GitHub connection in the UI (SPEC §3.3): `/api/connection` loaded on
// mount, again when the window comes back after a while, and on "Check
// again". Every state has its own words; an error is never shown as an empty
// list (the explorer asks `connectionProblem` before it says "No issues").
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GH_COMMANDS, type ConnectionStatus } from "@/lib/github/token-states";
import { Icon } from "../icons";
import { SettingsLink } from "../settings/settings-link";

type ConnectionCtx = {
  status: ConnectionStatus | null;
  checking: boolean;
  /** Ask GitHub again (`?refresh=1`). */
  recheck: () => Promise<ConnectionStatus | null>;
};

const Ctx = createContext<ConnectionCtx>({ status: null, checking: false, recheck: async () => null });

export const useConnection = () => useContext(Ctx);

const REFETCH_AFTER_MS = 60_000;
// The server answers from its cache (a failed sync updates it at once, D5),
// so this asks GitHub only when that cache is due.
const POLL_MS = 15_000;
const DISMISS_KEY = "deska.connection-banner-dismissed";

export async function fetchConnection(refresh = false): Promise<ConnectionStatus | null> {
  try {
    const res = await fetch(`/api/connection${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as ConnectionStatus) : null;
  } catch {
    return null;
  }
}

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const last = useRef(0);
  const source = useRef<ConnectionStatus["source"]>("token");

  const load = useCallback(async (refresh: boolean) => {
    last.current = Date.now();
    if (refresh) setChecking(true);
    // "Check again" with the GitHub CLI source: main reads its token again first (SPEC §2.3).
    if (refresh && source.current === "gh") await window.deska?.github?.recheck().catch(() => null);
    const s = await fetchConnection(refresh);
    if (s) {
      source.current = s.source;
      setStatus(s);
    }
    if (refresh) setChecking(false);
    return s;
  }, []);

  useEffect(() => {
    void load(false);
    const onFocus = () => {
      if (Date.now() - last.current > REFETCH_AFTER_MS) void load(false);
    };
    window.addEventListener("focus", onFocus);
    const t = setInterval(() => void load(false), POLL_MS);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(t);
    };
  }, [load]);

  const value = useMemo(() => ({ status, checking, recheck: () => load(true) }), [status, checking, load]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** States that mean GitHub data can't be trusted to be complete right now. */
export function connectionProblem(s: ConnectionStatus | null): boolean {
  return !!s && s.state !== "ok" && s.state !== "preview";
}

/** What to do about a state, under its message. */
export function problemHint(s: ConnectionStatus): string | null {
  const gh = s.source === "gh";
  switch (s.state) {
    case "missing-permission":
      return gh ? "Your GitHub CLI login can't read this. Check your access to the repository and project, then check again." : "Add the permission to the token on GitHub (Settings → Developer settings → Fine-grained tokens → Edit), then check again.";
    case "awaiting-approval":
      return gh
        ? "An org owner approves it under the org's Settings → Third-party Access → OAuth app policy. Or paste a token instead."
        : "An org owner approves fine-grained tokens under the org's Settings → Personal access tokens → Pending requests.";
    case "invalid":
      return gh ? `Run ${GH_COMMANDS.login} in a terminal, then check again.` : "Create a new token on GitHub and replace it in Settings.";
    case "gh-not-found":
      return `Install it (brew install gh) and run ${GH_COMMANDS.login} in a terminal, then check again. Showing cached data.`;
    case "gh-logged-out":
      return `Run ${GH_COMMANDS.login} in a terminal, then check again. Showing cached data.`;
    case "missing-scope":
      return s.command ? `Run ${s.command} in a terminal, then check again.` : null;
    case "offline":
      return "Showing cached data. Deska tries again in a moment.";
    case "rate-limited":
      return "Showing cached data until then.";
    case "missing":
      return "Connect a fine-grained token to load your repository.";
    default:
      return null;
  }
}

/** The banner over every page while the connection has a problem or the token expires soon. */
export function ConnectionBanner() {
  const { status, checking, recheck } = useConnection();
  // Dismissed per message: a different problem (or a new expiry date) shows again.
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY));
    } catch {}
  }, []);
  if (!status) return null;
  const problem = connectionProblem(status);
  if (!problem && !status.expiryWarning) return null;
  const signature = `${status.state}|${problem ? status.message : ""}|${status.expiryWarning ?? ""}`;
  if (dismissed === signature) return null;
  const dismiss = () => {
    setDismissed(signature);
    try {
      sessionStorage.setItem(DISMISS_KEY, signature);
    } catch {}
  };
  const tone = status.state === "invalid" || status.state === "missing" ? "bg-critical-soft" : "bg-warning-soft";
  return (
    <div role={problem ? "alert" : "status"} data-connection-state={status.state} className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-1.5 text-dsm ${tone}`}>
      <Icon name="alert" size={13} className="shrink-0" />
      <span className="min-w-0 flex-1">
        {problem ? <strong className="font-semibold">{status.message}</strong> : null}
        {problem && status.expiryWarning ? " · " : null}
        {status.expiryWarning}
        {problem && problemHint(status) ? <span className="text-muted"> {problemHint(status)}</span> : null}
      </span>
      {status.state === "missing" ? (
        <Link href="/onboarding" className="rounded-md px-2 py-0.5 font-medium hover:bg-hover active:bg-active">
          Connect GitHub
        </Link>
      ) : status.source === "gh" ? (
        // The GitHub CLI's token isn't replaced here: the way out is another source.
        status.state === "gh-not-found" || status.state === "gh-logged-out" || status.state === "invalid" || status.state === "awaiting-approval" ? (
          <SettingsLink page="github" className="rounded-md px-2 py-0.5 font-medium hover:bg-hover active:bg-active">
            Paste a token instead
          </SettingsLink>
        ) : null
      ) : status.state === "invalid" || status.expiryWarning ? (
        <SettingsLink page="github" className="rounded-md px-2 py-0.5 font-medium hover:bg-hover active:bg-active">
          Replace token
        </SettingsLink>
      ) : null}
      {problem && status.state !== "missing" && (status.state !== "invalid" || status.source === "gh") && (
        <button type="button" disabled={checking} onClick={() => void recheck()} className="rounded-md px-2 py-0.5 font-medium hover:bg-hover active:bg-active disabled:opacity-60">
          {checking ? "Checking…" : "Check again"}
        </button>
      )}
      <button type="button" aria-label="Dismiss" title="Dismiss" onClick={dismiss} className="rounded-md p-1 hover:bg-hover active:bg-active">
        <Icon name="x" size={13} />
      </button>
    </div>
  );
}
