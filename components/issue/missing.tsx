"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { IssueLookup } from "@/lib/server/lookup";
import { useAppData } from "../app/provider";
import { Icon } from "../icons";
import { EmptyHint } from "../props";
import { btn } from "../ui/popover";

/** The server's reasons, plus "missing": GitHub had it but the row did not arrive. */
type Missing = Extract<IssueLookup, { found: false }>["reason"] | "missing";

const HINT: Record<Missing, string> = {
  "not-found": "GitHub has no issue with this number in this repository. It may be a pull request.",
  "sample-data": "The sample data has no issue with this number.",
  "not-connected": "GitHub is not connected, so Deska can't look it up.",
  "rate-limited": "GitHub's rate limit is used up for now. Try again in a few minutes.",
  failed: "Deska couldn't reach GitHub to look it up. Try again in a moment.",
  missing: "GitHub has this issue, but its data did not arrive. Try again.",
};

/** A failed or limited lookup is worth another try; a missing issue is not. */
const RETRYABLE = new Set<Missing>(["failed", "rate-limited", "missing"]);

/**
 * The panel for an issue the cache doesn't hold (one closed before the import
 * window, usually): ask the server to fetch it from GitHub. When it arrives
 * the data refresh puts it in the cache and the caller shows the issue.
 */
export function MissingIssue({ number, onClose }: { number: number; onClose?: () => void }) {
  const { refresh } = useAppData();
  const [reason, setReason] = useState<Missing | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Closing the panel cancels the request; its answer is of no use then.
    const controller = new AbortController();
    let live = true;
    setReason(null);
    void (async () => {
      const res = await fetch(`/api/issues/${number}/lookup`, { method: "POST", signal: controller.signal }).catch(() => null);
      const out = res?.ok ? ((await res.json().catch(() => null)) as IssueLookup | null) : null;
      if (!live) return;
      if (!out) {
        setReason("failed");
        return;
      }
      if (!out.found) {
        setReason(out.reason);
        return;
      }
      // Found: refresh, then look again. If the panel is still here afterwards,
      // the cache update did not deliver the row.
      await refresh();
      if (live) setReason("missing");
    })();
    return () => {
      live = false;
      controller.abort();
    };
  }, [number, refresh, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return (
    <div className="flex h-full flex-col" data-issue-lookup={reason ?? "looking"}>
      {onClose && (
        <div className="flex h-12 items-center justify-end border-b border-line px-3">
          <button type="button" onClick={onClose} aria-label="Close" className={btn.icon}>
            <Icon name="x" size={16} />
          </button>
        </div>
      )}
      {reason ? (
        <EmptyHint
          icon="search"
          title={`Issue #${number} wasn't found`}
          hint={HINT[reason]}
          action={
            RETRYABLE.has(reason) ? (
              <button type="button" onClick={retry} data-issue-lookup-retry className={btn.outline}>
                <Icon name="refresh" size={13} />
                Try Again
              </button>
            ) : (
              <Link href="/issues" onClick={onClose} className={btn.outline}>
                All Issues
              </Link>
            )
          }
        />
      ) : (
        <div role="status">
          <EmptyHint pending icon="clock" title={`Looking up #${number} on GitHub…`} hint="It isn't in Deska yet. Issues closed long ago are fetched when you ask for them." />
        </div>
      )}
    </div>
  );
}
