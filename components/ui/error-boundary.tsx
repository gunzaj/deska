"use client";

// A render error inside a side panel used to climb to the nearest route
// boundary and take the page, the tabs and every store with it. A panel wraps
// its content in `ErrorBoundary` instead: the frame stays, the content is
// replaced by `PanelError`, and the rest of the app keeps working.
import { Component, type ReactNode } from "react";
import { Icon } from "../icons";
import { EmptyHint } from "../props";
import { btn } from "./button";

type Props = {
  /** What to show instead of the children; `retry` mounts them again. */
  fallback: (retry: () => void, error: Error) => ReactNode;
  /** When one of these changes (new data, another day), a failure is tried again on its own. */
  resetKeys?: readonly unknown[];
  children: ReactNode;
};

/** Whether two `resetKeys` lists differ, value by value. */
export function keysChanged(a: readonly unknown[] = [], b: readonly unknown[] = []): boolean {
  return a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
}

/**
 * Catches a render error in `children`. Give it a `key` (the issue number, the
 * task id) so another subject starts clean instead of inheriting the failure,
 * or `resetKeys` for a panel that stays (new data may render fine).
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  retry = () => this.setState({ error: null });

  componentDidUpdate(prev: Props) {
    if (this.state.error && keysChanged(prev.resetKeys, this.props.resetKeys)) this.retry();
  }

  render() {
    const { error } = this.state;
    return error ? this.props.fallback(this.retry, error) : this.props.children;
  }
}

/** The message a broken panel shows, with a retry and (for a panel that closes) its close button. */
export function PanelError({ onRetry, onClose }: { onRetry: () => void; onClose?: () => void }) {
  return (
    <div role="alert" data-panel-error className="flex h-full min-h-0 flex-col">
      {onClose && (
        <div className="flex h-12 shrink-0 items-center justify-end border-b border-line px-3">
          <button type="button" onClick={onClose} className={btn.icon} aria-label="Close panel" title="Close (Esc)">
            <Icon name="x" size={15} />
          </button>
        </div>
      )}
      <EmptyHint
        icon="alert"
        tone="error"
        size="sm"
        title="This panel could not be shown"
        hint="The rest of Deska keeps working."
        action={
          <button type="button" onClick={onRetry} className={btn.outline}>
            Try again
          </button>
        }
      />
    </div>
  );
}
