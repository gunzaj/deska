"use client";

// Onboarding (SPEC D3, D4, D15). Step 1: use the GitHub CLI's login or paste
// a token, see who it belongs to and what it can read. Step 2: the repository and org project,
// and which project field is Status, Priority, Sprint and the dimensions.
import { problemText } from "@/lib/client/problem";
import { useEffect, useState } from "react";
import type { ConnectionStatus } from "@/lib/github/token-states";
import type { SetupState } from "@/lib/server/project-setup";
import { Logo } from "../icons";
import { fetchConnection } from "../app/connection";
import { loadSetup, ProjectPicker } from "./mapping";
import { GithubCliOption, hasBridge, TOKEN_REFUSED_KEPT, TokenForm, TokenGuide, TokenSummary, useGithubCli } from "./token";
import { buttonClass } from "../ui/button";

/** Step 2: pick the project and map its fields; the app opens once both are stored. */
function ProjectStep({ onBack }: { onBack: () => void }) {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    loadSetup().then(setSetup, (e: unknown) => setError(problemText(e)));
  }, []);
  return (
    <main className="min-h-dvh overflow-auto p-6">
      <div className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-surface p-8">
        <Logo size={36} />
        <p className="mt-5 text-dxs font-medium uppercase tracking-wide text-faint">Step 2 of 2 · Project and fields</p>
        <h1 className="mt-1 text-dlg font-medium tracking-tight">Choose your project</h1>
        <p className="mt-1.5 text-dmd text-muted">
          The repository Deska reads issues from, and the project (owned by an organization or by a user) that plans them. Then tell Deska which project field is which: it keeps the
          mapping by field ID, so renaming a field on GitHub changes nothing here.
        </p>
        {error && (
          <p role="alert" className="mt-6 text-dsm font-medium text-critical">
            {error}
          </p>
        )}
        {setup && !setup.canDiscover && (
          <div className="mt-6 space-y-3">
            <p role="status" className="rounded-md border border-line bg-hover p-3 text-dsm">
              Choosing a project needs a connected token, in the Deska desktop app. This preview runs on sample data.
            </p>
            <button type="button" onClick={() => window.location.assign("/issues")} className={buttonClass("primary", "lg")}>
              Continue
            </button>
          </div>
        )}
        {setup?.canDiscover && setup.target?.source === "settings" && setup.mapping && !changing ? (
          <div className="mt-6 space-y-3 text-dsm">
            <p>
              Reading <strong className="font-semibold">{setup.target.repo}</strong> and “{setup.target.projectTitle}” ({setup.target.org} #{setup.target.projectNumber}).
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => window.location.assign("/issues")} className={buttonClass("primary", "lg")}>
                Continue
              </button>
              <button type="button" onClick={() => setChanging(true)} className="font-medium text-brand-text hover:underline">
                Choose Another Project
              </button>
            </div>
          </div>
        ) : setup?.canDiscover ? (
          <div className="mt-6">
            <ProjectPicker initial={setup.target} saveLabel="Save and open Deska" onDone={() => window.location.assign("/issues")} />
          </div>
        ) : null}
        <button type="button" onClick={onBack} className="mt-6 text-dsm font-medium text-brand-text hover:underline">
          Back to the Token
        </button>
      </div>
    </main>
  );
}

/** A token GitHub accepted: the app can open (problems show as banners there). */
const usable = (s: ConnectionStatus | null) => !!s?.login && s.state !== "invalid";

