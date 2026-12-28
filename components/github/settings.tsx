"use client";

// Settings → GitHub (SPEC D3, D15): the sign-in source, the token's owner,
// scopes, detected permissions and expiry; switch between the GitHub CLI's
// login and a pasted token; disconnect. Disconnecting deletes the token only:
// the GitHub cache and personal tasks stay (§2.3).
import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { useAppData } from "../app/provider";
import { useConnection } from "../app/connection";
import type { ConnectionStatus } from "@/lib/github/token-states";
import { GithubCliOption, hasBridge, TOKEN_REFUSED_KEPT, TokenForm, TokenGuide, TokenSummary, useGithubCli } from "./token";
import { buttonClass } from "../ui/button";

const REFUSED_KEY = "deska.token-refused";

export function GithubSettings() {
  const { viewer, refresh } = useAppData();
  const { status, checking, recheck } = useConnection();
  const [desktop, setDesktop] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const { cli } = useGithubCli();
  const viaCli = status?.source === "gh";
  // A refused token that gave way to the sign-in from before it: said after the reload below.
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem(REFUSED_KEY)) setRefused(true);
      sessionStorage.removeItem(REFUSED_KEY);
    } catch {}
  }, []);
  /** A different owner is a different local user: reload the app. */
  const afterSwitch = (s: ConnectionStatus | null, tokenRefused = false) => {
    if (tokenRefused && s?.login) {
      // While GitHub was refusing it, the app's polls got a 401 and stopped: load the app again.
      try {
        sessionStorage.setItem(REFUSED_KEY, "1");
      } catch {}
      window.location.assign("/settings/github?highlight=github-token");
    }
    // A refused token is already deleted, so onboarding finds none: tell it why.
    else if (!s?.login) window.location.assign(s?.state === "invalid" && s.source === "token" ? "/onboarding?refused=1" : "/onboarding");
    else if (s.login !== viewer) window.location.assign("/issues");
    // Any switch turned "GitHub writes" off: the edit controls follow the payload.
    else void recheck().then(refresh);
  };

  useEffect(() => setDesktop(hasBridge()), []);

  async function disconnect() {
    await window.deska?.token.clear();
    window.location.assign("/onboarding");
  }

  return (
    <section id="token" aria-labelledby="github-settings" className="space-y-5">
      <div className="flex items-center gap-2">
        <h2 id="github-settings" className="flex-1 text-dmd font-semibold">
          GitHub
        </h2>
        {status && status.state !== "preview" && (
          <button type="button" disabled={checking} onClick={() => void recheck()} data-setting="github-check" className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-dsm font-medium hover:bg-hover active:bg-active disabled:opacity-60">
            <Icon name="refresh" size={12} />
            {checking ? "Checking…" : "Check Again"}
          </button>
        )}
      </div>

      <div data-setting="github-signin">
        {!status ? (
          <p className="text-muted">Loading…</p>
        ) : status.state === "preview" ? (
          <p role="status" className="rounded-md border border-line bg-hover p-3 text-dsm">
            This preview runs on sample data as @{viewer}. Connecting a GitHub token works only in the Deska desktop app.
          </p>
        ) : (
          <TokenSummary status={status} />
        )}
      </div>

      {desktop && cli && !viaCli && (
        <div data-setting="github-cli" className="space-y-2 border-t border-line pt-5">
          <h3 className="text-dsm font-semibold">Use GitHub CLI login</h3>
          <p className="text-dsm text-muted">
            Sign in with the GitHub CLI (<code>gh</code>) you already use instead of a pasted token. The stored token is deleted; Deska reads the CLI&apos;s token when it starts and never stores it.
            &quot;GitHub writes&quot; turns off, as after any token change.
          </p>
          <GithubCliOption cli={cli} label="Use GitHub CLI login" always onChecked={afterSwitch} />
        </div>
      )}

      {desktop && (
        <div data-setting="github-token" className="space-y-2 border-t border-line pt-5">
          <h3 className="text-dsm font-semibold">{viaCli ? "Paste a Token Instead" : "Replace Token"}</h3>
          <p className="text-dsm text-muted">
            {viaCli
              ? "A pasted token replaces the GitHub CLI login as the source. \"GitHub writes\" turns off, as after any token change. Your tasks and the cached GitHub data stay."
              : "A new token replaces the stored one. Your tasks and the cached GitHub data stay."}
          </p>
          {refused && (
            <p role="alert" data-token-refused className="text-dsm font-medium text-critical">
              {TOKEN_REFUSED_KEPT}
            </p>
          )}
          <TokenForm submitLabel={viaCli ? "Use This Token" : "Replace"} onChecked={afterSwitch} />
          <button type="button" onClick={() => setShowGuide((v) => !v)} className="text-dsm font-medium text-brand-text hover:underline">
            {showGuide ? "Hide" : "How to create it"}
          </button>
          {showGuide && <TokenGuide />}
        </div>
      )}

      {desktop && status?.state !== "missing" && (
        <div data-setting="github-disconnect" className="space-y-2 border-t border-line pt-5">
          <h3 className="text-dsm font-semibold">Disconnect GitHub</h3>
          <p className="text-dsm text-muted">
            {viaCli ? "Stops using the GitHub CLI login. The GitHub CLI itself stays logged in." : "Deletes the token from this Mac."} The cached GitHub data and your tasks stay.
          </p>
          {confirming ? (
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void disconnect()} className={buttonClass("danger", "md")}>
                <Icon name="logout" size={13} />
                Disconnect
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="inline-flex h-8 items-center rounded-md px-3 font-medium hover:bg-hover active:bg-active">
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} className={buttonClass("outline", "md")}>
              <Icon name="logout" size={13} />
              Disconnect GitHub…
            </button>
          )}
        </div>
      )}
    </section>
  );
}
