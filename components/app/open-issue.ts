"use client";

import { useCallback } from "react";
import { parseIssueNumber } from "@/lib/views/issue-number";
import { keepStep } from "./tab-store";

const RECENT_KEY = "deska-recent";
export const PEEK_PARAM = "issue";

/** Issue numbers the viewer opened recently (newest first), for the palette. */
export function recentIssues(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((n) => typeof n === "number").slice(0, 8) : [];
  } catch {
    return [];
  }
}

/** Record an issue as recently opened (the side panel, or a tab). */
export function rememberIssue(n: number) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([n, ...recentIssues().filter((x) => x !== n)].slice(0, 8)));
  } catch {
    /* storage unavailable */
  }
}

export function peekedIssue(): number | null {
  return parseIssueNumber(new URL(window.location.href).searchParams.get(PEEK_PARAM));
}

/**
 * Open an issue in the side panel by adding `?issue=N` to the current URL.
 * Every issue the panel shows is a step in the tab's history (Back returns to
 * the one before, or closes the panel); `step: false` moves the panel without
 * one. The same on a full issue page: the other issue opens in the panel over
 * it, so the page stays in view (SPEC §4.2 [Tabs]).
 */
export function useOpenIssue() {
  return useCallback((n: number, opts?: { step?: boolean }) => {
    rememberIssue(n);
    if (opts?.step === false) keepStep();
    const url = new URL(window.location.href);
    const already = url.searchParams.has(PEEK_PARAM);
    url.searchParams.set(PEEK_PARAM, String(n));
    // One side panel at a time: opening an issue replaces an open task.
    url.searchParams.delete("task");
    // The tab's history is the tab store's; the window's own only needs one entry per panel.
    if (already) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }, []);
}

export function closePeek() {
  const url = new URL(window.location.href);
  url.searchParams.delete(PEEK_PARAM);
  window.history.replaceState(null, "", url);
}
