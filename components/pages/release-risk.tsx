"use client";

// The Risk section of a Release page (IMPROVEMENTS F2).
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { encodeState } from "@/lib/client/explorer";
import { PRESETS } from "@/lib/client/presets";
import { releaseRisk } from "@/lib/client/risk";
import { onOrAfterStart, scopeSince } from "@/lib/client/sprint";
import { isUnauthorized } from "@/lib/client/session";
import type { ClientIssue, ClientRelease } from "@/lib/client/types";
import type { Filter } from "@/lib/views/view";
import { useOpenIssue } from "../app/open-issue";
import { useAppData } from "../app/provider";
import { Icon } from "../icons";
import { useToday } from "../tasks/notifications";

/** The route's answer: which issues, and when each one was added or got a Status that counts as done. */
type Scope = { nodeIds: string[]; added?: { nodeId: string; at: string }[]; done?: { nodeId: string; at: string }[] };
export type ScopeAdded = { ids: string[]; /** Node ID → when; null while loading and after a failed read, when there is nothing to replay. */ history: { added: Map<string, string>; done: Map<string, string> } | null; loaded: boolean };

/** Requests in flight, by release: the sprint header and the risk section ask at the same moment, and share one. */
const scopeRequests = new Map<string, { issues: unknown; req: Promise<Scope | null> }>();
/** An edit changes the rows more than once (shown, then saved): ask once for the lot. */
const REREAD_MS = 300;

function scopeAdded(key: string, issues: unknown, releaseId: string, since: string, done: string): Promise<Scope | null> {
  const pending = scopeRequests.get(key);
  // One asked before the rows changed may not know the change.
  if (pending && pending.issues === issues) return pending.req;
  const req = fetch(`/api/releases/${encodeURIComponent(releaseId)}/scope-added?since=${scopeSince(since)}${done ? `&done=${encodeURIComponent(done)}` : ""}`)
    .then(async (res) => {
      if (isUnauthorized(res) || !res.ok) return null;
      return (await res.json()) as Scope;
    })
    .catch(() => null)
    .finally(() => {
      if (scopeRequests.get(key)?.req === req) scopeRequests.delete(key);
    });
  scopeRequests.set(key, { issues, req });
  return req;
}

const NOT_LOADED: ScopeAdded = { ids: [], history: null, loaded: false };

