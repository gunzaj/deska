"use client";

// Create an issue (SPEC §4.8, W3): title, body, Type, labels, assignees,
// milestone and the mapped fields, sent as one outbox job. The local row shows
// "pending" until GitHub confirms it (the pending strip in the lists), and the
// issue appears once after the job re-reads it. While writes are off the form is
// visible with the reason and Create is disabled. Status starts at To do and the
// viewer's "My default" team is preselected (lib/client/create-defaults.ts).
import { createIssueRequest, fieldList } from "@/lib/client/create-request";
import { announceChildrenChanged } from "@/lib/client/issue-events";
import { createdWithProblem, type CreateDraft } from "@/lib/client/queued";
import type { IssueTemplate } from "@/lib/server/issue-templates";
import { useEffect, useMemo, useRef, useState } from "react";
import { EDITING_OFF } from "@/lib/client/edit";
import { rankChoices, refreshFrequentSoon } from "@/lib/client/frequent";
import { plainName } from "@/lib/client/format";
import { releaseChoices } from "@/lib/client/today";
import { useOpenIssue } from "../app/open-issue";
import { useAppData } from "../app/provider";
import { useDefaultScope } from "../app/team-scope";
import { createDefaults, subIssueDefaults } from "@/lib/client/create-defaults";
import { Icon, type IconName } from "../icons";
import { Dialog } from "../ui/dialog";
import { btn, PickList, Popover } from "../ui/popover";
import { useToast } from "../ui/toast";
import { IssuePicker } from "./relationships";
import { useFrequentChoices } from "./use-frequent";

/** Ask the shell to open the create dialog (the sidebar's + and the palette), or a sub-issue's (the issue panel). */
export const CREATE_ISSUE_EVENT = "deska:create-issue";
export function openCreateIssue(opts: Partial<CreateDraft> = {}) {
  window.dispatchEvent(new CustomEvent(CREATE_ISSUE_EVENT, { detail: opts }));
}

type Form = {
  title: string;
  body: string;
  typeId: string;
  milestoneId: string;
  labelIds: Set<string>;
  assigneeLogins: Set<string>;
  /** Mapped field key (status, priority, release, dim:<field ID>) -> option ID. */
  fields: Record<string, string>;
  /** The issue it is created under, or null. */
  parentNodeId: string | null;
  /** The template that filled the form last, by name. */
  template: string;
  /** Idempotency key: a retry after a lost answer is the same issue. */
  key: string;
};

const empty = (): Form => ({ title: "", body: "", typeId: "", milestoneId: "", labelIds: new Set(), assigneeLogins: new Set(), fields: {}, parentNodeId: null, template: "", key: crypto.randomUUID() });

