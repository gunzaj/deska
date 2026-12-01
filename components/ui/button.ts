/**
 * One button and one field: the sizes and states every screen shares, so a
 * primary button is the same height, weight and hover everywhere and a field
 * focuses the same way. `buttonClass` / `fieldClass` return class strings, so
 * the element stays the caller's (`button`, `a`, `Link`, `input`, `select`).
 */

export type ButtonVariant = "primary" | "outline" | "ghost" | "danger" | "icon";
export type ControlSize = "sm" | "md" | "lg";

/** sm = a toolbar or a row, md = a form or a settings page, lg = a whole page's one action. */
const HEIGHT: Record<ControlSize, string> = { sm: "h-7", md: "h-8", lg: "h-9" };
const ICON_SIZE: Record<ControlSize, string> = { sm: "size-7", md: "size-8", lg: "size-9" };
const PAD: Record<ControlSize, string> = { sm: "px-2.5", md: "px-3", lg: "px-3.5" };

// `active:` is the press: a 1px dip and a darker fill, so every button answers
// the mouse even when its action takes a moment.
const BASE = "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-50";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand font-semibold text-brand-on hover:bg-brand-hover active:brightness-95",
  outline: "border border-line bg-surface font-medium text-fg shadow-raised hover:bg-hover active:bg-active",
  ghost: "font-medium text-muted hover:bg-hover hover:text-fg active:bg-active",
  danger: "bg-critical font-semibold text-critical-on hover:opacity-90 active:brightness-95",
  icon: "text-muted hover:bg-hover hover:text-fg active:bg-active",
};

/** The classes of a button: `buttonClass("danger", "md")` or `buttonClass({ variant, size, className })`. */
export function buttonClass(variant?: ButtonVariant, size?: ControlSize, extra?: string): string;
export function buttonClass(opts?: { variant?: ButtonVariant; size?: ControlSize; className?: string }): string;
export function buttonClass(
  a: ButtonVariant | { variant?: ButtonVariant; size?: ControlSize; className?: string } = "primary",
  b: ControlSize = "md",
  c = "",
): string {
  const { variant, size, className } =
    typeof a === "string" ? { variant: a, size: b, className: c } : { variant: a.variant ?? "primary", size: a.size ?? "md", className: a.className ?? "" };
  const icon = variant === "icon";
  return [BASE, VARIANT[variant], icon ? ICON_SIZE[size] : `${HEIGHT[size]} ${PAD[size]}`, icon ? "" : "text-dsm", className]
    .filter(Boolean)
    .join(" ");
}

/** A text input, select or textarea. Callers add their own width. */
export function fieldClass(size: ControlSize = "md", extra = ""): string {
  return [
    HEIGHT[size],
    "min-w-0 rounded-md border border-line bg-field px-2.5 text-dsm text-fg outline-none hover:border-line-field focus:border-focus disabled:opacity-50",
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The toolbar scale: the buttons in a header, a menu row or a dialog footer. */
export const btn = {
  ghost: buttonClass("ghost", "sm"),
  outline: buttonClass("outline", "sm"),
  primary: buttonClass("primary", "sm"),
  icon: buttonClass("icon", "sm"),
};
