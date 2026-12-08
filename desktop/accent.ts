// The Mac's accent colour for the page (DESIGN-PASS-2 D-02): the "mac" colour
// theme is drawn from it. Main reads it and says when it changes; the page
// derives its tokens (lib/accent.ts) and saves it, so the server draws the
// next page in it from the first byte. Kept free of Electron so it can be
// tested: main hands in how to read the colour.

/** Electron reports `RRGGBBAA`. The page takes `#rrggbb`; anything else is null. */
export function accentHex(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(raw.trim());
  return m ? `#${m[1]!.toLowerCase()}` : null;
}

export type AccentWatcher = {
  /** The accent as last read. */
  current(): string | null;
  /** Read it again (the system said something changed) and tell the listener when it differs. */
  check(): void;
};

/**
 * `read` is `systemPreferences.getAccentColor`; it throws where the system has
 * no accent (Linux), which is then null.
 */
export function accentWatcher(read: () => unknown, onChange: (accent: string | null) => void): AccentWatcher {
  const now = () => {
    try {
      return accentHex(read());
    } catch {
      return null;
    }
  };
  let last = now();
  return {
    current: () => last,
    check: () => {
      const next = now();
      if (next === last) return;
      last = next;
      onChange(next);
    },
  };
}

/**
 * When macOS says the accent changed, AppKit hears the same notice and may not
 * have the new colour yet: a read made at once can still be the old one, and
 * the change is then missed for good. Read now, and again shortly after.
 */
export const ACCENT_SETTLE_MS = [0, 200, 1000];

export function checkUntilSettled(
  watcher: Pick<AccentWatcher, "check">,
  later: (run: () => void, ms: number) => unknown = setTimeout,
  delays: readonly number[] = ACCENT_SETTLE_MS,
): void {
  for (const ms of delays) {
    if (ms <= 0) watcher.check();
    else later(() => watcher.check(), ms);
  }
}
