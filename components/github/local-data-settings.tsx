"use client";

// Settings → Local data (SPEC D8, §4.7): backups, export / import, and the two
// resets. Everything here is about data on this Mac that GitHub does not have
// (tasks, views, snoozes, watches, settings); none of it carries the token.
import { problemText, requestProblem } from "@/lib/client/problem";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "../icons";
import { importSummary } from "@/lib/client/import-summary";
import { useAppViews } from "../app/provider";
import { buttonClass } from "../ui/button";

type Backup = { name: string; createdAt: string; reason: string; bytes: number };
type Health = { error: string | null; failedAt: string | null; mirrorError: string | null; mirrorDir: string | null; mirrored: number; missing: number };
type Status = { database: { ok: boolean; error: string | null }; backups: { enabled: boolean; items: Backup[]; health?: Health } };
type Step = null | "cache" | "all-1" | "all-2";

const button = buttonClass("outline", "md");
const danger = buttonClass("danger", "md");
const plain = "inline-flex h-8 items-center rounded-md px-3 font-medium hover:bg-hover active:bg-active";

/** A backup older than this means the daily one is not happening (the app has not run, or it fails). */
const STALE_MS = 3 * 86_400_000;

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

async function post(url: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : requestProblem(res.status));
  return out;
}

export function LocalDataSettings() {
  const { reloadViews } = useAppViews();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [step, setStep] = useState<Step>(null);
  // The second backup folder is chosen in the desktop shell's own dialog (window.deska); absent in a browser preview.
  const desktop = typeof window === "undefined" ? undefined : window.deska?.desktop;
  const canPickFolder = typeof desktop?.chooseBackupFolder === "function";

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/local-data/status");
      setStatus((await res.json()) as Status);
    } catch {
      setStatus(null);
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function run(fn: () => Promise<string | void>, after?: () => void) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ kind: "ok", text });
      setStep(null);
      await load();
      after?.();
    } catch (e) {
      setMessage({ kind: "error", text: problemText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File) {
    await run(async () => {
      let doc: unknown;
      try {
        doc = JSON.parse(await file.text());
      } catch {
        throw new Error("This file is not valid JSON.");
      }
      const out = (await post("/api/local-data/import", doc)) as Parameters<typeof importSummary>[0];
      // Settings is a dialog over the app: its sidebar shows the imported views now.
      await reloadViews();
      return importSummary(out);
    });
  }

  async function folder(action: "chooseBackupFolder" | "clearBackupFolder") {
    await run(async () => {
      const r = await desktop?.[action]();
      if (r?.error) throw new Error(r.error);
      return action === "clearBackupFolder" ? "Backups are no longer copied to a second folder." : r?.state.prefs.backupFolder ? "Copying backups to the second folder." : undefined;
    });
  }

  const backups = status?.backups;
  const newest = backups?.items[0];
  const health = backups?.health;
  const stale = !!newest && Date.now() - new Date(newest.createdAt).getTime() > STALE_MS;
  return (
    <section id="local-data" aria-labelledby="local-data-settings" className="space-y-5">
      <h2 id="local-data-settings" className="text-dmd font-semibold">
        Local data
      </h2>
      <p className="text-dsm text-muted">Tasks, views, snoozes, watches and settings live on this Mac only. Backups and exports never contain your GitHub token or the cached GitHub data.</p>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-dsm font-medium ${message.kind === "error" ? "text-critical" : ""}`}>
          {message.text}
        </p>
      )}

      <div data-setting="data-backups" className="space-y-2">
        <h3 className="text-dsm font-semibold">Backups</h3>
        {!backups ? (
          <p className="text-muted">Loading…</p>
        ) : !backups.enabled ? (
          <p className="text-dsm text-muted">Automatic backups run in the desktop app.</p>
        ) : (
          <>
            <p className="text-dsm text-muted" data-last-backup>
              {newest ? `Last backup ${when(newest.createdAt)} · ${backups.items.length} kept (every one of the last 14 days, then one a week for 8 weeks).` : "No backup yet. One is taken daily and before every update of the database."}
            </p>
            {(health?.error || stale) && (
              <p role="alert" className="text-dsm font-medium text-critical" data-backup-warning>
                {health?.error ? `The last backup failed: ${health.error}` : `The newest backup is from ${when(newest!.createdAt)}. Backups are due daily while Deska runs.`}
              </p>
            )}
            <button type="button" disabled={busy} onClick={() => void run(async () => (await post("/api/local-data/backup"), "Backup saved."))} className={button}>
              <Icon name="save" size={13} />
              Back Up Now
            </button>

            <div data-setting="data-mirror" className="space-y-2 pt-3" data-mirror>
              <h4 className="text-dsm font-semibold">Second folder</h4>
              <p className="text-dsm text-muted">
                Every backup is also copied here, so losing this Mac&apos;s disk does not lose the backups too. Pick a folder that iCloud Drive, a Nextcloud or Dropbox client or an external drive keeps safe.
              </p>
              {health?.mirrorDir ? (
                <>
                  <p className="break-all font-mono text-dxs" data-mirror-dir>
                    {health.mirrorDir}
                  </p>
                  {health.mirrorError ? (
                    <p role="alert" className="text-dsm font-medium text-critical" data-mirror-error>
                      Not copied: {health.mirrorError}
                    </p>
                  ) : (
                    <p className="text-dsm text-muted" data-mirror-ok>
                      {health.missing === 0 ? "Up to date." : `${health.missing} not copied yet.`}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-dsm text-muted">None chosen.</p>
              )}
              {canPickFolder ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => void folder("chooseBackupFolder")} className={button}>
                    <Icon name="plus" size={13} />
                    {health?.mirrorDir ? "Change Folder…" : "Choose Folder…"}
                  </button>
                  {health?.mirrorDir && (
                    <button type="button" disabled={busy} onClick={() => void folder("clearBackupFolder")} className={plain}>
                      Stop Copying
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-dsm text-muted">Choosing a folder works in the Deska desktop app.</p>
              )}
            </div>
          </>
        )}
      </div>

      <div data-setting="data-export" className="space-y-2 border-t border-line pt-5">
        <h3 className="text-dsm font-semibold">Export and import</h3>
        <p className="text-dsm text-muted">Import merges by ID: rows that already exist stay as they are, and the GitHub cache is never touched.</p>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/api/local-data/export" download className={button}>
            <Icon name="save" size={13} />
            Export
          </a>
          <label className={`${button} cursor-pointer`} data-setting="data-import">
            <Icon name="plus" size={13} />
            Import…
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importFile(f);
              }}
            />
          </label>
        </div>
      </div>

      <div data-setting="data-reset-cache" className="space-y-2 border-t border-line pt-5">
        <h3 className="text-dsm font-semibold">Reset GitHub cache</h3>
        <p className="text-dsm text-muted">Deletes the issues and project data copied from GitHub and imports them again. Your tasks, views and settings stay.</p>
        {step === "cache" ? (
          <div className="flex items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void run(async () => (await post("/api/local-data/reset-cache"), "Cache reset. Importing from GitHub again…"), () => window.location.assign("/importing"))} className={danger}>
              <Icon name="refresh" size={13} />
              Reset Cache
            </button>
            <button type="button" onClick={() => setStep(null)} className={plain}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" disabled={busy} onClick={() => setStep("cache")} className={button}>
            <Icon name="refresh" size={13} />
            Reset GitHub Cache…
          </button>
        )}
      </div>

      <div data-setting="data-reset-all" className="space-y-2 border-t border-line pt-5">
        <h3 className="text-dsm font-semibold">Reset everything</h3>
        <p className="text-dsm text-muted">Deletes all local data and the cache and starts onboarding again. A backup is taken first. The GitHub token stays until you disconnect it.</p>
        {step === "all-1" ? (
          <div className="space-y-2" role="group" aria-label="Confirm Reset">
            <p className="text-dsm font-medium">This deletes every task, project, label, saved view, snooze and watch on this Mac.</p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setStep("all-2")} className={danger}>
                Continue
              </button>
              <button type="button" onClick={() => setStep(null)} className={plain}>
                Cancel
              </button>
            </div>
          </div>
        ) : step === "all-2" ? (
          <div className="space-y-2" role="group" aria-label="Confirm Reset Again">
            <p className="text-dsm font-medium">Last chance. Reset everything now?</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(async () => (await post("/api/local-data/reset-all", { confirm: "reset-everything" }), "Everything was reset."), () => window.location.assign("/onboarding"))}
                className={danger}
              >
                <Icon name="trash" size={13} />
                Yes, Reset Everything
              </button>
              <button type="button" onClick={() => setStep(null)} className={plain}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={busy} onClick={() => setStep("all-1")} className={button}>
            <Icon name="trash" size={13} />
            Reset Everything…
          </button>
        )}
      </div>
    </section>
  );
}
