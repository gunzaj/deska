"use client";

import { useEffect } from "react";

/** What the person last used. */
export type Modality = "keyboard" | "pointer";

/** Held with a click as often as with a key, so alone they say nothing. */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "AltGraph"]);

/** Whether a key press means the keyboard is in use: any key but a bare modifier. */
export function keyMeansKeyboard(key: string): boolean {
  return !MODIFIERS.has(key);
}

/**
 * Whether the pointer itself moved. A browser also sends a move when the page
 * scrolls or changes under a pointer that is lying still (so hover can follow);
 * that one comes with the place on the screen it had before.
 */
export function pointerMoved(last: { x: number; y: number } | null, now: { x: number; y: number }): boolean {
  return last !== null && (last.x !== now.x || last.y !== now.y);
}

/**
 * Says on `<html>` what was used last: `data-input="keyboard"` after a key,
 * `"pointer"` after the pointer moved or pressed. Motion follows it
 * (DESIGN-PASS-2 §8.1, app/globals.css): a hover fades, and what a key changes
 * is simply there on the next frame.
 */
export function InputModality() {
  useEffect(() => {
    const root = document.documentElement;
    let last: { x: number; y: number } | null = null;
    const set = (m: Modality) => {
      if (root.dataset.input !== m) root.dataset.input = m;
    };
    const key = (e: KeyboardEvent) => {
      if (keyMeansKeyboard(e.key)) set("keyboard");
    };
    const move = (e: PointerEvent) => {
      const now = { x: e.screenX, y: e.screenY };
      if (pointerMoved(last, now)) set("pointer");
      last = now;
    };
    const press = () => set("pointer");
    // Capture: a handler that stops the event must not hide it from here.
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerdown", press, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerdown", press, true);
    };
  }, []);
  return null;
}
