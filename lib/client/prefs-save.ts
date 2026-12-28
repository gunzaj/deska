import type { Prefs } from "@/lib/tasks/model";

/**
 * Saves settings one after another, in the order they were made (as `saveTheme`
 * does): the server must keep the last pick, not the one whose request happened
 * to finish last. `save` takes the change and the settings from before it, and
 * answers with what to put back: the settings of a failed save that nothing
 * newer has changed, at the value the server has.
 */
export function prefsSaver(send: (p: Partial<Prefs>) => Promise<boolean>) {
  let tail: Promise<unknown> = Promise.resolve();
  const waiting: Partial<Prefs>[] = [];
  /** What the server has for each setting with a save on its way. */
  let stored: Partial<Prefs> = {};
  return (p: Partial<Prefs>, before: Prefs): Promise<Partial<Prefs>> => {
    stored = { ...before, ...stored };
    waiting.push(p);
    const saved = tail.then(async () => {
      const ok = await send(p);
      waiting.shift();
      if (ok) stored = { ...stored, ...p };
      const undo = ok ? [] : Object.keys(p).filter((k) => !waiting.some((w) => k in w));
      const back = Object.fromEntries(undo.map((k) => [k, stored[k as keyof Prefs]])) as Partial<Prefs>;
      if (!waiting.length) stored = {};
      return back;
    });
    tail = saved;
    return saved;
  };
}
