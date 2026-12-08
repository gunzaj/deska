// A page of the app that main may send the main window to (a `deska://` link
// names one). Pure: main checks every path with this before it navigates.

/** The path, or null when it is not a page of the app: another site, an API route, the Quick Add window. */
export function appPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2000 || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/api/") || raw.startsWith("/quick-add")) return null;
  return raw;
}
