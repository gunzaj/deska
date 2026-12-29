// Two things the cached lists don't carry, so a component that shows them has to
// be told to read GitHub again: an issue's description, and its sub-issues.

const BODY_SETTLED = "deska:issue-body";
const CHILDREN_CHANGED = "deska:issue-children";

/** Tells the listeners; false when there was none for this issue. */
const announce = (type: string, nodeId: string) => !window.dispatchEvent(new CustomEvent(type, { detail: nodeId, cancelable: true }));

function listen(type: string, nodeId: string, run: () => void): () => void {
  const on = (e: Event) => {
    if ((e as CustomEvent<string>).detail !== nodeId) return;
    e.preventDefault();
    run();
  };
  window.addEventListener(type, on);
  return () => window.removeEventListener(type, on);
}

/** The description is what GitHub holds now: an edit was written, or the reader kept GitHub's text. */
export function announceBodySettled(nodeId: string): void {
  if (!announce(BODY_SETTLED, nodeId)) missed.add(nodeId);
}
/** Runs at once for an issue whose description settled while it was not on screen. */
export function onBodySettled(nodeId: string, run: () => void): () => void {
  if (missed.delete(nodeId)) run();
  return listen(BODY_SETTLED, nodeId, run);
}
const missed = new Set<string>();

/** Issues were created under this one. */
export const announceChildrenChanged = (nodeId: string): void => void announce(CHILDREN_CHANGED, nodeId);
export const onChildrenChanged = (nodeId: string, run: () => void) => listen(CHILDREN_CHANGED, nodeId, run);
