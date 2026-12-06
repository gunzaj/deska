"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The duration tokens of `app/styles/tokens.css` (UI pass §5). */
export type MotionToken = "--dur-1" | "--dur-2" | "--dur-3";

/** `"160ms"` or `"0.16s"` as milliseconds; anything else is no time at all. */
export function parseDuration(raw: string): number {
  const m = /^(\d*\.?\d+)(ms|s)$/.exec(raw.trim());
  if (!m) return 0;
  return Number(m[1]) * (m[2] === "s" ? 1000 : 1);
}

/**
 * A motion token's value on this page, in milliseconds: the shortest step
 * under reduced motion (tokens.css), zero wherever the stylesheet is not loaded.
 */
export function motionMs(token: MotionToken): number {
  if (typeof document === "undefined") return 0;
  return parseDuration(getComputedStyle(document.documentElement).getPropertyValue(token));
}

/** The parts of an input, a textarea or a select that a clone loses. */
export type Field = { tagName: string; type?: string; value?: string; checked?: boolean };

/**
 * Puts back on a cloned form field what the clone lost: typed text, a ticked
 * box, a chosen option. Not a file input's value: the browser keeps that, and
 * setting it to a file name throws.
 */
export function restoreField(src: Field, dst: Field): void {
  if (src.tagName === "INPUT") {
    if (src.type !== "file") dst.value = src.value;
    dst.checked = src.checked;
  } else if (src.tagName === "TEXTAREA" || src.tagName === "SELECT") dst.value = src.value;
}

/**
 * Added to the copy's own styles: the clones are new elements, so a running
 * animation inside (a checkbox's tick, a spinner) would start over from its
 * first frame as the surface leaves. The copy shows where they had got to.
 */
export const STILL_CSS = "*, *::before, *::after { animation: none !important; }";

type Still = { nodes: Node[]; scrolls: [el: Element, top: number, left: number][]; top: number; left: number };

/**
 * A still copy of what `frame` shows: its children cloned, with what a clone
 * loses put back (typed text, ticked boxes, scroll offsets).
 */
function still(frame: HTMLElement): Still {
  const copy = frame.cloneNode(true) as HTMLElement;
  const from = frame.querySelectorAll("*");
  const to = copy.querySelectorAll("*");
  const scrolls: Still["scrolls"] = [];
  from.forEach((src, i) => {
    const dst = to[i]!;
    restoreField(src as unknown as Field, dst as unknown as Field);
    if (src.scrollTop || src.scrollLeft) scrolls.push([dst, src.scrollTop, src.scrollLeft]);
    // A copy must not pull the focus to itself as it lands in the page.
    dst.removeAttribute("autofocus");
  });
  return { nodes: [...copy.childNodes], scrolls, top: frame.scrollTop, left: frame.scrollLeft };
}

let styles: { key: string; sheet: CSSStyleSheet } | null = null;

/**
 * The page's own CSS as one sheet a shadow tree can adopt, so the copy looks
 * like the page it left. Built once per set of stylesheets (a dev reload swaps
 * them); a sheet that cannot be read is left out.
 */
function pageStyles(): CSSStyleSheet {
  const sheets = [...document.styleSheets];
  const key = sheets.map((s) => s.href ?? `inline:${s.ownerNode?.textContent?.length ?? 0}`).join("|");
  if (styles?.key === key) return styles.sheet;
  let css = "";
  for (const s of sheets) {
    try {
      for (const rule of s.cssRules) css += rule.cssText;
    } catch {
      /* not ours to read */
    }
  }
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  styles = { key, sheet };
  return sheet;
}

let stillStyles: CSSStyleSheet | null = null;
function stillSheet(): CSSStyleSheet {
  if (!stillStyles) {
    stillStyles = new CSSStyleSheet();
    stillStyles.replaceSync(STILL_CSS);
  }
  return stillStyles;
}

/**
 * Put the copy in `frame`, inside a closed shadow root: on screen, and in no
 * query. `document.querySelector`, a label lookup or a test's locator finds
 * nothing of the closed surface, not an id, not a `data-` hook, not its text.
 * Returns the undo.
 */
function show(frame: HTMLElement, s: Still): () => void {
  const host = document.createElement("div");
  // The copy's nodes lay out as the frame's own children did.
  host.style.display = "contents";
  const root = host.attachShadow({ mode: "closed" });
  root.adoptedStyleSheets = [pageStyles(), stillSheet()];
  root.append(...s.nodes);
  frame.append(host);
  frame.scrollTop = s.top;
  frame.scrollLeft = s.left;
  for (const [node, top, left] of s.scrolls) {
    node.scrollTop = top;
    node.scrollLeft = left;
  }
  return () => host.remove();
}

