/**
 * The one spinner: a 12 px ring with a brand tip, announced as a status so a
 * screen reader hears the wait. `label` says what is happening ("Saving",
 * "Asking the model"); on a brand-coloured button, `on="brand"` keeps it
 * visible against the fill.
 */
export function Spinner({ label = "Working", on = "surface", className = "" }: { label?: string; on?: "surface" | "brand"; className?: string }) {
  const ring = on === "brand" ? "border-brand-on/40 border-t-brand-on" : "border-line border-t-brand";
  return <span role="status" aria-label={label} className={`size-3 shrink-0 animate-spin rounded-full border-2 ${ring} ${className}`} />;
}
