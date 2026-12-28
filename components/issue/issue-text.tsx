"use client";

// Editing an issue's title and description in the panel (SPEC §4.8), through the
// same optimistic edits, outbox and conflict dialog as every other field. A
// description's draft is kept until GitHub has the text: closing the panel, a
// failed save or a conflict never loses it.
import { useEffect, useRef, useState } from "react";
import { ISSUE_BODY_MAX, ISSUE_TITLE_MAX, issueBody, issueTitle } from "@/lib/issue-text";
import { onBodySettled } from "@/lib/client/issue-events";
import type { ClientIssue } from "@/lib/client/types";
import { Icon } from "../icons";
import { MarkdownEditor } from "../tasks/markdown-editor";
import { btn } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { useIssueEdits } from "./edits";

function EditButton({ label, onClick, className = "" }: { label: string; onClick: () => void; className?: string }) {
  const { disabledReason } = useIssueEdits();
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabledReason ? true : undefined}
      title={disabledReason ?? label}
      onClick={() => !disabledReason && onClick()}
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md text-faint ${disabledReason ? "cursor-default opacity-50" : "hover:bg-hover hover:text-fg active:bg-active"} ${className}`}
    >
      <Icon name="pencil" size={13} />
    </button>
  );
}

// Titles that could not be saved, by issue: the pencil starts from one, also
// when it failed after another issue was opened or while the outbox had it.
const unsavedTitles = new Map<string, string>();

/** The issue's title, with a pencil that turns it into a field. Mount it keyed by the issue. */
export function IssueTitle({ issue, as: Tag }: { issue: ClientIssue; as: "h1" | "h2" }) {
  const { edit, isPending } = useIssueEdits();
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const editing = draft != null;
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);

  const cancel = () => {
    unsavedTitles.delete(issue.nodeId);
    setDraft(null);
  };
  const save = async () => {
    const next = issueTitle(draft ?? "");
    if (!next) return;
    cancel();
    if (next === issue.title) return;
    // The new title shows at once; one that could not be saved comes back as the draft.
    const out = await edit(issue, "title", next, { onLater: (later) => later === "failed" && unsavedTitles.set(issue.nodeId, next) });
    if (out !== "failed" && out !== "refused") return;
    unsavedTitles.set(issue.nodeId, next);
    setDraft((d) => d ?? next);
  };

  if (!editing) {
    return (
      <div className="flex items-start gap-1.5">
        <Tag className="max-h-[12dvh] min-w-0 overflow-y-auto text-dlg font-semibold tracking-tight [overflow-wrap:anywhere]">{issue.title}</Tag>
        {isPending(issue.nodeId, "title") ? <Spinner label="Saving" /> : <EditButton label="Edit Title" onClick={() => setDraft(unsavedTitles.get(issue.nodeId) ?? issue.title)} className="mt-0.5" />}
      </div>
    );
  }
  return (
    <form
      data-title-editor
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {/* The heading stays for a screen reader while the title is a field. */}
      <Tag className="sr-only">{issue.title}</Tag>
      <textarea
        ref={field}
        autoFocus
        aria-label="Title"
        rows={2}
        maxLength={ISSUE_TITLE_MAX}
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/[\r\n]+/g, " "))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            void save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }
        }}
        className="block w-full resize-none rounded-lg border border-line bg-surface px-2.5 py-1.5 text-dlg font-semibold tracking-tight outline-none focus:border-[var(--focus)]"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <span className="mr-auto text-dxs text-faint">↵ to save · Esc to cancel</span>
        <button type="button" onClick={cancel} className={btn.ghost}>
          Cancel
        </button>
        <button type="submit" disabled={!issueTitle(draft)} className={btn.outline}>
          Save
        </button>
      </div>
    </form>
  );
}

/**
 * `base` is what GitHub held when the draft was started: the save is compared
 * with it. `landed`: GitHub has the text, and the editor closes once it is re-read.
 */
type Draft = { base: string; text: string; landed?: true };
// Kept outside the component: closing the panel or opening another issue keeps the text.
const drafts = new Map<string, Draft>();

/**
 * The draft of an issue's description, or null while it is only shown.
 * `onSettled` re-reads the issue once GitHub has the text; the editor closes after it.
 */
export function useDescriptionDraft(nodeId: string | null, onSettled: () => Promise<void>) {
  const [, redraw] = useState(0);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const put = (next: Draft | null) => {
    if (!nodeId) return;
    if (next) drafts.set(nodeId, next);
    else drafts.delete(nodeId);
    redraw((n) => n + 1);
  };
  useEffect(() => {
    if (!nodeId) return;
    return onBodySettled(nodeId, () => {
      const saved = drafts.get(nodeId);
      if (saved) drafts.set(nodeId, { ...saved, landed: true });
      redraw((n) => n + 1);
      // The new text first, then the editor goes: the old one never flashes between.
      void settled.current().finally(() => {
        drafts.delete(nodeId);
        redraw((n) => n + 1);
      });
    });
  }, [nodeId]);
  return { draft: nodeId ? (drafts.get(nodeId) ?? null) : null, put };
}

export function EditDescription({ body, onEdit }: { body: string; onEdit: (draft: Draft) => void }) {
  const base = issueBody(body);
  return <EditButton label={base ? "Edit Description" : "Add Description"} onClick={() => onEdit({ base, text: base })} className="float-right ml-2" />;
}

export function DescriptionEditor({ issue, draft, put }: { issue: ClientIssue; draft: Draft; put: (next: Draft | null) => void }) {
  const { edit, isPending, disabledReason } = useIssueEdits();
  // Text typed after it landed would go with the editor.
  const saving = isPending(issue.nodeId, "body") || draft.landed === true;
  const changed = issueBody(draft.text) !== draft.base;
  const tooLong = draft.text.length > ISSUE_BODY_MAX;
  const blocked = disabledReason ?? (tooLong ? "The description is too long for GitHub" : null);
  const save = () => {
    if (saving || blocked) return;
    if (!changed) put(null);
    // Done, a conflict kept as theirs, or a queued save that lands: all arrive as "settled".
    else void edit(issue, "body", issueBody(draft.text), { base: draft.base });
  };
  return (
    <div
      data-description-editor
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.stopPropagation();
          save();
        } else if (e.key === "Escape") {
          // Never closes the panel over unsaved text; with nothing changed it leaves the editor.
          e.preventDefault();
          e.stopPropagation();
          if (!changed && !saving) put(null);
        }
      }}
    >
      <div inert={saving} className={saving ? "opacity-60" : ""}>
        <MarkdownEditor
          label="Description"
          autoFocus
          value={draft.text}
          onChange={(text) => put({ ...draft, text })}
          placeholder="What is the goal? Add links and acceptance notes…"
          className="max-h-[60dvh] min-h-40 overflow-y-auto rounded-lg border border-line bg-surface px-2.5 py-2 text-dmd focus-within:border-[var(--focus)]"
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5">
        <span role="status" className={`mr-auto text-dxs ${blocked ? "text-critical" : "text-faint"}`}>
          {blocked ?? (saving ? "Saving to GitHub…" : "GitHub markdown · ⌘↵ to save")}
        </span>
        <button type="button" disabled={saving} onClick={() => put(null)} className={btn.ghost}>
          {changed ? "Discard Changes" : "Cancel"}
        </button>
        <button type="button" disabled={saving || !changed || blocked != null} onClick={save} className={btn.outline}>
          {saving && <Spinner label="Saving" />}
          Save
        </button>
      </div>
    </div>
  );
}