/**
 * Lets a closed surface animate out (UI pass §5) without keeping it alive.
 *
 * `open` stays the caller's truth: its content unmounts, its focus trap, Escape
 * handler and layer end, and focus goes back, all on the commit that closes it,
 * as they did before there was an exit. For one motion token after that the
 * surface is `closing`: the caller keeps `frame` mounted, empty, inert,
 * click-through and without its role, and this hook fills it with a still copy
 * of what it showed, out of reach of every query. So nothing of the closed
 * surface can run, save, listen, be found or be reused, and opening it again
 * mounts it fresh. With a zero duration (no stylesheet), or when the caller
 * says the surface is `instant` (one the keyboard opens and closes, DESIGN-PASS-2
 * §8.1), there is no `closing` at all.
 */
export function usePresence(open: boolean, token: MotionToken, frame: RefObject<HTMLElement | null>, instant = false): { mounted: boolean; closing: boolean } {
  const [was, setWas] = useState(open);
  const [lingering, setLingering] = useState(false);
  const copy = useRef<Still | null>(null);
  // Decided while rendering: the content is still in the page to copy, and no
  // frame shows the surface gone and then back.
  if (open !== was) {
    const leave = !open && !instant && frame.current !== null && motionMs(token) > 0;
    copy.current = leave ? still(frame.current!) : null;
    setWas(open);
    setLingering(leave);
  }
  const closing = !open && lingering;

  useLayoutEffect(() => {
    const el = frame.current;
    const s = copy.current;
    if (!closing || !el || !s) return;
    // Undone when it is opened again before it was gone: the copy makes way for the real content.
    return show(el, s);
  }, [closing, frame]);

  useEffect(() => {
    if (!lingering) return;
    const t = setTimeout(() => setLingering(false), motionMs(token));
    return () => clearTimeout(t);
  }, [lingering, token]);

  return { mounted: open || lingering, closing };
}

/** How long a row is watched for after the change that may remove it. */
const ROW_LEAVE_WAIT_MS = 1000;
/** How far up from the row a removed container is still followed: the row's list, then its section. */
const ROW_LEAVE_DEPTH = 3;

/**
 * A row that leaves its list (a task completed, DESIGN-PASS-2 §8.2) closes up
 * in `--dur-2` instead of vanishing, and the rows below slide up with it. Call
 * it just before the change that may remove the row. Nothing waits for it: the
 * change is made at once, and only if the row is then really gone does a copy
 * stand where it was and fold. When the row took its list or its whole section
 * with it (it was the last one), the copy is of that. The copy is sealed like a
 * closing surface's (a closed shadow root), so no query, test or key finds a
 * second row. `dress` may touch the copy up before it shows (a ticked box).
 */
export function collapseOnLeave(row: HTMLElement, dress?: (copy: HTMLElement) => void): void {
  const ms = motionMs("--dur-2");
  if (ms <= 0) return;
  // The row and the containers that may go with it, each with where it stood.
  const chain: { node: HTMLElement; parent: HTMLElement; next: ChildNode | null; height: number }[] = [];
  for (let node: HTMLElement | null = row; node?.parentElement && chain.length < ROW_LEAVE_DEPTH; node = node.parentElement) {
    chain.push({ node, parent: node.parentElement, next: node.nextSibling, height: node.getBoundingClientRect().height });
  }
  const stop = () => {
    watch.disconnect();
    clearTimeout(giveUp);
  };
  const watch = new MutationObserver(() => {
    if (row.isConnected) return;
    stop();
    // The outermost thing that left, whose place in the page is still there.
    const gone = [...chain].reverse().find((c) => !c.node.isConnected && c.parent.isConnected);
    if (!gone) return;
    const copy = gone.node.cloneNode(true) as HTMLElement;
    dress?.(copy);
    const host = document.createElement(gone.node.tagName === "LI" ? "li" : "div");
    host.setAttribute("aria-hidden", "true");
    host.setAttribute("data-row-leaving", "");
    host.inert = true;
    host.className = "anim-row-collapse pointer-events-none";
    host.style.setProperty("--row-from", `${gone.height}px`);
    // A list item cannot hold a shadow tree itself: a plain box inside it does.
    const seal = host.appendChild(document.createElement("div"));
    const root = seal.attachShadow({ mode: "closed" });
    root.adoptedStyleSheets = [pageStyles()];
    root.append(copy);
    gone.parent.insertBefore(host, gone.next && gone.next.parentNode === gone.parent ? gone.next : null);
    setTimeout(() => host.remove(), ms);
  });
  watch.observe(document.body, { childList: true, subtree: true });
  const giveUp = setTimeout(stop, ROW_LEAVE_WAIT_MS);
}
