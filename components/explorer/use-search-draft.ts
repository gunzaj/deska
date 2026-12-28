"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A search box that types into a draft; `commit` (the filter and the URL)
 * follows `delay` ms later, so a keystroke does not re-filter thousands of
 * rows. Whitespace-only input counts as empty: comparing the raw value would
 * set the same state again every `delay` ms forever (v5 4.6).
 */
export function useSearchDraft(text: string, commit: (value: string) => void, delay = 120) {
  const [draft, setDraft] = useState(text);
  // The value just committed comes back as `text` a render later: by then the
  // box may hold a newer keystroke, which it must keep. Any other `text` is from
  // outside (Clear All, Back, another view) and is shown.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current !== text) setDraft(text);
    sent.current = null;
  }, [text]);
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    const want = draft.trim() ? draft : "";
    if (want === text) return;
    const t = setTimeout(() => {
      sent.current = want;
      latest.current(want);
    }, delay);
    return () => clearTimeout(t);
  }, [draft, text, delay]);
  return [draft, setDraft] as const;
}
