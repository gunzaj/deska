// Two things the cached lists don't carry, so a component that shows them has to
// be told to read GitHub again: an issue's description, and its sub-issues.

const BODY_SETTLED = "deska:issue-body";
const CHILDREN_CHANGED = "deska:issue-children";

const announce = (type: string, nodeId: string) => window.dispatchEvent(new CustomEvent(type, { detail: nodeId }));

function listen(type: string, nodeId: string, run: () => void): () => void {
  const on = (e: Event) => {
    if ((e as CustomEvent<string>).detail === nodeId) run();
  };
  window.addEventListener(type, on);
  return () => window.removeEventListener(type, on);
}

/** The description is what GitHub holds now: an edit was written, or the reader kept GitHub's text. */
export const announceBodySettled = (nodeId: string) => announce(BODY_SETTLED, nodeId);
export const onBodySettled = (nodeId: string, run: () => void) => listen(BODY_SETTLED, nodeId, run);

/** Issues were created under this one. */
export const announceChildrenChanged = (nodeId: string) => announce(CHILDREN_CHANGED, nodeId);
export const onChildrenChanged = (nodeId: string, run: () => void) => listen(CHILDREN_CHANGED, nodeId, run);
