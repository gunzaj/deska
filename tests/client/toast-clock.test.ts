// A toast's time stops while nobody can read it (lib/client/toast-clock.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAway, ToastClock } from "@/lib/client/toast-clock";

describe("a toast's time", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a 5 s toast shown while Deska is hidden is still there 6 s later, and goes 5 s after the user is back", () => {
    const done = vi.fn();
    const clock = new ToastClock(done);
    clock.add(1, 5_000);
    // Hidden: the toast mounts held, so its time never starts.
    clock.pause(1);
    vi.advanceTimersByTime(6_000);
    expect(done).not.toHaveBeenCalled();
    clock.resume(1);
    vi.advanceTimersByTime(4_999);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("goes on with the time that was left, not from the start", () => {
    const done = vi.fn();
    const clock = new ToastClock(done);
    clock.add(1, 5_000);
    clock.resume(1);
    vi.advanceTimersByTime(2_000);
    clock.pause(1);
    vi.advanceTimersByTime(60_000);
    expect(done).not.toHaveBeenCalled();
    clock.resume(1);
    vi.advanceTimersByTime(2_999);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("pausing twice or resuming twice changes nothing", () => {
    const done = vi.fn();
    const clock = new ToastClock(done);
    clock.add(1, 1_000);
    clock.resume(1);
    clock.resume(1);
    vi.advanceTimersByTime(400);
    clock.pause(1);
    clock.pause(1);
    clock.resume(1);
    vi.advanceTimersByTime(600);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("a dismissed toast never fires", () => {
    const done = vi.fn();
    const clock = new ToastClock(done);
    clock.add(1, 1_000);
    clock.resume(1);
    clock.remove(1);
    clock.add(2, 1_000);
    clock.resume(2);
    clock.clear();
    vi.advanceTimersByTime(5_000);
    expect(done).not.toHaveBeenCalled();
  });

  it("away means hidden, or visible but behind another app", () => {
    expect(isAway({ hidden: true, hasFocus: () => true })).toBe(true);
    expect(isAway({ hidden: false, hasFocus: () => false })).toBe(true);
    expect(isAway({ hidden: false, hasFocus: () => true })).toBe(false);
  });
});
