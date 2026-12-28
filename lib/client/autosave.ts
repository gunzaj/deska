"use client";

import { useEffect, useRef, useState } from "react";

/** How long typing must pause before the text is saved. */
export const AUTOSAVE_MS = 800;

/**
 * `idle`: nothing typed yet. `pending`: typed, waiting for the pause.
 * `saving`: on its way. `saved`: the server has it. `failed`: the last save
 * was refused; the text is kept and goes out again with the next edit or flush.
 */
export type AutosaveState = "idle" | "pending" | "saving" | "saved" | "failed";

export type Autosave = {
  /** The text changed: save it once typing pauses. */
  change: (value: string) => void;
  /** The text is back to what is saved (or can't be saved): nothing to send. */
  drop: () => void;
  /** Save now. Resolves true once nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** The text still to be saved, if any. */
  pending: () => string | undefined;
  state: () => AutosaveState;
};

/**
 * Debounced saving of one text field. Saves may overlap (the caller's `save`
 * orders them); a save that fails puts its text back unless newer text is
 * already waiting or on its way.
 */
export function createAutosave(opts: { delay?: number; save: (value: string) => Promise<boolean>; onState?: (s: AutosaveState) => void }): Autosave {
  const delay = opts.delay ?? AUTOSAVE_MS;
  let waiting: string | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = 0;
  let sent = 0;
  let everSaved = false;
  let last: Promise<boolean> = Promise.resolve(true);

  const state = (): AutosaveState =>
    inFlight > 0 ? "saving" : waiting !== undefined ? (timer ? "pending" : "failed") : everSaved ? "saved" : "idle";
  const emit = () => opts.onState?.(state());
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const flush = (): Promise<boolean> => {
    stop();
    if (waiting === undefined) return inFlight > 0 ? last : Promise.resolve(true);
    const value = waiting;
    const mine = ++sent;
    waiting = undefined;
    inFlight++;
    emit();
    last = opts
      .save(value)
      .catch(() => false)
      .then((ok) => {
        inFlight--;
        if (ok) everSaved = true;
        // Only the newest text comes back: a later save already carries what replaced an older one.
        else if (mine === sent && waiting === undefined) waiting = value;
        emit();
        return ok && waiting === undefined;
      });
    return last;
  };

  return {
    change(value) {
      waiting = value;
      stop();
      timer = setTimeout(() => void flush(), delay);
      emit();
    },
    drop() {
      stop();
      waiting = undefined;
      emit();
    },
    flush,
    pending: () => waiting,
    state,
  };
}

/**
 * Autosave for a text field in a component: saves when typing pauses, when
 * the page is hidden or closed, and when the component goes away (the panel
 * closes, another task opens).
 */
export function useAutosave(save: (value: string) => Promise<boolean>, delay?: number): Autosave & { status: AutosaveState } {
  const latest = useRef(save);
  latest.current = save;
  const [status, setStatus] = useState<AutosaveState>("idle");
  const [auto] = useState(() => createAutosave({ delay, save: (v) => latest.current(v), onState: setStatus }));
  useEffect(() => {
    const now = () => void auto.flush();
    window.addEventListener("pagehide", now);
    return () => {
      window.removeEventListener("pagehide", now);
      now();
    };
  }, [auto]);
  return { ...auto, status };
}
