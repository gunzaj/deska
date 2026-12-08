// "Deska stopped unexpectedly" (DESIGN-PASS-2 §7.6): one sheet for the local
// server stopping and for the window's page crashing. The exit code and the
// reason go to the log; the person gets a sentence and two buttons.
import type { MessageBoxOptions } from "electron";

export type Stopped = "server" | "window";
export const RESTART = 0;
export const QUIT = 1;

export function crashSheet(what: Stopped): MessageBoxOptions {
  return {
    type: "error",
    message: "Deska stopped unexpectedly",
    detail:
      what === "server"
        ? "The part of Deska that keeps your tasks and issues stopped. Your data is saved. Restart Deska to carry on."
        : "This window stopped working. Your data is saved. Restart Deska to carry on.",
    buttons: ["Restart Deska", "Quit"],
    defaultId: RESTART,
    cancelId: QUIT,
    noLink: true,
  };
}

/** The line for the log: what stopped and the raw detail nobody else needs to read. */
export function crashLogLine(what: Stopped, detail: { code?: number | null; reason?: string }): string {
  if (what === "server") return `the local server stopped unexpectedly (exit code ${detail.code ?? "unknown"})`;
  return `the window's page stopped (${detail.reason ?? "unknown"}${detail.code == null ? "" : `, exit code ${detail.code}`})`;
}

/** A page that was closed on purpose is not a crash. */
export const isCrash = (reason: string): boolean => reason !== "clean-exit";
