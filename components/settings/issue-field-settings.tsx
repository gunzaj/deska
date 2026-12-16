"use client";

// Settings → Project and fields: which fields the issue panel shows. A project
// rarely uses all of GitHub's fields, and one it does not use is a line of
// noise on every issue. Status is not offered: an issue always shows it.
import type { EditField } from "@/lib/client/edit";
import { showIssueField, useHiddenIssueFields } from "@/lib/client/issue-fields";
import { useAppData } from "../app/provider";

export function IssueFieldSettings() {
  const { meta } = useAppData().data;
  const hidden = useHiddenIssueFields();
  const fields: { key: EditField; label: string }[] = [
    // The order of the issue panel's own card.
    { key: "priority", label: "Priority" },
    { key: "type", label: "Type" },
    ...(meta.mapping.sprint ? [{ key: "release" as const, label: "Release" }] : []),
    ...meta.dimensions.map((d) => ({ key: d.key, label: d.name })),
    { key: "milestone", label: "Milestone" },
    { key: "assignees", label: "Assignees" },
    { key: "labels", label: "Labels" },
  ];
  return (
    <section aria-labelledby="issue-fields-h" data-setting="issue-fields" className="space-y-3">
      <h2 id="issue-fields-h" className="text-dmd font-semibold">
        Fields in the issue panel
      </h2>
      <p className="text-dsm text-muted">The fields an issue shows above its description. Turn off the ones this project does not use. Status is always shown.</p>
      <div className="grid gap-x-6 gap-y-2 rounded-lg border border-line p-4 text-dsm sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className="flex items-center gap-3">
            <input type="checkbox" checked={!hidden.includes(f.key)} onChange={(e) => showIssueField(f.key, e.target.checked)} />
            <span className="min-w-0 truncate font-medium">{f.label}</span>
          </label>
        ))}
      </div>
    </section>
  );
}