export function Onboarding() {
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [desktop, setDesktop] = useState<boolean | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [checking, setChecking] = useState(false);
  // GitHub refused a pasted token: it was deleted (Settings → "Replace Token" ended here), or gave way to the one before it.
  const [refused, setRefused] = useState(false);
  const { cli, reload: reloadCli } = useGithubCli();
  // The GitHub CLI source with something wrong (not installed, logged out, a missing scope, refused).
  const cliProblem = !!status && status.source === "gh" && status.state !== "ok";

  /** "Check Again": main reads the GitHub CLI's token again, then GitHub is asked. */
  async function checkAgain() {
    setChecking(true);
    await window.deska?.github?.recheck().catch(() => null);
    await reloadCli();
    setStatus(await fetchConnection(true));
    setChecking(false);
  }

  useEffect(() => {
    setDesktop(hasBridge());
    // `/onboarding?step=2`: the app sends a connected user here until a project is chosen.
    const query = new URLSearchParams(window.location.search);
    if (query.get("step") === "2") setStep(2);
    setRefused(query.get("refused") === "1");
    void fetchConnection().then(setStatus);
  }, []);

  const connected = usable(status) && !replacing;
  if (step === 2 && connected) return <ProjectStep onBack={() => setStep(1)} />;

  return (
    <main className="min-h-dvh overflow-auto p-6">
      <div className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-surface p-8">
        <Logo size={36} />
        <p className="mt-5 text-dxs font-medium uppercase tracking-wide text-faint">Step 1 of 2 · GitHub sign-in</p>
        <h1 className="mt-1 text-dlg font-medium tracking-tight">Connect GitHub</h1>
        <p className="mt-1.5 text-dmd text-muted">Deska reads one repository and one project (organization or personal) with your own GitHub login or token. No account, no server.</p>

        {desktop === false ? (
          <p role="status" className="mt-6 rounded-md border border-line bg-hover p-3 text-dsm">
            Token entry is only available in the Deska desktop app. This preview runs on sample data.
          </p>
        ) : null}

        {refused && connected && (
          <p role="alert" data-token-refused className="mt-6 text-dsm font-medium text-critical">
            {TOKEN_REFUSED_KEPT}
          </p>
        )}
        {refused && status?.state === "missing" && (
          <p role="alert" data-token-refused className="mt-6 text-dsm font-medium text-critical">
            GitHub refused the token you pasted (it is invalid or expired), so Deska deleted it. Your tasks and the cached GitHub data are still here: paste a token that works.
          </p>
        )}

        {status && !connected && status.state !== "missing" && status.state !== "preview" && (
          <div className="mt-6 space-y-3">
            <TokenSummary status={status} />
            {cliProblem && (
              <button type="button" disabled={checking} onClick={() => void checkAgain()} className={buttonClass("outline", "md")}>
                {checking ? "Checking…" : "Check Again"}
              </button>
            )}
          </div>
        )}

        {connected ? (
          <div className="mt-6 space-y-5">
            <TokenSummary status={status!} />
            {cliProblem && (
              <button type="button" disabled={checking} onClick={() => void checkAgain()} className={buttonClass("outline", "md")}>
                {checking ? "Checking…" : "Check Again"}
              </button>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setStep(2)}
                className={buttonClass("primary", "lg")}
              >
                Continue
              </button>
              <button type="button" onClick={() => setReplacing(true)} className="text-dsm font-medium text-brand-text hover:underline">
                {status?.source === "gh" ? "Paste a Token Instead" : "Use a Different Token"}
              </button>
            </div>
          </div>
        ) : desktop ? (
          <div className="mt-6 space-y-6">
            {status?.source !== "gh" || replacing ? (
              <GithubCliOption
                cli={cli}
                label="Use my GitHub CLI login"
                onChecked={(s) => {
                  setRefused(false);
                  setStatus(s);
                  setReplacing(false);
                }}
              />
            ) : null}
            <section aria-labelledby="paste-token" className="space-y-2">
              <h2 id="paste-token" className="text-dsm font-semibold">
                {cliProblem ? "Paste a Token Instead" : cli?.cli === "ok" ? "Or paste a token" : "Paste a token"}
              </h2>
              <TokenForm
                onChecked={(s, tokenRefused) => {
                  setRefused(tokenRefused);
                  setStatus(s);
                  setReplacing(false);
                }}
              />
            </section>
            <section aria-labelledby="token-guide">
              <h2 id="token-guide" className="mb-2 text-dsm font-semibold">
                How to create it
              </h2>
              <TokenGuide />
            </section>
          </div>
        ) : desktop === false ? (
          <section aria-labelledby="token-guide" className="mt-6">
            <h2 id="token-guide" className="mb-2 text-dsm font-semibold">
              How to create it
            </h2>
            <TokenGuide />
          </section>
        ) : null}
        {desktop && !connected && <SkipGithub />}
      </div>
    </main>
  );
}

/** Use Deska for personal tasks only: nothing about GitHub blocks the app. Reversible from the sidebar. */
function SkipGithub() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function skip() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/mode", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tasksOnly: true }) });
      if (!res.ok) throw new Error("failed");
      window.location.assign("/tasks");
    } catch {
      setError("Couldn't save that. Try again.");
      setBusy(false);
    }
  }
  return (
    <div className="mt-8 border-t border-line pt-5">
      <p className="text-dsm text-muted">Just want to manage tasks? You can connect GitHub later from the sidebar.</p>
      <button type="button" disabled={busy} onClick={() => void skip()} data-skip-github className={`mt-2 ${buttonClass("outline", "md")}`}>
        {busy ? "Opening…" : "Skip, Use Tasks Only"}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-dsm text-critical">
          {error}
        </p>
      )}
    </div>
  );
}
