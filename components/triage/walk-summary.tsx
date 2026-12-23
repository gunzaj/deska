"use client";

// The end of a triage walk (SPEC §4.3): what became of each issue, by what
// changed, with the ones nothing happened to one click away. The comparing is
// in `lib/client/triage-walk.ts`; this file only draws it. The walk is driven
// from the keyboard, so nothing here animates.
import Link from "next/link";
import { useState } from "react";
import { pluralize } from "@/lib/client/format";
import type { WalkGroupId, WalkSummary } from "@/lib/client/triage-walk";
import { useOpenIssue } from "../app/open-issue";
import { Icon } from "../icons";
import { btn } from "../ui/popover";

const chip = (on: boolean) =>
  `inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-dsm font-medium transition-colors ${on ? "border-brand-border bg-brand-soft text-brand-text" : "border-line bg-surface text-muted hover:bg-hover hover:text-fg active:bg-active"}`;

export function TriageWalkSummary({ summary, exitHref, onAgain }: { summary: WalkSummary; exitHref: string; /** Walk again through the issues nothing happened to. */ onAgain: (nodeIds: string[]) => void }) {
  const openIssue = useOpenIssue();
  const [picked, setPicked] = useState<WalkGroupId | "all">("all");
  const { rows, groups, handled, left } = summary;
  // A group can empty while it is open (an edit made from the panel): show all again.
  const group = groups.some((g) => g.id === picked) ? picked : "all";
  const shown = group === "all" ? rows : rows.filter((r) => r.groups.includes(group));
  const again = rows.filter((r) => r.groups.includes("left")).map((r) => r.issue.nodeId);
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 md:px-6" data-triage-summary>
      <div className="flex items-center gap-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${left ? "bg-hover text-faint" : "bg-ok-soft text-ok-text"}`}>
          <Icon name="circleCheck" size={18} />
        </span>
        <div className="min-w-0">
          <h2 className="text-dlg font-semibold tracking-tight" data-triage-summary-title>
            {left === 0 ? `All ${pluralize(rows.length, "issue")} handled` : `${handled} of ${pluralize(rows.length, "issue")} handled`}
          </h2>
          <p className="text-dsm text-muted">{left === 0 ? "You left nothing open in this queue." : `${left === 1 ? "1 has" : `${left} have`} no change yet.`}</p>
        </div>
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-active" role="img" aria-label={`${handled} of ${rows.length} handled`}>
        <div className="h-full rounded-full bg-ok" style={{ width: `${(handled / Math.max(1, rows.length)) * 100}%` }} />
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Show issues by what changed">
        {[{ id: "all" as const, label: "All", count: rows.length }, ...groups].map((g) => (
          <button key={g.id} type="button" aria-pressed={group === g.id} data-triage-group={g.id} onClick={() => setPicked(g.id)} className={chip(group === g.id)}>
            {g.label}
            <span className="tabular-nums opacity-70">{g.count}</span>
          </button>
        ))}
      </div>

      <ul className="mt-3 divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-surface" aria-label="Issues in this walk">
        {shown.map((r) => (
          <li key={r.issue.nodeId} data-triage-result={r.issue.number}>
            <button type="button" data-tab-issue={r.issue.number} onClick={() => openIssue(r.issue.number)} className="flex min-h-10 w-full items-center gap-3 px-3 py-1.5 text-left text-dsm hover:bg-hover active:bg-active">
              <span className="w-12 shrink-0 text-dxs tabular-nums text-faint">#{r.issue.number}</span>
              <span className="min-w-0 flex-1 truncate">{r.issue.title}</span>
              <span className={`max-w-[45%] shrink-0 truncate text-dxs ${r.changes.length ? "text-muted" : "text-faint"}`} title={r.changes.join(" · ") || undefined}>
                {r.changes.join(" · ") || "Not changed"}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {again.length > 0 && (
          <button type="button" className={btn.outline} data-triage-again onClick={() => onAgain(again)}>
            <Icon name="repeat" size={13} />
            Go Through {again.length === 1 ? "the One" : `the ${again.length}`} Not Changed
          </button>
        )}
        <Link href={exitHref} className={again.length ? btn.ghost : btn.outline} data-triage-finished>
          Back to Triage
        </Link>
      </div>
    </div>
  );
}