export function CreateIssue() {
  const { data, refresh, byNodeId } = useAppData();
  const meta = data.meta;
  const { toast } = useToast();
  const openIssue = useOpenIssue();
  const opens = (n: number) => ({ title: `Open #${n} (⌘-click: new tab)`, run: () => openIssue(n), issue: n });
  const frequent = useFrequentChoices();
  const { defaultScope } = useDefaultScope();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(empty);
  const [saving, setSaving] = useState(false);
  const sending = useRef(saving);
  sending.current = saving;
  // Not while GitHub is asked: a failure needs the form, and an answer would close the next one.
  const close = () => !saving && setOpen(false);
  const [error, setError] = useState<string | null>(null);
  // The form starts in the To do Status and the viewer's default team (the
  // saved one, even while it is off for the session). Read at open, not at mount.
  // A sub-issue also takes its parent's dimensions and milestone.
  const startForm = useRef<(parentNodeId?: string) => Form>(empty);
  startForm.current = (parentNodeId) => {
    const parent = parentNodeId ? byNodeId.get(parentNodeId) : undefined;
    if (!parent) return { ...empty(), fields: createDefaults(meta, defaultScope) };
    return { ...empty(), ...subIssueDefaults(meta, parent, defaultScope), parentNodeId: parent.nodeId };
  };
  const templates = useIssueTemplates(open);

  useEffect(() => {
    const onOpen = (e: Event) => {
      // The form stays while it is being sent: replacing it would lose what a failure gives back.
      if (sending.current) return;
      const { parentNodeId, title = "", body = "" } = (e as CustomEvent<Partial<CreateDraft> | null>).detail ?? {};
      setForm({ ...startForm.current(parentNodeId), title, body });
      setError(null);
      setOpen(true);
    };
    window.addEventListener(CREATE_ISSUE_EVENT, onOpen);
    return () => window.removeEventListener(CREATE_ISSUE_EVENT, onOpen);
  }, []);

  const mapped = useMappedFields();
  const parent = form.parentNodeId ? byNodeId.get(form.parentNodeId) : undefined;

  /** Fill the form from a template. Text the user wrote stays: the template goes under it. */
  function applyTemplate(name: string) {
    const t = templates.find((x) => x.name === name);
    const last = templates.find((x) => x.name === form.template);
    const untouched = (text: string, from: string | undefined) => !text.trim() || text === from;
    if (!t) {
      setForm({ ...form, template: "" });
      return;
    }
    setForm({
      ...form,
      template: name,
      title: untouched(form.title, last?.title) ? t.title : form.title,
      body: untouched(form.body, last?.body) ? t.body : `${form.body.trimEnd()}\n\n${t.body}`,
      typeId: t.typeId && meta.issueTypes.some((x) => x.id === t.typeId) ? t.typeId : form.typeId,
      labelIds: new Set([...form.labelIds, ...t.labelIds.filter((id) => meta.labels.some((l) => l.id === id))]),
    });
  }

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const out = await createIssueRequest({
        title: form.title.trim(),
        body: form.body,
        typeId: form.typeId || null,
        milestoneId: form.milestoneId || null,
        labelIds: [...form.labelIds],
        assigneeLogins: [...form.assigneeLogins],
        fields: fieldList(form.fields),
        parentNodeId: form.parentNodeId,
        idempotencyKey: form.key,
      });
      if (out.kind === "failed") {
        // Tried again as a new issue only when this one is known not to be coming.
        if (out.settled) setForm((f) => ({ ...f, key: crypto.randomUUID() }));
        setError(out.error);
        return;
      }
      setOpen(false);
      setSaving(false);
      if (form.labelIds.size || form.assigneeLogins.size) refreshFrequentSoon();
      if (form.parentNodeId && out.kind !== "queued") announceChildrenChanged(form.parentNodeId);
      // The create job re-read the issue into the cache: the list shows it once.
      await refresh();
      if (out.kind === "partial") {
        // GitHub made the issue and a later step failed (adding it to the
        // project, a field): the issue exists, so the form closes. Left open, the
        // only thing to do was Create again, which made a second issue.
        toast({ message: createdWithProblem(out.number, out.error), open: opens(out.number) });
        return;
      }
      const number = out.kind === "created" ? out.number : null;
      toast({
        message: out.kind === "queued" ? "Queued: GitHub has not confirmed it yet, so it shows as pending." : number ? `Created #${number}.` : "Created.",
        // Clicking the toast opens the new issue in the side panel.
        open: number ? opens(number) : undefined,
      });
    } finally {
      setSaving(false);
    }
  }

  const writesOff = !meta.writeMode;
  return (
    <Dialog open={open} onClose={close} label="New Issue" width={560}>
      {open && (
        <form
          className="space-y-3 p-4"
          data-create-issue
          onSubmit={(e) => {
            e.preventDefault();
            if (!writesOff && form.title.trim() && !saving) void submit();
          }}
        >
          <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-dmd font-semibold">{parent ? "New Sub-issue" : "New Issue"}</p>
            {parent ? (
              <span data-create-parent className="ml-auto inline-flex h-6 min-w-0 max-w-[70%] items-center gap-1 rounded-md border border-line bg-surface px-1.5 text-dxs font-medium">
                <Icon name="epic" size={12} className="shrink-0 text-violet" />
                <span className="truncate" title={parent.title}>
                  Under #{parent.number} {parent.title}
                </span>
                <button type="button" aria-label="Remove parent" title="Create it without a parent" onClick={() => setForm({ ...form, parentNodeId: null })} className="shrink-0 text-faint hover:text-fg">
                  <Icon name="x" size={11} />
                </button>
              </span>
            ) : (
              <span className="ml-auto">
                <IssuePicker label="Add Parent" exclude={NONE} onPick={(parentNodeId) => setForm((f) => ({ ...f, parentNodeId }))}>
                  <Icon name="epic" size={12} /> Add Parent
                </IssuePicker>
              </span>
            )}
          </div>
          {writesOff && (
            <p role="note" className="text-dsm text-muted">
              {meta.editOffReason ?? EDITING_OFF}: creating an issue is off. You can fill the form; Create stays disabled.
            </p>
          )}
          {error && (
            <p role="alert" className="text-dsm font-medium text-critical">
              {error}
            </p>
          )}
          {templates.length > 0 && (
            <label className="block text-dsm font-medium">
              Template
              <select aria-label="Template" className="mt-1 h-8 w-full rounded-md border border-line bg-surface px-2 text-dsm" value={form.template} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">No template</option>
                {templates.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.about ? `${t.name} — ${t.about}` : t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block text-dsm font-medium">
            Title
            <input
              autoFocus
              aria-label="Title"
              className="mt-1 h-8 w-full rounded-md border border-line bg-surface px-2 text-dsm"
              value={form.title}
              maxLength={256}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </label>
          <label className="block text-dsm font-medium">
            Description (Markdown)
            <textarea
              aria-label="Description"
              className="mt-1 min-h-24 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-dsm"
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Type"
              value={form.typeId}
              options={meta.issueTypes.map((t) => ({ id: t.id, name: plainName(t.name) || t.name }))}
              onChange={(typeId) => setForm({ ...form, typeId })}
            />
            <Select
              label="Milestone"
              value={form.milestoneId}
              options={meta.milestones.map((m) => ({ id: m.id, name: m.title }))}
              onChange={(milestoneId) => setForm({ ...form, milestoneId })}
            />
            {mapped.map((f) => (
              <Select
                key={f.key}
                label={f.label}
                value={form.fields[f.key] ?? ""}
                options={f.options.map((o) => ({ id: o.id, name: plainName(o.name) || o.name }))}
                onChange={(id) => {
                  const fields = { ...form.fields };
                  if (id) fields[f.key] = id;
                  else delete fields[f.key];
                  setForm({ ...form, fields });
                }}
              />
            ))}
          </div>

          {/* Labels and assignees: searchable pickers with chips, not a wall of checkboxes. The ones added most often come first (§4.8). */}
          <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
            <ChipPicker
              noun="label"
              icon="tag"
              items={rankChoices(
                meta.labels.map((l) => ({ id: l.id, name: l.name })),
                frequent.labels,
                (l) => l.id,
              )}
              selected={form.labelIds}
              onToggle={(id) => setForm((f) => ({ ...f, labelIds: toggled(f.labelIds, id) }))}
              emptyText={meta.labels.length ? "No labels match" : "This repository has no labels."}
              data="labels"
            />
            {meta.users.length > 0 && (
              <ChipPicker
                noun="assignee"
                icon="user"
                items={rankChoices(
                  meta.users.map((u) => ({ id: u.login, name: u.login })),
                  frequent.assignees,
                  (u) => u.id.toLowerCase(),
                )}
                selected={form.assigneeLogins}
                onToggle={(login) => setForm((f) => ({ ...f, assigneeLogins: toggled(f.assigneeLogins, login) }))}
                emptyText="No people match"
                data="assignees"
              />
            )}
          </div>

          <div className="sticky bottom-0 -mx-4 -mb-4 flex justify-end gap-1.5 border-t border-line-soft bg-popover px-4 py-3">
            <button type="button" onClick={close} disabled={saving} className={btn.ghost}>
              Cancel
            </button>
            <button type="submit" className={btn.outline} disabled={writesOff || saving || !form.title.trim()} title={writesOff ? (meta.editOffReason ?? EDITING_OFF) : undefined} data-create-submit>
              {saving ? "Creating…" : "Create Issue"}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

const NONE: ReadonlySet<string> = new Set();

/** The repository's templates, read when the form opens; none while GitHub has not answered, or has none. */
function useIssueTemplates(open: boolean): IssueTemplate[] {
  const [templates, setTemplates] = useState<IssueTemplate[]>([]);
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    fetch("/api/issue-templates", { cache: "no-store", signal: ctrl.signal })
      .then(async (res) => (res.ok ? ((await res.json()) as { templates: IssueTemplate[] }).templates : []))
      .then(setTemplates)
      .catch(() => {});
    return () => ctrl.abort();
  }, [open]);
  return templates;
}

/** The mapped fields a create form offers, each with the options a new issue may take. */
export function useMappedFields(): { key: string; label: string; options: { id: string; name: string }[] }[] {
  const { meta } = useAppData().data;
  return useMemo(() => {
    const rows: { key: string; label: string; options: { id: string; name: string }[] }[] = [];
    if (meta.mapping.status) rows.push({ key: "status", label: "Status", options: meta.fields.status });
    if (meta.mapping.priority) rows.push({ key: "priority", label: "Priority", options: meta.fields.priority });
    if (meta.mapping.sprint) rows.push({ key: "release", label: "Release", options: releaseChoices(meta.releases, meta.today).map((r) => ({ id: r.id, name: r.id === meta.currentReleaseId ? `${r.title} (current)` : r.title })) });
    for (const d of meta.dimensions) if (!d.missing) rows.push({ key: d.key, label: d.name, options: d.options });
    return rows;
  }, [meta]);
}

export function Select({ label, value, options, onChange }: { label: string; value: string; options: { id: string; name: string }[]; onChange: (id: string) => void }) {
  return (
    <label className="block text-dsm font-medium">
      {label}
      <select
        aria-label={label}
        className="mt-1 h-8 w-full rounded-md border border-line bg-surface px-2 text-dsm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">No {label.toLowerCase()}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function toggled(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** A trigger button that opens a searchable multi-pick, with the picks shown as removable chips. */
function ChipPicker({
  noun,
  icon,
  items,
  selected,
  onToggle,
  emptyText,
  data,
}: {
  noun: string;
  icon: IconName;
  items: { id: string; name: string }[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  emptyText: string;
  /** Suffix for the data-create-* hooks the tests use. */
  data: string;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const Noun = noun[0]!.toUpperCase() + noun.slice(1);
  const picked = items.filter((i) => selected.has(i.id));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button ref={anchor} type="button" onClick={() => setOpen(true)} className={btn.outline} aria-label={`${Noun}s`} data-create-trigger={data}>
        <Icon name={icon} size={13} />
        {selected.size ? `${selected.size} ${noun}${selected.size === 1 ? "" : "s"}` : `${Noun}s`}
      </button>
      {picked.length > 0 && (
        <div className="flex flex-wrap gap-1" data-create-chips={data}>
          {picked.map((i) => (
            <span key={i.id} className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-surface px-1.5 text-dxs font-medium">
              {i.name}
              <button type="button" aria-label={`Remove ${noun} ${i.name}`} onClick={() => onToggle(i.id)} className="text-faint hover:text-fg">
                <Icon name="x" size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={280}>
        <PickList multi items={items.map((i) => ({ id: i.id, label: i.name, checked: selected.has(i.id) }))} onPick={onToggle} placeholder={`Search ${noun}s…`} emptyText={emptyText} />
      </Popover>
    </div>
  );
}
