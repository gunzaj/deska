import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_MS, createAutosave, type AutosaveState } from "@/lib/client/autosave";
import { getTaskDraft, resetTaskDrafts, setTaskDraft, settleTaskDraft, TASK_DRAFTS_MAX } from "@/lib/client/task-drafts";

// Autosave for the task panel's title and description, with fake timers.
function setup(answer: (value: string) => boolean | Promise<boolean> = () => true) {
  const saved: string[] = [];
  const states: AutosaveState[] = [];
  const auto = createAutosave({
    save: async (v) => {
      saved.push(v);
      return answer(v);
    },
    onState: (s) => states.push(s),
  });
  return { auto, saved, states };
}

describe("createAutosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves once typing pauses, and only the newest text", async () => {
    const { auto, saved } = setup();
    auto.change("a");
    vi.advanceTimersByTime(AUTOSAVE_MS - 1);
    auto.change("ab");
    vi.advanceTimersByTime(AUTOSAVE_MS - 1);
    expect(saved).toEqual([]);
    expect(auto.state()).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toEqual(["ab"]);
    expect(auto.state()).toBe("saved");
    expect(auto.pending()).toBeUndefined();
  });

  it("flush saves at once and tells when nothing is left unsaved", async () => {
    const { auto, saved } = setup();
    auto.change("closing the panel");
    await expect(auto.flush()).resolves.toBe(true);
    expect(saved).toEqual(["closing the panel"]);
    // Nothing waiting: no second request.
    await expect(auto.flush()).resolves.toBe(true);
    vi.advanceTimersByTime(AUTOSAVE_MS * 2);
    expect(saved).toHaveLength(1);
  });

  it("drop forgets text that went back to what is saved", async () => {
    const { auto, saved } = setup();
    auto.change("typo");
    auto.drop();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2);
    expect(saved).toEqual([]);
    expect(auto.state()).toBe("idle");
  });

  it("a failed save keeps the text and sends it again on the next flush", async () => {
    let ok = false;
    const { auto, saved } = setup(() => ok);
    auto.change("kept");
    await expect(auto.flush()).resolves.toBe(false);
    expect(auto.state()).toBe("failed");
    expect(auto.pending()).toBe("kept");
    ok = true;
    await expect(auto.flush()).resolves.toBe(true);
    expect(saved).toEqual(["kept", "kept"]);
    expect(auto.state()).toBe("saved");
  });

  it("a failed save does not put old text back over newer text", async () => {
    let release: (ok: boolean) => void = () => {};
    const { auto, saved } = setup((v) => (v === "old" ? new Promise<boolean>((r) => (release = r)) : true));
    auto.change("old");
    const first = auto.flush();
    auto.change("newer");
    release(false);
    await expect(first).resolves.toBe(false);
    expect(auto.pending()).toBe("newer");
    await expect(auto.flush()).resolves.toBe(true);
    expect(saved).toEqual(["old", "newer"]);
  });

  it("an older save that fails does not come back once newer text was sent", async () => {
    const answer: Record<string, (ok: boolean) => void> = {};
    const { auto, saved } = setup((v) => new Promise<boolean>((r) => (answer[v] = r)));
    auto.change("old");
    void auto.flush();
    auto.change("newer");
    const second = auto.flush();
    answer.old!(false);
    await vi.advanceTimersByTimeAsync(0);
    answer.newer!(true);
    await expect(second).resolves.toBe(true);
    expect(auto.state()).toBe("saved");
    // Closing the panel must not send the old text over the newer one.
    await expect(auto.flush()).resolves.toBe(true);
    expect(saved).toEqual(["old", "newer"]);
  });

  it("two saves that both fail keep the newer text", async () => {
    const answer: Record<string, (ok: boolean) => void> = {};
    const { auto } = setup((v) => new Promise<boolean>((r) => (answer[v] = r)));
    auto.change("old");
    void auto.flush();
    auto.change("newer");
    const second = auto.flush();
    answer.old!(false);
    await vi.advanceTimersByTimeAsync(0);
    answer.newer!(false);
    await expect(second).resolves.toBe(false);
    expect(auto.pending()).toBe("newer");
  });

  it("text taken back after a failed save leaves nothing unsaved", async () => {
    const { auto, saved } = setup(() => false);
    auto.change("refused");
    await expect(auto.flush()).resolves.toBe(false);
    auto.drop();
    await expect(auto.flush()).resolves.toBe(true);
    expect(saved).toEqual(["refused"]);
  });

  it("a save that throws counts as failed", async () => {
    const auto = createAutosave({ save: () => Promise.reject(new Error("offline")) });
    auto.change("x");
    await expect(auto.flush()).resolves.toBe(false);
    expect(auto.pending()).toBe("x");
  });
});

describe("task drafts", () => {
  beforeEach(() => resetTaskDrafts());

  it("keeps a draft per task and field, and forgets an empty one", () => {
    setTaskDraft("t1", "comment", "half a thought");
    setTaskDraft("t1", "subtask", "call bob");
    setTaskDraft("t2", "comment", "other");
    expect(getTaskDraft("t1", "comment")).toBe("half a thought");
    expect(getTaskDraft("t1", "subtask")).toBe("call bob");
    setTaskDraft("t1", "comment", "");
    expect(getTaskDraft("t1", "comment")).toBeUndefined();
    setTaskDraft("t2", "comment", null);
    expect(getTaskDraft("t2", "comment")).toBeUndefined();
  });

  it("a landed save forgets the draft only if nothing was typed since", () => {
    setTaskDraft("t1", "description", "v1");
    setTaskDraft("t1", "description", "v2");
    settleTaskDraft("t1", "description", "v1");
    expect(getTaskDraft("t1", "description")).toBe("v2");
    settleTaskDraft("t1", "description", "v2");
    expect(getTaskDraft("t1", "description")).toBeUndefined();
  });

  it("drops the oldest drafts past the cap", () => {
    for (let i = 0; i <= TASK_DRAFTS_MAX; i++) setTaskDraft(`t${i}`, "comment", "x");
    expect(getTaskDraft("t0", "comment")).toBeUndefined();
    expect(getTaskDraft("t1", "comment")).toBe("x");
    expect(getTaskDraft(`t${TASK_DRAFTS_MAX}`, "comment")).toBe("x");
  });
});