/** Issues F0 saw set to this Release on or after its start. A failed load just means none are shown. Without a release (Home with no sprint in progress) nothing is asked. Read again when the rows change (an edit, a sync), keeping the last answer until the new one is here. */
export function useScopeAdded(release: ClientRelease | null): ScopeAdded {
  const [state, setState] = useState<(ScopeAdded & { key: string }) | null>(null);
  const { issues, meta } = useAppData().data;
  const { tz } = useToday();
  const done = meta.mapping.doneStatusIds.join(",");
  const id = release?.id ?? null;
  const since = release?.startDate ?? null;
  const key = id && since ? `${id}:${since}:${tz}:${done}` : null;
  const answered = useRef<string | null>(null);
  useEffect(() => {
    if (!key || !id || !since) return;
    let live = true;
    const read = () => void scopeAdded(key, issues, id, since, done).then((scope) => {
      if (!live || (!scope && answered.current === key)) return; // a failed second read keeps what the first one said
      if (scope) answered.current = key;
      const at = (list: Scope["added"] = []) => new Map(onOrAfterStart(list, since, tz).map((x) => [x.nodeId, x.at]));
      const added = at(scope?.added);
      setState({ key, ids: scope?.added ? [...added.keys()] : (scope?.nodeIds ?? []), history: scope && { added, done: at(scope.done) }, loaded: true });
    });
    const timer = window.setTimeout(read, answered.current === key ? REREAD_MS : 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [id, since, tz, done, key, issues]);
  return key && state?.key === key ? state : NOT_LOADED;
}

const explorer = (filters: Parameters<typeof encodeState>[0]["filters"]) => `/issues?s=${encodeState({ ...PRESETS.all, filters })}`;

function Group({ id, title, hint, issues, href }: { id: string; title: string; hint: string; issues: ClientIssue[]; href?: string }) {
  const open = useOpenIssue();
  return (
    <section aria-label={title} data-risk={id} className="min-w-0">
      <div className="flex items-baseline gap-2">
        <h3 className="text-dsm font-semibold">
          {title} <span className="tabular-nums text-faint" data-risk-count>{issues.length}</span>
        </h3>
        {issues.length > 0 && href && (
          <Link href={href} className="text-dxs text-brand-text hover:underline">
            View in explorer
          </Link>
        )}
      </div>
      <p className="text-dxs text-faint">{hint}</p>
      {issues.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {issues.slice(0, 6).map((i) => (
            <li key={i.nodeId} className="truncate text-dsm">
              <button type="button" data-tab-issue={i.number} onClick={() => open(i.number)} className="text-left hover:underline">
                <span className="text-faint">#{i.number}</span> {i.title}
              </button>
            </li>
          ))}
          {issues.length > 6 && <li className="text-dxs text-faint">and {issues.length - 6} more</li>}
        </ul>
      )}
    </section>
  );
}

export function ReleaseRisk({ release, issues, filters = [] }: { release: ClientRelease; issues: ClientIssue[]; filters?: Filter[] }) {
  const { data } = useAppData();
  const scope = useScopeAdded(release);
  const [expanded, setExpanded] = useState(false);
  const risk = useMemo(
    () =>
      releaseRisk({
        issues,
        release,
        meta: data.meta,
        scopeAddedIds: scope.ids,
      }),
    [issues, data.meta, release, scope.ids],
  );
  const base = [...filters, { field: "release" as const, op: "in" as const, values: [release.id] }, { field: "state" as const, op: "in" as const, values: ["open" as const] }];
  const top = risk.topPriorityId ? [{ field: "priority" as const, op: "in" as const, values: [risk.topPriorityId] }] : [];
  const count = risk.noOwner.length + risk.scopeAdded.length;
  const noOwnerHref = explorer([...base, ...top, { field: "assignee", op: "empty" }]);

  return (
    <div className="shrink-0 border-b border-line px-4 py-1.5" data-release-risk>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-dxs">
        <span className="inline-flex items-center gap-1.5 text-dsm font-semibold">
          <Icon name="flag" size={13} className={count ? "text-warning" : "text-faint"} />
          Risk
          <span className="font-normal text-faint">
            {count === 0 ? "nothing flagged" : `${count} flagged`}
          </span>
        </span>
        {!expanded && (
          <>
            <span data-risk="no-owner" className="inline-flex items-center gap-1.5 rounded-full bg-bg px-2 py-0.5 text-muted">
              Top priority, no assignee
              <span className={`font-semibold tabular-nums ${risk.noOwner.length ? "text-warning" : "text-faint"}`} data-risk-count>
                {risk.noOwner.length}
              </span>
              {risk.noOwner.length > 0 && (
                <>
                  <span aria-hidden className="text-faint">·</span>
                  <Link href={noOwnerHref} className="font-medium text-brand-text hover:underline">
                    View in explorer
                  </Link>
                </>
              )}
            </span>
            <span data-risk="scope-added" className="inline-flex items-center gap-1.5 rounded-full bg-bg px-2 py-0.5 text-muted">
              Added after the start
              <span className={`font-semibold tabular-nums ${risk.scopeAdded.length ? "text-warning" : "text-faint"}`} data-risk-count>
                {scope.loaded ? risk.scopeAdded.length : "…"}
              </span>
            </span>
          </>
        )}
        {count > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-dxs font-medium text-muted transition-colors hover:bg-hover active:bg-active hover:text-fg"
          >
            {expanded ? "Hide Issues" : "Show Issues"}
            <Icon name={expanded ? "chevronUp" : "chevronDown"} size={12} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="mt-2 grid gap-4 pb-1 md:grid-cols-2">
          <Group
            id="no-owner"
            title="Top priority, no assignee"
            hint="Open issues with the highest Priority and nobody on them."
            issues={risk.noOwner}
            href={noOwnerHref}
          />
          <Group
            id="scope-added"
            title="Added after the start"
            hint={scope.loaded ? "Issues put into this Release once it had started." : "Loading…"}
            issues={risk.scopeAdded}
            // No explorer link: no filter means "added after the start", so the
            // link opened the whole Release under a count of a few.
          />
        </div>
      )}
    </div>
  );
}
