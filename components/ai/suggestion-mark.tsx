import { Icon } from "../icons";

/**
 * Marks what a model wrote (DESIGN-PASS-2 §9, SPEC §4.9): a suggestion is not
 * data until it is accepted, so it never looks like data. The provider and the
 * model are in the tooltip, and in the name a screen reader hears.
 */
export function SuggestionMark({ provider, model, label = "Suggestion" }: { provider?: string | null; model?: string | null; label?: string }) {
  const from = [provider || "AI", model || null].filter(Boolean).join(" · ");
  return (
    <span
      data-suggestion-mark
      title={`From ${from}. Nothing changes until you accept it.`}
      aria-label={`${label}, from ${from}`}
      className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border border-dashed border-line-field px-1.5 text-dxs font-medium text-muted"
    >
      <Icon name="zap" size={10} />
      {label}
    </span>
  );
}
