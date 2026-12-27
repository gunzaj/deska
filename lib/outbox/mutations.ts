/** Close-then-set-Status-done sequence (SPEC §5). Reopen leaves Status alone. */
export function closeSequence(): ["close-issue", "set-status-done"] {
  return ["close-issue", "set-status-done"];
}

/**
 * Create issue, link it under its parent when it has one, then add it to the
 * project, set the mapped fields and the Type (W3). The parent comes right after
 * the create: if a later step fails, the issue is still found under its epic.
 */
export function createSequence(): ["create-issue", "set-parent", "add-to-project", "set-fields", "set-type"] {
  return ["create-issue", "set-parent", "add-to-project", "set-fields", "set-type"];
}
