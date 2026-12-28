// A description that lands while its issue is not on screen.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { announceBodySettled, onBodySettled } from "@/lib/client/issue-events";

beforeEach(() => void vi.stubGlobal("window", new EventTarget()));
afterEach(() => void vi.unstubAllGlobals());

it("tells the issue when it is next opened, once", () => {
  announceBodySettled("I_a");
  const other = vi.fn();
  onBodySettled("I_b", other);
  expect(other).not.toHaveBeenCalled();
  const run = vi.fn();
  const off = onBodySettled("I_a", run);
  expect(run).toHaveBeenCalledTimes(1);
  off();
  onBodySettled("I_a", run)();
  expect(run).toHaveBeenCalledTimes(1);
});

it("one that is on screen hears it at once, and not again later", () => {
  const run = vi.fn();
  const off = onBodySettled("I_a", run);
  announceBodySettled("I_a");
  expect(run).toHaveBeenCalledTimes(1);
  off();
  onBodySettled("I_a", run);
  expect(run).toHaveBeenCalledTimes(1);
});
