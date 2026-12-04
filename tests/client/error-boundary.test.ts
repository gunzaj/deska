// A panel that stays on the page (the Home calendar) has no subject to key its
// error boundary by: new data or another day clears a failure on its own.
import { describe, expect, it } from "vitest";
import { ErrorBoundary, keysChanged } from "@/components/ui/error-boundary";

type Props = ConstructorParameters<typeof ErrorBoundary>[0];

/** The boundary as React drives it, without a DOM: state updates apply at once. */
function boundary(resetKeys: unknown[]) {
  const props: Props = { fallback: () => null, children: null, resetKeys };
  const b = new ErrorBoundary(props);
  b.setState = ((s: Partial<typeof b.state>) => Object.assign(b.state, s)) as typeof b.setState;
  const update = (next: unknown[]) => {
    const prev = b.props;
    (b as unknown as { props: Props }).props = { ...prev, resetKeys: next };
    b.componentDidUpdate(prev);
  };
  return { b, update };
}

describe("an error boundary with reset keys", () => {
  it("clears a failure when a key changes", () => {
    const feed = { events: [] };
    const { b, update } = boundary([feed, "2026-12-04"]);
    b.state.error = new Error("bad event");
    update([feed, "2026-12-04"]);
    expect(b.state.error).not.toBeNull();
    update([{ events: [] }, "2026-12-04"]);
    expect(b.state.error).toBeNull();
  });

  it("clears it on the next day too", () => {
    const feed = { events: [] };
    const { b, update } = boundary([feed, "2026-12-04"]);
    b.state.error = new Error("bad event");
    update([feed, "2026-12-05"]);
    expect(b.state.error).toBeNull();
  });

  it("compares keys value by value", () => {
    expect(keysChanged([1, "a"], [1, "a"])).toBe(false);
    expect(keysChanged([1], [2])).toBe(true);
    expect(keysChanged([1], [1, 2])).toBe(true);
    expect(keysChanged(undefined, undefined)).toBe(false);
    expect(keysChanged([NaN], [NaN])).toBe(false);
  });
});
